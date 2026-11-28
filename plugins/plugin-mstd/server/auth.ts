import { randomUUID } from 'node:crypto'
import { AuthError, InteractionRequiredAuthError, PublicClientApplication, type DeviceCodeRequest } from '@azure/msal-node'
import type { Registration, ToDoAccount } from './config'

/** What is asked of the user; MSAL adds `openid`, `profile` and `offline_access` itself */
export const SCOPES = [ "Tasks.ReadWrite" ]

/** How long a sign-in is kept after it was started, finished or not */
const SIGN_IN_LIFETIME_MS = 30 * 60_000
/** How many sign-ins are kept at once; starting another drops the oldest */
const MAX_SIGN_INS = 20

/** Shown when Microsoft gives no device code; it does not say why in a way MSAL passes on */
const NO_CODE = "Microsoft gave no sign-in code for this client ID and tenant. Check both, and that the registration allows public client flows."

/** The part of an MSAL public client this plugin uses */
export type MsalApp = Pick<PublicClientApplication, "acquireTokenByDeviceCode" | "acquireTokenSilent" | "getTokenCache">

/** Builds the MSAL client of a registration; replaced in tests */
export type MsalFactory = (registration: Registration) => MsalApp

/**
 * @returns a public client of the registration. It has no secret: the device code flow and
 *          the renewal of its tokens only need the client id
 */
export const createMsalApp: MsalFactory = registration => new PublicClientApplication({
    auth: {
        clientId: registration.clientId,
        authority: `https://login.microsoftonline.com/${encodeURIComponent(registration.tenant)}`
    }
})

/**
 * Thrown when a token can only be had by the user signing in again, e.g. because the refresh
 * token ran out or was revoked.
 */
export class SignInRequiredError extends Error {
    override name = "SignInRequiredError"
}

/**
 * The access tokens of one signed-in account, renewed from its token cache as needed.
 */
export class TokenSource {
    private readonly app: MsalApp
    private readonly accountId: string
    private readonly onRenewed: (tokenCache: string) => Promise<void>
    /** The token cache as it was last handed out or saved */
    private saved: string

    /**
     * @param app the MSAL client of the registration the account signed in through
     * @param tokenCache serialized token cache holding the account, or null if `app` already holds it
     * @param accountId `homeAccountId` of the account
     * @param onRenewed called with the token cache whenever it changed, to persist it
     */
    constructor(app: MsalApp, tokenCache: string | null, accountId: string, onRenewed: (tokenCache: string) => Promise<void> = async () => undefined) {
        this.app = app
        this.accountId = accountId
        this.onRenewed = onRenewed

        if (tokenCache !== null) {
            app.getTokenCache().deserialize(tokenCache)
        }
        this.saved = tokenCache ?? app.getTokenCache().serialize()
    }

    /**
     * Get an access token, from the cache if it holds one that is still good.
     *
     * @returns an access token for `SCOPES`
     * @throws SignInRequiredError if the user has to sign in again
     * @throws whatever MSAL throws if Microsoft cannot be reached
     * @post if a token was renewed, `onRenewed` has been called with the new token cache
     */
    async token(): Promise<string> {
        const account = await this.app.getTokenCache().getAccountByHomeId(this.accountId)
        if (!account) {
            throw new SignInRequiredError("The saved sign-in holds no account")
        }

        let token: string
        try {
            token = (await this.app.acquireTokenSilent({ account, scopes: SCOPES })).accessToken
        } catch (e) {
            if (e instanceof InteractionRequiredAuthError) {
                throw new SignInRequiredError(e.errorCode, { cause: e })
            }

            throw e
        }

        const cache = this.app.getTokenCache().serialize()
        if (cache !== this.saved) {
            this.saved = cache
            await this.onRenewed(cache)
        }

        return token
    }

    /** @returns the serialized token cache as it is now */
    tokenCache(): string {
        return this.app.getTokenCache().serialize()
    }
}

/** Where a sign-in stands, as the view shows it */
export type SignInState
    /** The user has to open `verificationUri` and enter `userCode` */
    = { status: "pending"; userCode: string; verificationUri: string; expiresAt: Date }
        | { status: "signedIn"; account: ToDoAccount }
    /** It ended without an account; `message` tells the user why */
        | { status: "failed"; message: string }

/** A sign-in through the device code flow, kept in memory until it is used or runs out */
export interface SignIn {
    id: string
    registration: Registration
    state: SignInState
    /** The tokens of the account once `state.status` is `signedIn` */
    tokens: TokenSource | null
    startedAt: number
    /** Stops MSAL asking Microsoft whether the user signed in */
    cancel(): void
}

/**
 * Tell the user why a sign-in ended without an account.
 *
 * @param e what MSAL threw
 * @returns one line for the user
 */
