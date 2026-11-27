import z from 'zod'

/**
 * Config of one Canvas SourceProviderInstance, stored in `SourceProviderInstance.config`.
 *
 * The user gives `instanceUrl` and exactly one of `cookies` and `token`; `account` is
 * filled in by the plugin.
 */
export const CanvasConfig = z.object({
    /** Address of the Canvas instance, e.g. `https://canvas.example.edu`; only its origin is used */
    instanceUrl: z.url({ protocol: /^https?$/ }).transform(it => new URL(it).origin),
    /**
     * Cookies of a browser session on the instance: the value of the `Cookie` header, a
     * Netscape `cookies.txt` export, or just the value of the `canvas_session` cookie.
     * Replaced with the current cookies after every pull.
     */
    cookies: z.string().trim().min(1).optional(),
    /** Access token generated under Account > Settings on the instance */
    token: z.string().trim().min(1).optional(),
    /** The Canvas user the credentials belong to, recorded on the first pull */
    account: z.object({
        id: z.string(),
        name: z.string()
    }).optional()
}).refine(it => (it.cookies === undefined) !== (it.token === undefined), {
    error: "Give either cookies or a token, not both"
})

export type CanvasConfig = z.infer<typeof CanvasConfig>

/** The Canvas user a set of credentials belongs to */
export type CanvasAccount = NonNullable<CanvasConfig["account"]>
