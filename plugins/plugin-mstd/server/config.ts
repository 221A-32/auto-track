import z from 'zod'

/**
 * Client id of the app registration AutoTrack itself offers: a multitenant public client
 * for work, school and personal accounts. A public client has no secret, so the id is all
 * there is to it and may be published. Null until that registration exists; only a custom
 * registration can be used then.
 */
export const DEFAULT_CLIENT_ID: string | null = null

/** Tenant that lets work, school and personal accounts sign in */
export const DEFAULT_TENANT = "common"

/** Whether `Intl` knows the time zone, e.g. `America/Vancouver` */
function isTimeZone(name: string): boolean {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: name })
        return true
    } catch {
        return false
    }
}

/**
 * What the user decides about how Tasks are written to a list, apart from which list.
 */
export const ToDoSettings = z.object({
    /**
     * IANA name of the time zone the user reads dates in, e.g. `America/Vancouver`.
     * Microsoft To Do shows a due date, not a time, so the day a Task is due on has to be
     * told from its due time, and that depends on the time zone.
     */
    timeZone: z.string().refine(isTimeZone, { error: "Not a time zone" }),
    /**
     * Time of day, as `HH:mm` in `timeZone`, before which a Task counts as due the day before.
     * Something due at 00:00 or 09:00 has to be finished the evening before, so that is the
     * day it is shown on. `00:00` turns this off.
     */
    dayStartsAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: "Not a time of day as HH:mm" }).default("12:00")
})

export type ToDoSettings = z.infer<typeof ToDoSettings>

/**
 * Config of one Microsoft To Do TargetProviderInstance, stored in `TargetProviderInstance.config`.
 *
 * It is written by the routes of this plugin only, from a finished sign-in: the token cache
 * never passes through the browser.
 */
export const ToDoConfig = ToDoSettings.extend({
    /** Client id of the app registration the user signed in through */
    clientId: z.string().min(1),
    /** Tenant the user signed in at: `common`, `consumers`, `organizations`, or the id or domain of one */
    tenant: z.string().min(1),
    /** Serialized MSAL token cache holding the refresh token of `account`; replaced whenever MSAL renews a token */
    tokenCache: z.string().min(1),
    /** The Microsoft account the token cache belongs to */
    account: z.object({
        /** `homeAccountId` of the account in MSAL */
        id: z.string().min(1),
        /** What the user signed in as, e.g. an email address */
        username: z.string()
    }),
    /** The task list Tasks are published to */
    list: z.object({
        /** Graph id of the list */
        id: z.string().min(1),
        /** Name of the list when it was chosen, for the card of the target */
        name: z.string()
    })
})

export type ToDoConfig = z.infer<typeof ToDoConfig>

/** The app registration and tenant a sign-in goes through */
export type Registration = Pick<ToDoConfig, "clientId" | "tenant">

/** The Microsoft account of a target */
export type ToDoAccount = ToDoConfig["account"]
