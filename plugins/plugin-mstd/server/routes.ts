import { ProviderInstanceError, ProviderRejection, type AutoTrack, type Plugin } from '@auto-track/server'
import z from 'zod'
import { SignInRequiredError, SignIns, TokenSource, type MsalFactory, type SignIn } from './auth'
import { DEFAULT_CLIENT_ID, DEFAULT_TENANT, ToDoConfig, ToDoSettings, type Registration } from './config'
import { GraphError, ToDoClient, type ToDoList } from './graph'
import { parseConfig } from './target'

type Fastify = ReturnType<AutoTrack["getFastify"]>

/** Where the routes of this plugin are mounted; the view asks for paths below `/plugin/mstd` */
export const ROUTE_PREFIX = "/api/v1/plugin/mstd"

/** What the routes need from their surroundings */
export interface RouteDeps {
    app: AutoTrack
    plugin: Plugin
    signIns: SignIns
    createMsalApp: MsalFactory
    /** Stands in for `fetch` in tests */
    fetch?: typeof fetch
}

/** An error answered with the error body of the HTTP API, so the view can show its message */
class RouteError extends Error {
    readonly statusCode: number
    readonly code: string

    constructor(statusCode: number, code: string, message: string) {
        super(message)

        this.statusCode = statusCode
        this.code = code
    }
}

const notFound = (message: string) => new RouteError(404, "NotFound", message)
const rejected = (message: string) => new RouteError(422, "ConfigRejected", message)

const IdParams = z.object({ id: z.string().min(1) })

/** A custom registration, or none for the one AutoTrack offers */
const StartBody = z.object({
    clientId: z.string().trim().min(1).max(200).optional(),
    tenant: z.string().trim().min(1).max(200).optional()
})

const Label = z.string().trim().min(1).max(100)

const AddBody = ToDoSettings.extend({ signInId: z.string().min(1), label: Label, listId: z.string().min(1) })

/** Any of: a finished sign-in of the same account to take the tokens from, another list, other settings */
const ChangeBody = ToDoSettings.partial().extend({
    signInId: z.string().min(1).optional(),
    label: Label.optional(),
    listId: z.string().min(1).optional()
})

/** What the view shows of a sign-in; never a token */
function signInBody(signIn: SignIn) {
    const { state } = signIn
    return {
        id: signIn.id,
        ...state,
        ...state.status === "pending" ? { expiresAt: state.expiresAt.toISOString() } : {},
        ...state.status === "signedIn" ? { account: { username: state.account.username } } : {}
    }
}

