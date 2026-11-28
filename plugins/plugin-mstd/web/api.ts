import type { PluginHost } from '@auto-track/web/plugin'

/*
 * The routes of this plugin as the view calls them; `server/routes.ts` describes them.
 * Paths are relative to `/api/v1`, where `PluginHost.request` sends them.
 */

const BASE = "/plugin/mstd"

/** Where a sign-in stands */
export type SignInInfo
    = { id: string; status: "pending"; userCode: string; verificationUri: string; expiresAt: string }
        | { id: string; status: "signedIn"; account: { username: string } }
        | { id: string; status: "failed"; message: string }

/** A task list of the account */
export interface ListInfo {
    id: string
    displayName: string
}

/** How Tasks are written to a list, apart from which list */
export interface Settings {
    timeZone: string
    dayStartsAt: string
}

/** What a target is set to, without credentials */
export interface TargetInfo extends Settings {
    account: { username: string }
    list: { id: string; name: string }
    /** Whether it signed in through a registration of the user */
    custom: boolean
    tenant: string
}

/** What can be changed of a target; whatever is left out is kept */
export interface TargetChange extends Partial<Settings> {
    /** A finished sign-in of the same account, to take new tokens from */
    signInId?: string
    label?: string
    listId?: string
}

type Request = PluginHost["request"]

const id = encodeURIComponent

export function api(request: Request) {
    return {
        registration: () => request<{ defaultAvailable: boolean; defaultTenant: string }>("GET", `${BASE}/registration`),
        startSignIn: (registration: { clientId?: string; tenant?: string }) => request<SignInInfo>("POST", `${BASE}/sign-ins`, { body: registration }),
        signIn: (signInId: string) => request<SignInInfo>("GET", `${BASE}/sign-ins/${id(signInId)}`),
        dropSignIn: (signInId: string) => request<void>("DELETE", `${BASE}/sign-ins/${id(signInId)}`),
        signInLists: (signInId: string) => request<ListInfo[]>("GET", `${BASE}/sign-ins/${id(signInId)}/lists`),
        addTarget: (body: Settings & { signInId: string; label: string; listId: string }) => request<{ id: string }>("POST", `${BASE}/targets`, { body }),
        target: (targetId: string) => request<TargetInfo>("GET", `${BASE}/targets/${id(targetId)}`),
        targetLists: (targetId: string) => request<ListInfo[]>("GET", `${BASE}/targets/${id(targetId)}/lists`),
        changeTarget: (targetId: string, body: TargetChange) => request<{ id: string; moved: boolean }>("PATCH", `${BASE}/targets/${id(targetId)}`, { body })
    }
}

export type Api = ReturnType<typeof api>

/** @returns the line to show the user for a failed request; the server words its errors for them */
export function messageOf(e: unknown): string {
    return e instanceof Error && e.message !== "" ? e.message : "Something went wrong. Try again."
}
