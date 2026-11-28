import { describe, expect, it } from 'vitest'
import { signInFailure, SignInRequiredError, SignIns, TokenSource } from '../server/auth'
import { ACCOUNT, failures, fakeMsal, tokenCache } from './fake-msal'

const REGISTRATION = { clientId: "client-1", tenant: "common" }

/** Lets the promise chains of a sign-in that just finished settle */
const settled = () => new Promise(resolve => setImmediate(resolve))

describe("TokenSource", () => {
    it("hands out a token of the saved account", async () => {
        const msal = fakeMsal()
        const tokens = new TokenSource(msal.factory(REGISTRATION), tokenCache(), ACCOUNT.homeAccountId)

        expect(await tokens.token()).toContain("at-home-jane")
    })

    it("asks for a new sign-in when the cache holds no such account or the refresh token ran out", async () => {
        const msal = fakeMsal()

        await expect(new TokenSource(msal.factory(REGISTRATION), tokenCache(), "home-other").token()).rejects.toBeInstanceOf(SignInRequiredError)

        msal.state.signedOut = true
        await expect(new TokenSource(msal.factory(REGISTRATION), tokenCache(), ACCOUNT.homeAccountId).token()).rejects.toBeInstanceOf(SignInRequiredError)
    })
})

describe("SignIns", () => {
    it("shows the code, then the account once the user entered it", async () => {
        const msal = fakeMsal()
        const signIns = new SignIns(msal.factory, () => undefined, () => 1_000_000)

        const signIn = await signIns.start(REGISTRATION)
        expect(signIn.state).toEqual({
            status: "pending",
            userCode: "ABCD-EFGH",
            verificationUri: "https://microsoft.com/devicelogin",
            expiresAt: new Date(1_000_000 + 900_000)
        })
        expect(msal.state.registrations).toEqual([ REGISTRATION ])

        msal.state.pending[0]!.finish()
        await settled()

        expect(signIns.get(signIn.id)!.state).toEqual({ status: "signedIn", account: { id: "home-jane", username: "jane@outlook.com" } })
        expect(await signIn.tokens!.token()).toContain("at-home-jane")
    })

    it("tells why a sign-in ended without an account", async () => {
        const msal = fakeMsal()
        const logged: unknown[] = []
        const signIns = new SignIns(msal.factory, err => void logged.push(err))

        const signIn = await signIns.start(REGISTRATION)
        msal.state.pending[0]!.fail(failures.declined())
        await settled()

        expect(signIn.state).toEqual({ status: "failed", message: "Sign-in was cancelled." })
        expect(signIn.tokens).toBeNull()
        expect(logged).toHaveLength(1)
    })

    it("fails at once when Microsoft gives no code", async () => {
        const msal = fakeMsal()
        msal.state.refuseCode = failures.noCode()

        const signIn = await new SignIns(msal.factory).start(REGISTRATION)
        expect(signIn.state).toEqual({ status: "failed", message: expect.stringContaining("gave no sign-in code") as string })
    })

    it("stops asking Microsoft about a sign-in that was dropped", async () => {
        const msal = fakeMsal()
        const signIns = new SignIns(msal.factory)

        const signIn = await signIns.start(REGISTRATION)
        signIns.drop(signIn.id)

        expect(msal.state.pending[0]!.request.cancel).toBe(true)
        expect(signIns.get(signIn.id)).toBeNull()
    })

    it("forgets a sign-in after half an hour", async () => {
        const msal = fakeMsal()
        let now = 0
        const signIns = new SignIns(msal.factory, () => undefined, () => now)

        const signIn = await signIns.start(REGISTRATION)
        now = 29 * 60_000
        expect(signIns.get(signIn.id)).not.toBeNull()
        now = 31 * 60_000
        expect(signIns.get(signIn.id)).toBeNull()
    })
})

describe("signInFailure", () => {
    it("tells an organization that wants approval apart from everything else", () => {
        expect(signInFailure(failures.consent())).toContain("requires approval")
        expect(signInFailure(new Error("socket hang up"))).toBe("Sign-in failed. See the server log for the cause.")
    })
})