/** Turns what a route threw into the status and error body of the HTTP API */
function toResponse(err: unknown): { status: number; error: string; message: string } | null {
    if (err instanceof RouteError) {
        return { status: err.statusCode, error: err.code, message: err.message }
    }
    if (err instanceof z.ZodError) {
        const issue = err.issues[0]
        return { status: 400, error: "IllegalRequest", message: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request." }
    }
    if (err instanceof ProviderInstanceError) {
        if (err.reason === "not_found") {
            return { status: 404, error: "NotFound", message: "No such target." }
        }

        // Only a ProviderRejection is written for the user; anything else may quote the config
        const message = err.cause instanceof ProviderRejection ? err.cause.message : "The target could not be saved. See the server log for the cause."
        return { status: 422, error: "ConfigRejected", message }
    }
    if (err instanceof SignInRequiredError || (err instanceof GraphError && err.status === 401)) {
        return { status: 409, error: "Conflict", message: "The sign-in ran out. Sign in again." }
    }
    if (err instanceof GraphError) {
        return { status: 502, error: "Internal", message: "Microsoft To Do did not answer as expected. Try again." }
    }

    return null
}

/**
 * Routes the view of this plugin signs in and saves targets through, mounted at `ROUTE_PREFIX`.
 *
 * Tokens stay on the server: a sign-in is kept in memory, the view only learns where it
 * stands, and a target is saved from it here, straight into the database.
 *
 * - `GET /registration`: whether the registration AutoTrack offers can be used
 * - `POST /sign-ins`: start a sign-in; `GET` and `DELETE /sign-ins/:id`: watch and drop it
 * - `GET /sign-ins/:id/lists`: the task lists of the account that signed in
 * - `POST /targets`: add a target from a finished sign-in
 * - `GET /targets/:id`: what a target is set to, without credentials
 * - `GET /targets/:id/lists`: the task lists of its account
 * - `PATCH /targets/:id`: sign it in again, point it to another list, or change its settings
 *
 * @pre called from an `evFastifyPostInit` handler, before Fastify listens
 */
export function registerRoutes(fastify: Fastify, deps: RouteDeps): void {
    const { app, signIns } = deps
    const targets = () => app.getProviders().targets
    const log = () => app.getLogger().child({ plugin: deps.plugin.name })

    const signInOf = (params: unknown): SignIn => {
        const signIn = signIns.get(IdParams.parse(params).id)
        if (!signIn) {
            throw notFound("This sign-in ran out. Sign in again.")
        }

        return signIn
    }

    /** The tokens of a sign-in the user finished */
    const finished = (signIn: SignIn): { tokens: TokenSource; account: ToDoConfig["account"] } => {
        if (signIn.state.status !== "signedIn" || !signIn.tokens) {
            throw new RouteError(409, "Conflict", "Finish signing in first.")
        }

        return { tokens: signIn.tokens, account: signIn.state.account }
    }

    /** A target of this plugin and its config */
    const targetOf = async (params: unknown) => {
        const row = await targets().findInstance(IdParams.parse(params).id)
        if (!row || row.pluginId !== deps.plugin.name) {
            throw notFound("No such Microsoft To Do target.")
        }

        const config = ToDoConfig.safeParse(row.config)
        return { row, config: config.success ? config.data : null }
    }

    const listsOf = (tokens: TokenSource): Promise<ToDoList[]> => new ToDoClient(() => tokens.token(), deps.fetch).listTaskLists()

    /** The list with `listId` among the lists of the account, by its current name */
    const chosenList = async (tokens: TokenSource, listId: string) => {
        const list = (await listsOf(tokens)).find(it => it.id === listId)
        if (!list) {
            throw rejected("This list no longer exists. Choose another one.")
        }

        return { id: list.id, name: list.displayName }
    }

    void fastify.register(async (f) => {
        f.setErrorHandler((err, req, rep) => {
            const response = toResponse(err)
            if (!response) {
                req.log.error({ err }, "Request to the Microsoft To Do plugin failed")
                return rep.code(500).send({ error: "Internal", message: "Something went wrong on the server.", data: null })
            }

            return rep.code(response.status).send({ error: response.error, message: response.message, data: null })
        })

        f.get("/registration", () => ({ defaultAvailable: DEFAULT_CLIENT_ID !== null, defaultTenant: DEFAULT_TENANT }))

        f.post("/sign-ins", async (req, rep) => {
            const body = StartBody.parse(req.body ?? {})

            const clientId = body.clientId ?? DEFAULT_CLIENT_ID
            if (clientId === null) {
                throw rejected("The default registration is not available yet. Use a custom registration.")
            }
            const registration: Registration = { clientId, tenant: body.tenant ?? DEFAULT_TENANT }

            const signIn = await signIns.start(registration)
            if (signIn.state.status === "failed") {
                signIns.drop(signIn.id)
                throw rejected(signIn.state.message)
            }

            return rep.code(201).send(signInBody(signIn))
        })

        f.get("/sign-ins/:id", req => signInBody(signInOf(req.params)))

        f.delete("/sign-ins/:id", (req, rep) => {
            signIns.drop(IdParams.parse(req.params).id)
            return rep.code(204).send()
        })

        f.get("/sign-ins/:id/lists", async req => listsOf(finished(signInOf(req.params)).tokens))

        f.post("/targets", async (req, rep) => {
            const body = AddBody.parse(req.body)
            const signIn = signInOf({ id: body.signInId })
            const { tokens, account } = finished(signIn)

            const config: ToDoConfig = {
                ...signIn.registration,
                tokenCache: tokens.tokenCache(),
                account,
                list: await chosenList(tokens, body.listId),
                timeZone: body.timeZone,
                dayStartsAt: body.dayStartsAt
            }
            const row = await targets().add({ pluginId: deps.plugin.name, label: body.label, enabled: true, config })
            signIns.drop(signIn.id)

            return rep.code(201).send({ id: row.id })
        })

        f.get("/targets/:id", async (req) => {
            const { config } = await targetOf(req.params)
            if (!config) {
                throw rejected("The saved settings of this target cannot be read. Remove it and add it again.")
            }

            return {
                account: { username: config.account.username },
                list: config.list,
                timeZone: config.timeZone,
                dayStartsAt: config.dayStartsAt,
                custom: config.clientId !== DEFAULT_CLIENT_ID,
                tenant: config.tenant
            }
        })

        f.get("/targets/:id/lists", async (req) => {
            const config = parseConfig((await targetOf(req.params)).config)
            return listsOf(new TokenSource(deps.createMsalApp(config), config.tokenCache, config.account.id))
        })

        f.patch("/targets/:id", async (req) => {
            const { row, config: saved } = await targetOf(req.params)
            const body = ChangeBody.parse(req.body ?? {})
            const config = parseConfig(saved)

            let next: ToDoConfig = {
                ...config,
                timeZone: body.timeZone ?? config.timeZone,
                dayStartsAt: body.dayStartsAt ?? config.dayStartsAt
            }

            let tokens: TokenSource
            const signIn = body.signInId === undefined ? null : signInOf({ id: body.signInId })
            if (signIn) {
                const renewed = finished(signIn)
                // The tasks already in the list belong to the account that made them
                if (renewed.account.id !== config.account.id) {
                    throw rejected(`This target publishes to the lists of ${config.account.username}. Sign in as that account, or add ${renewed.account.username} as a new target.`)
                }

                tokens = renewed.tokens
                next = { ...next, ...signIn.registration, tokenCache: tokens.tokenCache(), account: renewed.account }
            } else {
                tokens = new TokenSource(deps.createMsalApp(config), config.tokenCache, config.account.id)
            }

            const moved = body.listId !== undefined && body.listId !== config.list.id
            if (moved) {
                next = { ...next, list: await chosenList(tokens, body.listId!) }
            }

            await targets().update(row.id, { config: next, ...body.label === undefined ? {} : { label: body.label } })
            if (signIn) {
                signIns.drop(signIn.id)
            }
            if (moved) {
                // Tasks in the old list are kept; every eligible Task is created again in the new one
                const forgotten = await app.forgetTargetTasks(row.id)
                log().info({ target: row.id, forgotten }, "Target points to another list; its task records were dropped")
            }

            return { id: row.id, moved }
        })
    }, { prefix: ROUTE_PREFIX })
}