export function signInFailure(e: unknown): string {
    const code = e instanceof AuthError ? e.errorCode : ""
    const text = e instanceof AuthError ? `${e.errorCode} ${e.errorMessage}` : ""

    if (code === "authorization_declined" || code === "user_canceled" || code === "access_denied") {
        return "Sign-in was cancelled."
    }
    if (code === "device_code_expired" || code === "expired_token" || text.includes("AADSTS70020")) {
        return "The code expired. Sign in again."
    }
    // The user may not consent on their own, or an administrator has to approve the app
    if (code === "consent_required" || /AADSTS(65001|90094)\b/.test(text)) {
        return "Your organization requires approval for this app. Use a custom registration or ask your administrator."
    }
    // The registration is confidential, or public client flows are switched off in it
    if (/AADSTS7000218\b/.test(text)) {
        return "This registration does not allow public client flows. Turn them on under Authentication in the app registration."
    }
    if (code === "unauthorized_client" || code === "invalid_client" || /AADSTS(700016|90002|900023)\b/.test(text)) {
        return "Microsoft does not know this client ID in this tenant. Check both."
    }
    if (/AADSTS(50020|9002346|50194)\b/.test(text)) {
        return "This registration does not accept this kind of account. Change its supported account types or the tenant."
    }

    return "Sign-in failed. See the server log for the cause."
}

/**
 * The sign-ins that are under way or finished and not used yet.
 *
 * A sign-in lives in memory only: the tokens it ends with reach the database when a target is
 * saved from it, on the server, and never the browser. A restart loses it and the user starts over.
 */
export class SignIns {
    private readonly createApp: MsalFactory
    private readonly log: (err: unknown) => void
    private readonly now: () => number
    private readonly all = new Map<string, SignIn>()

    /**
     * @param createApp builds the MSAL client of a registration
     * @param log receives what MSAL threw when a sign-in failed
     * @param now stands in for the clock in tests
     */
    constructor(createApp: MsalFactory = createMsalApp, log: (err: unknown) => void = () => undefined, now: () => number = Date.now) {
        this.createApp = createApp
        this.log = log
        this.now = now
    }

    /**
     * Ask Microsoft for a device code and wait, in the background, for the user to enter it.
     *
     * @returns the sign-in: pending with the code to enter, or failed if Microsoft gave none,
     *          e.g. for an unknown client id
     * @post the sign-in can be looked up with `get` until it runs out or is dropped
     */
    start(registration: Registration): Promise<SignIn> {
        this.sweep()

        const app = this.createApp(registration)
        return new Promise((resolve) => {
            /** Set when Microsoft answered the request for a code with none */
            let refused = false
            const request: DeviceCodeRequest = {
                scopes: SCOPES,
                deviceCodeCallback: (code) => {
                    // MSAL hands on whatever Microsoft answered, also an error without a code,
                    // as for a client id it does not know; the request then fails right after
                    if (!code.userCode || !code.verificationUri) {
                        refused = true
                        return
                    }

                    signIn.state = {
                        status: "pending",
                        userCode: code.userCode,
                        verificationUri: code.verificationUri,
                        expiresAt: new Date(this.now() + (code.expiresIn || 900) * 1000)
                    }
                    resolve(signIn)
                }
            }
            const signIn: SignIn = {
                id: randomUUID(),
                registration,
                state: { status: "failed", message: "Sign-in failed. See the server log for the cause." },
                tokens: null,
                startedAt: this.now(),
                cancel: () => {
                    request.cancel = true
                }
            }
            this.all.set(signIn.id, signIn)

            app.acquireTokenByDeviceCode(request).then((result) => {
                if (!result?.account) {
                    throw new Error("MSAL returned no account")
                }

                signIn.tokens = new TokenSource(app, null, result.account.homeAccountId)
                signIn.state = { status: "signedIn", account: { id: result.account.homeAccountId, username: result.account.username } }
            }).catch((e: unknown) => {
                this.log(e)
                signIn.state = { status: "failed", message: refused ? NO_CODE : signInFailure(e) }
            }).finally(() => resolve(signIn))
        })
    }

    /** @returns the sign-in with `id`, or null if there is none or it ran out */
    get(id: string): SignIn | null {
        this.sweep()
        return this.all.get(id) ?? null
    }

    /**
     * Drop a sign-in, e.g. once a target was saved from it or the user backed out.
     *
     * @post the sign-in is gone; if it was pending, Microsoft is no longer asked about it
     */
    drop(id: string): void {
        this.all.get(id)?.cancel()
        this.all.delete(id)
    }

    /** Drop every sign-in, when the server shuts down */
    close(): void {
        for (const id of [ ...this.all.keys() ]) {
            this.drop(id)
        }
    }

    /** Drops what ran out, and the oldest ones beyond `MAX_SIGN_INS` */
    private sweep(): void {
        const byAge = [ ...this.all.values() ].sort((a, b) => b.startedAt - a.startedAt)
        byAge.forEach((it, index) => {
            if (index >= MAX_SIGN_INS - 1 || this.now() - it.startedAt > SIGN_IN_LIFETIME_MS) {
                this.drop(it.id)
            }
        })
    }
}
