import { AuthError, InteractionRequiredAuthError, ServerError, type AccountInfo, type AuthenticationResult, type DeviceCodeRequest } from '@azure/msal-node'
import type { MsalApp } from '../server/auth'
import type { Registration } from '../server/config'

/** Stands in for every token; must never show up in a response */
export const CANARY = "CANARY-SECRET-7f3a"

export const ACCOUNT = { homeAccountId: "home-jane", username: "jane@outlook.com" } as AccountInfo

/** What a fake token cache serializes to */
interface CacheContent {
    accounts: AccountInfo[]
    /** Counts renewals, so a renewed cache differs from the one before */
    refreshToken: string
}

/** @returns a serialized token cache holding `account` */
export function tokenCache(account: AccountInfo = ACCOUNT, generation = 0): string {
    return JSON.stringify({ accounts: [ account ], refreshToken: `${CANARY}-rt-${generation}` } satisfies CacheContent)
}

/**
 * MSAL in memory. Every client built by `factory` is kept in `apps`; the knobs below decide
 * what Microsoft would answer.
 */
export function fakeMsal() {
    const state = {
        /** Registrations clients were built for */
        registrations: [] as Registration[],
        /** Set to make silent renewal fail as if the refresh token ran out */
        signedOut: false,
        /** Set to make the next silent renewal hand out a new refresh token */
        rotate: false,
        /** Set to make Microsoft refuse to give a device code */
        refuseCode: null as Error | null,
        /** The device code requests under way, to finish from a test */
        pending: [] as { request: DeviceCodeRequest; finish: (account?: AccountInfo) => void; fail: (e: Error) => void }[]
    }

    const factory = (registration: Registration): MsalApp => {
        state.registrations.push(registration)
        let content: CacheContent = { accounts: [], refreshToken: "" }
        let generation = 0

        return {
            getTokenCache: () => ({
                serialize: () => JSON.stringify(content),
                deserialize: (cache: string) => {
                    content = JSON.parse(cache) as CacheContent
                },
                getAccountByHomeId: async (id: string) => content.accounts.find(it => it.homeAccountId === id) ?? null
            }) as unknown as ReturnType<MsalApp["getTokenCache"]>,

            acquireTokenSilent: async ({ account }) => {
                if (state.signedOut) {
                    throw new InteractionRequiredAuthError("invalid_grant", "correlation-1", "AADSTS700082: The refresh token has expired due to inactivity.")
                }
                if (state.rotate) {
                    state.rotate = false
                    content = { ...content, refreshToken: `${CANARY}-rt-renewed-${++generation}` }
                }

                return { accessToken: `${CANARY}-at-${account.homeAccountId}`, account } as AuthenticationResult
            },

            acquireTokenByDeviceCode: (request) => {
                if (state.refuseCode) {
                    // As MSAL does: the error Microsoft answered with is handed on as if it were a code
                    request.deviceCodeCallback({} as Parameters<DeviceCodeRequest["deviceCodeCallback"]>[0])
                    return Promise.reject(state.refuseCode)
                }

                request.deviceCodeCallback({
                    userCode: "ABCD-EFGH",
                    deviceCode: `${CANARY}-device-code`,
                    verificationUri: "https://microsoft.com/devicelogin",
                    expiresIn: 900,
                    interval: 5,
                    message: "Open the page and enter the code."
                })

                return new Promise((resolve, reject) => {
                    state.pending.push({
                        request,
                        finish: (account = ACCOUNT) => {
                            content = { accounts: [ account ], refreshToken: `${CANARY}-rt-0` }
                            resolve({ accessToken: `${CANARY}-at-${account.homeAccountId}`, account } as AuthenticationResult)
                        },
                        fail: reject
                    })
                })
            }
        }
    }

    return { ...state, state, factory }
}

/** What MSAL throws when the user declines, the code runs out, or the tenant wants an administrator */
export const failures = {
    declined: () => new ServerError("authorization_declined", "correlation-1", "AADSTS70016: The end user denied the authorization request."),
    consent: () => new ServerError("invalid_grant", "correlation-1", "AADSTS65001: The user or administrator has not consented to use the application."),
    /** What MSAL makes of Microsoft refusing to give a code, e.g. for a client id it does not know */
    noCode: () => new AuthError("post_request_failed", "correlation-1", "invalid_grant")
}
