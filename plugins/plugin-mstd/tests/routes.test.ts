import { fastify, type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SignIns } from '../server/auth'
import { registerRoutes, ROUTE_PREFIX, type RouteDeps } from '../server/routes'
import { targetFactory, type TargetDeps } from '../server/target'
import { fakeGraph } from './fake-graph'
import { CANARY, failures, fakeMsal } from './fake-msal'
import { ProviderInstanceError } from './fake-server'
import { config, PLUGIN } from './fixtures'

vi.mock("@auto-track/server", () => import('./fake-server'))

interface Row {
    id: string
    pluginId: string
    label: string
    enabled: boolean
    config: Record<string, unknown>
}

const settled = () => new Promise(resolve => setImmediate(resolve))

describe("routes of the Microsoft To Do plugin", () => {
    let server: FastifyInstance
    let graph: ReturnType<typeof fakeGraph>
    let msal: ReturnType<typeof fakeMsal>
    let rows: Row[]
    let forgotten: string[]

    beforeEach(async () => {
        graph = fakeGraph({ "list-1": "School", "list-2": "Home" })
        msal = fakeMsal()
        rows = []
        forgotten = []

        const plugin = { name: PLUGIN }
        const log = { child: () => log, info: () => undefined, warn: () => undefined }
        // The part of ProviderSlot the routes use: validate with the real factory, then keep the row
        const targets = {
            listInstances: async () => rows,
            findInstance: async (id: string) => rows.find(it => it.id === id) ?? null,
            add: async (fields: Omit<Row, "id">) => {
                const row = { ...fields, id: `target-${rows.length + 1}` }
                await validate(row)
                rows.push(row)
                return row
            },
            update: async (id: string, patch: Partial<Row>) => {
                const row = { ...rows.find(it => it.id === id)!, ...patch }
                await validate(row)
                rows = rows.map(it => it.id === id ? row : it)
                return row
            }
        }
        const app = {
            getLogger: () => log,
            getProviders: () => ({ targets }),
            forgetTargetTasks: async (id: string) => forgotten.push(id)
        }
        const factory = targetFactory({ app, plugin, createMsalApp: msal.factory, fetch: graph.fetch } as unknown as TargetDeps)
        const validate = async (row: Row) => {
            try {
                await factory.validate!(row as never)
            } catch (e) {
                throw new ProviderInstanceError("rejected", "rejected", { cause: e })
            }
        }

        server = fastify()
        registerRoutes(server as never, { app, plugin, signIns: new SignIns(msal.factory), createMsalApp: msal.factory, fetch: graph.fetch } as unknown as RouteDeps)
        await server.ready()
    })

    afterEach(() => server.close())

    async function call(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) {
        const res = await server.inject({ method, url: ROUTE_PREFIX + path, ...body === undefined ? {} : { payload: body as object } })
        // No route may ever answer with a token
        expect(res.body).not.toContain(CANARY)
        return { status: res.statusCode, body: res.body === "" ? null : res.json<Record<string, unknown>>() }
    }

    /** Starts a sign-in with a custom registration and lets the user finish it */
    async function signedIn(): Promise<string> {
        const started = await call("POST", "/sign-ins", { clientId: "client-1" })
        msal.state.pending.at(-1)!.finish()
        await settled()
        return started.body!["id"] as string
    }

    const addBody = (signInId: string, fields: Record<string, unknown> = {}) => ({
        signInId, label: "Personal", listId: "list-1", timeZone: "America/Vancouver", ...fields
    })

    it("offers no default registration while there is none", async () => {
        expect((await call("GET", "/registration")).body).toEqual({ defaultAvailable: false, defaultTenant: "common" })
        expect(await call("POST", "/sign-ins", {})).toMatchObject({ status: 422, body: { message: expect.stringContaining("custom registration") as string } })
    })

    it("signs in with a device code and tells where the sign-in stands", async () => {
        const started = await call("POST", "/sign-ins", { clientId: " client-1 ", tenant: "consumers" })
        expect(started).toMatchObject({
            status: 201,
            body: { status: "pending", userCode: "ABCD-EFGH", verificationUri: "https://microsoft.com/devicelogin" }
        })
        expect(msal.state.registrations).toEqual([ { clientId: "client-1", tenant: "consumers" } ])

        const id = started.body!["id"] as string
        expect((await call("GET", `/sign-ins/${id}/lists`)).status).toBe(409)

        msal.state.pending[0]!.finish()
        await settled()

        expect((await call("GET", `/sign-ins/${id}`)).body).toEqual({ id, status: "signedIn", account: { username: "jane@outlook.com" } })
        expect((await call("GET", `/sign-ins/${id}/lists`)).body).toEqual([ { id: "list-1", displayName: "School" }, { id: "list-2", displayName: "Home" } ])
    })

    it("tells why Microsoft gave no code, or the user did not get in", async () => {
        msal.state.refuseCode = failures.noCode()
        expect(await call("POST", "/sign-ins", { clientId: "nope" })).toMatchObject({ status: 422, body: { error: "ConfigRejected", message: expect.stringContaining("gave no sign-in code") as string } })
        msal.state.refuseCode = null

        const started = await call("POST", "/sign-ins", { clientId: "client-1" })
        msal.state.pending[0]!.fail(failures.consent())
        await settled()
        expect((await call("GET", `/sign-ins/${started.body!["id"] as string}`)).body).toMatchObject({ status: "failed", message: expect.stringContaining("requires approval") as string })
    })

    it("drops a sign-in the user backed out of", async () => {
        const started = await call("POST", "/sign-ins", { clientId: "client-1" })
        const id = started.body!["id"] as string

        expect((await call("DELETE", `/sign-ins/${id}`)).status).toBe(204)
        expect((await call("GET", `/sign-ins/${id}`)).status).toBe(404)
        expect(msal.state.pending[0]!.request.cancel).toBe(true)
    })

    it("saves a target from a finished sign-in, on the server", async () => {
        const id = await signedIn()

        const added = await call("POST", "/targets", addBody(id))
        expect(added).toEqual({ status: 201, body: { id: "target-1" } })
        expect(rows[0]).toMatchObject({
            pluginId: PLUGIN,
            label: "Personal",
            enabled: true,
            config: {
                clientId: "client-1",
                tenant: "common",
                account: { id: "home-jane", username: "jane@outlook.com" },
                list: { id: "list-1", name: "School" },
                timeZone: "America/Vancouver",
                dayStartsAt: "12:00",
                tokenCache: expect.stringContaining("rt-0") as string
            }
        })

        // The sign-in is used up
        expect((await call("GET", `/sign-ins/${id}`)).status).toBe(404)
        expect((await call("GET", "/targets/target-1")).body).toEqual({
            account: { username: "jane@outlook.com" },
            list: { id: "list-1", name: "School" },
            timeZone: "America/Vancouver",
            dayStartsAt: "12:00",
            custom: true,
            tenant: "common"
        })
    })

    it("refuses a target without a finished sign-in, an existing list or valid settings", async () => {
        const started = await call("POST", "/sign-ins", { clientId: "client-1" })
        expect((await call("POST", "/targets", addBody(started.body!["id"] as string))).status).toBe(409)
        expect((await call("POST", "/targets", addBody("nope"))).status).toBe(404)

        const id = await signedIn()
        expect(await call("POST", "/targets", addBody(id, { listId: "gone" }))).toMatchObject({ status: 422, body: { message: expect.stringContaining("no longer exists") as string } })
        expect((await call("POST", "/targets", addBody(id, { timeZone: "Mars/Olympus" }))).status).toBe(400)
        expect((await call("POST", "/targets", addBody(id, { dayStartsAt: "noon" }))).status).toBe(400)
        expect(rows).toEqual([])
    })

    it("refuses a list that is already a target and keeps the sign-in for another try", async () => {
        await call("POST", "/targets", addBody(await signedIn()))

        const id = await signedIn()
        expect(await call("POST", "/targets", addBody(id))).toMatchObject({ status: 422, body: { message: "This list is already a target." } })
        expect((await call("POST", "/targets", addBody(id, { listId: "list-2" }))).status).toBe(201)
        expect(rows.map(it => (it.config["list"] as { name: string }).name)).toEqual([ "School", "Home" ])
    })

    it("changes the settings of a target without touching its task records", async () => {
        await call("POST", "/targets", addBody(await signedIn()))

        const changed = await call("PATCH", "/targets/target-1", { dayStartsAt: "06:00", label: "Mine" })
        expect(changed).toEqual({ status: 200, body: { id: "target-1", moved: false } })
        expect(rows[0]).toMatchObject({ label: "Mine", config: { dayStartsAt: "06:00", timeZone: "America/Vancouver", list: { id: "list-1" } } })
        expect(forgotten).toEqual([])
    })

    it("points a target to another list and makes it start over there", async () => {
        await call("POST", "/targets", addBody(await signedIn()))

        expect((await call("GET", "/targets/target-1/lists")).body).toHaveLength(2)
        expect((await call("PATCH", "/targets/target-1", { listId: "list-2" })).body).toEqual({ id: "target-1", moved: true })
        expect(rows[0]!.config["list"]).toEqual({ id: "list-2", name: "Home" })
        expect(forgotten).toEqual([ "target-1" ])

        // The list it already has is no move
        expect((await call("PATCH", "/targets/target-1", { listId: "list-2" })).body).toEqual({ id: "target-1", moved: false })
        expect(forgotten).toEqual([ "target-1" ])
    })

    it("signs a target in again, as the same account only", async () => {
        rows.push({ id: "target-1", pluginId: PLUGIN, label: "Personal", enabled: true, config: config({ tokenCache: "{\"accounts\":[],\"refreshToken\":\"\"}" }) })
        msal.state.signedOut = true
        expect((await call("GET", "/targets/target-1/lists")).status).toBe(409)
        expect(await call("PATCH", "/targets/target-1", { dayStartsAt: "06:00" })).toMatchObject({ status: 422, body: { message: "The sign-in ran out. Sign in again." } })
        msal.state.signedOut = false

        const other = await call("POST", "/sign-ins", { clientId: "client-2" })
        msal.state.pending.at(-1)!.finish({ homeAccountId: "home-joe", username: "joe@outlook.com" } as never)
        await settled()
        expect(await call("PATCH", "/targets/target-1", { signInId: other.body!["id"] })).toMatchObject({ status: 422, body: { message: expect.stringContaining("Sign in as that account") as string } })

        const started = await call("POST", "/sign-ins", { clientId: "client-2" })
        msal.state.pending.at(-1)!.finish()
        await settled()
        expect((await call("PATCH", "/targets/target-1", { signInId: started.body!["id"] })).status).toBe(200)
        expect(rows[0]!.config).toMatchObject({ clientId: "client-2", list: { id: "list-1" }, tokenCache: expect.stringContaining("rt-0") as string })
    })

    it("knows only the targets of this plugin", async () => {
        rows.push({ id: "target-9", pluginId: "@auto-track/plugin-calendar", label: "Nextcloud", enabled: true, config: {} })

        expect((await call("GET", "/targets/target-9")).status).toBe(404)
        expect((await call("PATCH", "/targets/target-9", { dayStartsAt: "06:00" })).status).toBe(404)
        expect((await call("GET", "/targets/nope/lists")).status).toBe(404)
    })
})
