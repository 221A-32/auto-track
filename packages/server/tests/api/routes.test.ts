import { fastify, type FastifyInstance } from 'fastify'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_PREFIX, API_SERVER_OPTIONS, OPENAPI_PATH, apiRoutes } from '../../src/api'
import type { AutoTrack } from '../../src/core'
import type { RunScope, RunTrigger, StartedRun, SyncRun } from '../../src/core/builtin/sync'
import { ProviderRegistry, ProviderRejection } from '../../src/core/providers'
import type { PrismaClient } from '../../src/generated/prisma/client'
import { Events } from '../../src/plugins/events'
import type { Plugin } from '../../src/plugins/plugin'

/** Stands in for every credential; must never show up in a response */
const CANARY = "CANARY-SECRET-7f3a"

/** The application the routes act on; replaced for every test */
const current = vi.hoisted(() => ({
    app: null as unknown,
    /** Stands in for the schedule of the Sync plugin */
    schedule: null as unknown as {
        get: () => { enabled: boolean; periodMs: number; nextRunAt: Date | null }
        set: (next: { enabled: boolean; periodMs: number }) => Promise<{ enabled: boolean; periodMs: number; nextRunAt: Date | null }>
    }
}))

// The routes get the application from `getAppInstance`. The real module starts the server
// when imported, so it is replaced as a whole.
vi.mock("../../src/main", () => ({ getAppInstance: () => current.app }))
// The schedule is the Sync plugin's; the routes ask it directly
vi.mock("../../src/core/builtin/sync", async original => ({
    ...await original<typeof import("../../src/core/builtin/sync")>(),
    getSyncSchedule: () => current.schedule.get(),
    setSyncSchedule: (next: { enabled: boolean; periodMs: number }) => current.schedule.set(next)
}))

interface Row {
    id: string
    pluginId: string
    label: string
    enabled: boolean
    config: unknown
    createdAt: Date
    updatedAt: Date
    /** Only a source has the outcome of its last pull; the database fills these in for a new one */
    status: "OK" | "STALE" | "EXPIRED" | "ERROR" | "SIGN_IN_REQUIRED"
    lastSuccessAt: Date | null
    lastError: string | null
}

/** The part of a Prisma model delegate that ProviderRegistry uses, kept in memory */
function instanceTable() {
    const rows = new Map<string, Row>()
    let nextId = 1

    return {
        findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
        findMany: async (args?: { where?: { enabled?: boolean } }) => {
            return [ ...rows.values() ].filter(it => args?.where?.enabled === undefined || it.enabled === args.where.enabled)
        },
        create: async ({ data }: { data: Pick<Row, "label" | "enabled" | "config"> & { plugin: { connectOrCreate: { where: { id: string } } } } }) => {
            const { plugin, ...fields } = data
            const row: Row = {
                ...fields,
                id: `instance-${nextId++}`,
                pluginId: plugin.connectOrCreate.where.id,
                status: "OK",
                lastSuccessAt: null,
                lastError: null,
                createdAt: new Date("2026-11-20T10:00:00Z"),
                updatedAt: new Date("2026-11-20T10:00:00Z")
            }
            rows.set(row.id, row)
            return row
        },
        update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
            const row = { ...rows.get(where.id)!, ...data, updatedAt: new Date("2026-11-21T10:00:00Z") }
            rows.set(row.id, row)
            return row
        },
        delete: async ({ where }: { where: { id: string } }) => {
            rows.delete(where.id)
        },
        /** Not part of Prisma: lets a test put a row into the state a pull would leave it in */
        patch: (id: string, data: Partial<Row>) => {
            rows.set(id, { ...rows.get(id)!, ...data })
        }
    }
}

function plugin(name: string, webBase: string | null = null): Plugin {
    return { name, version: "1.0.0", author: [ "someone" ], path: `/plugins/${name}`, webBase, instance: { onLoad: () => undefined } }
}

/** A course as a source reports it, part of a course of the user */
const sourceCourse = { id: "source-course-1", name: "CPEN 221 Software Construction", active: true, term: "2026W1", sourceId: "instance-1", identifier: "course:1", courseId: "course-1" }
const course = { id: "course-1", shortName: "CPEN 221", name: null as string | null, archived: false, sources: [ sourceCourse ] }
/** The same course in the response of the API */
const courseBody = {
    id: "course-1",
    shortName: "CPEN 221",
    name: null,
    archived: false,
    sources: [ { id: "source-course-1", sourceId: "instance-1", name: "CPEN 221 Software Construction", term: "2026W1", active: true } ]
}

const task = {
    id: "task-1",
    title: "Lab 3",
    brief: "Scheduling",
    link: "https://canvas.example/lab3",
    due: new Date("2026-11-30T07:59:00Z"),
    done: false,
    type: "ASSIGNMENT",
    sourceType: "assignment",
    sourceId: "instance-1",
    sourceCourseId: sourceCourse.id,
    identifier: "assignment/42",
    createdBy: "canvas",
    lastSyncedAt: new Date("2026-11-20T10:00:00Z"),
    createdAt: new Date("2026-11-20T10:00:00Z"),
    updatedAt: new Date("2026-11-20T10:00:00Z")
}

/** The same Task as the database returns it for a response: with its course, its source and its copies in targets */
const taskRow = {
    ...task,
    sourceCourse: { ...sourceCourse, course },
    // The last pull that read everything started after the Task was last seen, and it covers every date
    source: { status: "OK", lastSuccessStartedAt: new Date("2026-11-20T09:00:00Z"), lastWindowFrom: null, lastWindowTo: null },
    targets: [
        { targetId: "target-1", state: "SYNCED", lastError: null, lastPushedAt: new Date("2026-11-20T10:05:00Z") },
        { targetId: "target-2", state: "FAILED", lastError: "The list is full.", lastPushedAt: null }
    ]
}

/** An application with real provider bookkeeping and fakes for everything behind it */
function fakeApp() {
    const canvas = plugin("@auto-track/plugin-canvas", "/plugins/canvas/web")
    const caldav = plugin("caldav")
    const plugins = new Map([ canvas, caldav ].map(it => [ it.name, it ]))
    const configs = new Map<string, Record<string, unknown>>()
    const taskQueries: unknown[] = []
    const runs: SyncRun[] = []
    let finishRun: (() => void) | null = null
    const database = { reachable: true }
    let courseChange: Record<string, unknown> = {}
    const moves: [string, string | null][] = []
    const forgotten: string[] = []
    let schedule: { enabled: boolean; periodMs: number; nextRunAt: Date | null } = { enabled: true, periodMs: 3_600_000, nextRunAt: new Date("2026-11-20T10:30:00Z") }

    const prisma = {
        $queryRaw: async () => {
            if (!database.reachable) {
                throw new Error(`cannot connect with password ${CANARY}`)
            }

            return [ { "?column?": 1 } ]
        },
        sourceProviderInstance: instanceTable(),
        targetProviderInstance: instanceTable(),
        task: {
            findMany: async (args: unknown) => {
                taskQueries.push(args)
                return [ taskRow ]
            },
            findUnique: async ({ where }: { where: { id: string } }) => where.id === task.id ? taskRow : null
        }
    }

    const providers = new ProviderRegistry(() => prisma as unknown as PrismaClient, () => pino({ level: "silent" }))
    // Rejects a config without a url, like a plugin validating its settings would
    const factory = {
        create(instance: { config: unknown }) {
            const config = instance.config as Record<string, unknown>
            if (config["url"] === "https://down.example") {
                throw new ProviderRejection("Could not reach down.example.")
            }
            if (typeof config["url"] !== "string") {
                throw new Error(`url is missing from ${JSON.stringify(config)}`)
            }

            return {
                pullStreaming: async function* () { /* nothing to pull */ },
                push: async () => ({ remoteId: "remote-1" }),
                describe: () => `${String(config["url"])} · Jane Doe`
            }
        }
    }
    providers.registerSourceFactory(canvas, factory)
    providers.registerTargetFactory(caldav, factory)

    const app = {
        getProviders: () => providers,
        getPluginManager: () => ({
            getPlugin: (name: string) => plugins.get(name) ?? null,
            listPlugins: () => [ ...plugins.values() ]
        }),
        getPrisma: () => prisma,
        listCourses: async () => [ { ...course, ...courseChange } ],
        updateCourse: async (id: string, patch: Record<string, unknown>) => {
            if (id !== course.id) {
                return null
            }

            courseChange = { ...courseChange, ...patch }
            return { ...course, ...courseChange }
        },
        moveSourceCourse: async (id: string, courseId: string | null) => {
            moves.push([ id, courseId ])
            return id !== sourceCourse.id ? "no_source_course" : courseId !== null && courseId !== course.id ? "no_course" : "moved"
        },
        getConfig: async (it: Plugin) => configs.get(it.name) ?? {},
        saveConfig: async (it: Plugin, config: Record<string, unknown>) => {
            configs.set(it.name, config)
        },
        startRun: (trigger: RunTrigger, scope: RunScope = { sourceId: null, targetId: null }): StartedRun | null => {
            if (finishRun) {
                return null
            }

            const run: SyncRun = { id: `run-${runs.length + 1}`, trigger, scope, status: "running", startedAt: new Date(), finishedAt: null, result: null }
            runs.unshift(run)
            const done = new Promise<void>((resolve) => {
                finishRun = () => {
                    run.status = "finished"
                    run.finishedAt = new Date()
                    finishRun = null
                    resolve()
                }
            })

            return { run, done }
        },
        listRuns: (limit = 10) => runs.slice(0, limit),
        forgetTargetTasks: async (id: string) => {
            forgotten.push(id)
            return 23
        }
    }

    current.schedule = {
        get: () => ({ ...schedule }),
        set: async (next: { enabled: boolean; periodMs: number }) => {
            schedule = { ...next, nextRunAt: next.enabled ? new Date("2026-11-20T11:00:00Z") : null }
            return { ...schedule }
        }
    }

    return { app: app as unknown as AutoTrack, taskQueries, database, sources: prisma.sourceProviderInstance, targets: prisma.targetProviderInstance, moves, forgotten, finishRun: () => finishRun?.() }
}

describe("HTTP API", () => {
    let server: FastifyInstance
    let fake: ReturnType<typeof fakeApp>
    /** Every response body sent during the test */
    let bodies: string[]
    const registered = new Set<string>()

    beforeEach(async () => {
        fake = fakeApp()
        current.app = fake.app
        bodies = []
        registered.clear()

        server = fastify(API_SERVER_OPTIONS)
        server.addHook("onRoute", (route) => {
            for (const method of [ route.method ].flat()) {
                // HEAD routes are added by Fastify; the wildcard answers unknown paths with 404
                if (method !== "HEAD" && !route.url.endsWith("/*")) {
                    registered.add(`${method} ${route.url}`)
                }
            }
        })
        server.addHook("onSend", async (_req, _rep, payload) => {
            bodies.push(String(payload ?? ""))
            return payload
        })
        await server.register(apiRoutes, { prefix: API_PREFIX })
        await server.ready()
    })

    afterEach(async () => {
        expect(bodies.join("\n"), "a response contains a credential").not.toContain(CANARY)
        await server.close()
    })

    const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) => {
        return server.inject({ method, url: API_PREFIX + url, ...(payload ? { payload } : {}) })
    }

    const addSource = (config: object = { url: "https://canvas.example", cookies: CANARY }) => {
        return call("POST", "/sources", { pluginId: "@auto-track/plugin-canvas", label: "UBC", config })
    }

    it("serves an OpenAPI document that covers every route", async () => {
        const res = await call("GET", OPENAPI_PATH)
        const doc = res.json() as { openapi: string; paths: Record<string, Record<string, { operationId?: string; tags?: string[]; summary?: string }>> }

        const documented = Object.entries(doc.paths).flatMap(([ url, item ]) => {
            return Object.keys(item).map(method => `${method.toUpperCase()} ${url.replaceAll(/\{(\w+)\}/g, ":$1")}`)
        })
        // The document itself is left out of it
        const expected = [ ...registered ].filter(it => !it.endsWith(OPENAPI_PATH))

        expect(res.statusCode).toBe(200)
        expect(doc.openapi).toBe("3.1.0")
        expect(documented.sort()).toEqual(expected.sort())

        const operations = Object.values(doc.paths).flatMap(it => Object.values(it))
        const ids = operations.map(it => it.operationId)
        expect(operations.every(it => it.operationId && it.summary && it.tags?.length), "an operation lacks an id, summary or tag").toBe(true)
        expect(new Set(ids).size, "operation ids are not unique").toBe(ids.length)
    })

    describe("health", () => {
        it("answers ok while the database is reachable", async () => {
            const res = await call("GET", "/health")

            expect(res.statusCode).toBe(200)
            expect(res.json()).toEqual({ status: "ok" })
        })

        it("answers 503 without the cause while the database is unreachable", async () => {
            fake.database.reachable = false

            const res = await call("GET", "/health")

            expect(res.statusCode).toBe(503)
            expect(res.json()).toEqual({ error: "Internal", message: "The database is not reachable.", data: null })
        })
    })

    describe("plugins", () => {
        it("lists plugins with what they provide", async () => {
            const res = await call("GET", "/plugins")

            expect(res.statusCode).toBe(200)
            expect(res.json()).toEqual([
                {
                    name: "@auto-track/plugin-canvas",
                    version: "1.0.0",
                    author: [ "someone" ],
                    builtin: false,
                    source: true,
                    target: false,
                    webEntry: "/plugin/assets/%40auto-track%2Fplugin-canvas/index.js"
                },
                { name: "caldav", version: "1.0.0", author: [ "someone" ], builtin: false, source: false, target: true, webEntry: null }
            ])
        })

        it("saves and returns the config of a plugin addressed by its URL-encoded name", async () => {
            const url = `/plugins/${encodeURIComponent("@auto-track/plugin-canvas")}/config`

            expect((await call("GET", url)).json()).toEqual({})

            const saved = await call("PUT", url, { rules: [ { name: "Skip", title: "optional" } ] })
            expect(saved.statusCode).toBe(200)
            expect((await call("GET", url)).json()).toEqual({ rules: [ { name: "Skip", title: "optional" } ] })
        })

        it("answers 404 for the config of a plugin that is not loaded", async () => {
            const res = await call("GET", "/plugins/nope/config")

            expect(res.statusCode).toBe(404)
            expect(res.json()).toMatchObject({ error: "NotFound", data: null })
        })

        it("rejects a config that is not an object", async () => {
            const res = await server.inject({
                method: "PUT",
                url: `${API_PREFIX}/plugins/caldav/config`,
                headers: { "content-type": "application/json" },
                payload: "[1]"
            })

            expect(res.statusCode).toBe(400)
            expect(res.json()).toMatchObject({ error: "IllegalRequest" })
        })
    })

    describe("sources and targets", () => {
        it("adds a source and never returns its config", async () => {
            const res = await addSource()

            expect(res.statusCode).toBe(201)
            expect(res.json()).toEqual({
                id: "instance-1",
                pluginId: "@auto-track/plugin-canvas",
                label: "UBC",
                enabled: true,
                active: true,
                summary: "https://canvas.example · Jane Doe",
                createdAt: "2026-11-20T10:00:00.000Z",
                updatedAt: "2026-11-20T10:00:00.000Z",
                status: "OK",
                lastSuccessAt: null,
                lastError: null
            })

            const listed = await call("GET", "/sources")
            expect(listed.json()).toEqual([ res.json() ])
            expect((await call("GET", "/sources/instance-1")).json()).toEqual(res.json())
            // Sources and targets are separate collections
            expect((await call("GET", "/targets")).json()).toEqual([])
        })

        it("rejects a body with missing or unknown fields", async () => {
            const missing = await call("POST", "/sources", { pluginId: "@auto-track/plugin-canvas", config: {} })
            const unknown = await call("POST", "/sources", { pluginId: "@auto-track/plugin-canvas", label: "x", config: { url: "https://x" }, id: "mine" })

            expect(missing.statusCode).toBe(400)
            expect(unknown.statusCode).toBe(400)
            expect(missing.json()).toMatchObject({ error: "IllegalRequest", data: null })
        })

        it("rejects a plugin that provides no instance of that kind", async () => {
            // caldav registered a target factory only
            const res = await call("POST", "/sources", { pluginId: "caldav", label: "x", config: { url: "https://x" } })

            expect(res.statusCode).toBe(400)
            expect(res.json()).toMatchObject({ error: "IllegalRequest" })
        })

        it("answers 422 without echoing the config when the plugin rejects it", async () => {
            const res = await addSource({ cookies: CANARY })

            expect(res.statusCode).toBe(422)
            expect(res.json()).toEqual({ error: "ConfigRejected", message: "The plugin did not accept these settings.", data: null })
            expect((await call("GET", "/sources")).json()).toEqual([])
        })

        it("passes on the reason a plugin wrote for the user", async () => {
            const added = await addSource({ url: "https://down.example", cookies: CANARY })
            expect(added.statusCode).toBe(422)
            expect(added.json()).toEqual({ error: "ConfigRejected", message: "Could not reach down.example.", data: null })

            await addSource()
            const updated = await call("PATCH", "/sources/instance-1", { config: { url: "https://down.example" } })
            expect(updated.json()).toEqual({ error: "ConfigRejected", message: "Could not reach down.example.", data: null })
        })

        it("updates the given fields and keeps the others", async () => {
            await addSource()

            const res = await call("PATCH", "/sources/instance-1", { enabled: false })

            expect(res.statusCode).toBe(200)
            // A disabled instance has no provider that could describe it
            expect(res.json()).toMatchObject({ label: "UBC", enabled: false, active: false, summary: null, updatedAt: "2026-11-21T10:00:00.000Z" })
        })

        it("reports the outcome of the last pull of a source, until new settings are accepted", async () => {
            await addSource()
            fake.sources.patch("instance-1", {
                status: "EXPIRED",
                lastSuccessAt: new Date("2026-11-20T11:00:00Z"),
                lastError: "The session ran out."
            })
            const expired = { status: "EXPIRED", lastSuccessAt: "2026-11-20T11:00:00.000Z", lastError: "The session ran out." }

            expect((await call("GET", "/sources/instance-1")).json()).toMatchObject(expired)
            // Changing something else does not vouch for the credentials
            expect((await call("PATCH", "/sources/instance-1", { label: "Renamed" })).json()).toMatchObject(expired)

            const renewed = await call("PATCH", "/sources/instance-1", { config: { url: "https://canvas.example", cookies: CANARY } })
            expect(renewed.json()).toMatchObject({ status: "OK", lastSuccessAt: "2026-11-20T11:00:00.000Z", lastError: null })
        })

        const addTarget = () => call("POST", "/targets", { pluginId: "caldav", label: "Tasks", config: { url: "https://dav.example", password: CANARY } })

        it("reports how the last run went for a target, until new settings are accepted", async () => {
            const added = await addTarget()
            expect(added.statusCode).toBe(201)
            expect(added.json()).toMatchObject({ status: "OK", lastError: null })
            // Only a source is pulled
            expect(added.json()).not.toHaveProperty("lastSuccessAt")

            fake.targets.patch("instance-1", { status: "SIGN_IN_REQUIRED", lastError: "Sign in again." })
            expect((await call("GET", "/targets/instance-1")).json()).toMatchObject({ status: "SIGN_IN_REQUIRED", lastError: "Sign in again." })

            const renewed = await call("PATCH", "/targets/instance-1", { config: { url: "https://dav.example", password: CANARY } })
            expect(renewed.json()).toMatchObject({ status: "OK", lastError: null })
        })

        it("makes a target forget what it published, and only a target", async () => {
            await addTarget()

            const res = await call("POST", "/targets/instance-1/forget")
            expect(res.statusCode).toBe(200)
            expect(res.json()).toEqual({ forgotten: 23 })
            expect(fake.forgotten).toEqual([ "instance-1" ])

            expect((await call("POST", "/targets/nope/forget")).statusCode).toBe(404)
            expect((await call("POST", "/sources/instance-1/forget")).statusCode).toBe(404)
        })

        it("rejects an empty update", async () => {
            await addSource()

            expect((await call("PATCH", "/sources/instance-1", {})).statusCode).toBe(400)
        })

        it("removes a source", async () => {
            await addSource()

            const res = await call("DELETE", "/sources/instance-1")

            expect(res.statusCode).toBe(204)
            expect(res.body).toBe("")
            expect((await call("GET", "/sources/instance-1")).statusCode).toBe(404)
        })

        it("answers 404 for an unknown id on every instance route", async () => {
            const responses = await Promise.all([
                call("GET", "/targets/nope"),
                call("PATCH", "/targets/nope", { label: "x" }),
                call("DELETE", "/targets/nope"),
                call("POST", "/targets/nope/retry")
            ])

            expect(responses.map(it => it.statusCode)).toEqual([ 404, 404, 404, 404 ])
            expect(responses.map(it => (it.json() as { error: string }).error)).toEqual([ "NotFound", "NotFound", "NotFound", "NotFound" ])
        })
    })

    describe("runs", () => {
        it("starts a run and refuses a second one while it is in progress", async () => {
            const first = await call("POST", "/runs")
            const second = await call("POST", "/runs")

            expect(first.statusCode).toBe(202)
            expect(first.json()).toMatchObject({ id: "run-1", trigger: "manual", sourceId: null, targetId: null, status: "running", finishedAt: null, result: null })
            expect(second.statusCode).toBe(409)
            expect(second.json()).toEqual({ error: "Conflict", message: "A refresh is already running.", data: null })

            fake.finishRun()
            expect((await call("POST", "/runs")).statusCode).toBe(202)
        })

        it("lists runs newest first, up to the limit", async () => {
            await call("POST", "/runs")
            fake.finishRun()
            await call("POST", "/runs")

            const all = await call("GET", "/runs")
            const one = await call("GET", "/runs?limit=1")

            expect((all.json() as { id: string; status: string }[]).map(it => [ it.id, it.status ])).toEqual([ [ "run-2", "running" ], [ "run-1", "finished" ] ])
            expect(one.json()).toHaveLength(1)
            expect((await call("GET", "/runs?limit=0")).statusCode).toBe(400)
        })

        it("refreshes one source and retries one target with a run limited to it", async () => {
            await addSource()
            await call("POST", "/targets", { pluginId: "caldav", label: "Tasks", config: { url: "https://dav.example", password: CANARY } })

            const refresh = await call("POST", "/sources/instance-1/refresh")
            fake.finishRun()
            const retry = await call("POST", "/targets/instance-1/retry")

            expect(refresh.statusCode).toBe(202)
            expect(refresh.json()).toMatchObject({ sourceId: "instance-1", targetId: null })
            expect(retry.json()).toMatchObject({ sourceId: null, targetId: "instance-1" })
        })

        it("refuses to refresh a disabled source", async () => {
            await addSource()
            await call("PATCH", "/sources/instance-1", { enabled: false })

            const res = await call("POST", "/sources/instance-1/refresh")

            expect(res.statusCode).toBe(409)
            expect(res.json()).toMatchObject({ error: "Conflict", message: "This source is disabled." })
        })
    })

    describe("schedule", () => {
        it("tells and changes when runs are started automatically", async () => {
            expect((await call("GET", "/schedule")).json()).toEqual({ enabled: true, periodMs: 3_600_000, nextRunAt: "2026-11-20T10:30:00.000Z" })

            const off = await call("PUT", "/schedule", { enabled: false, periodMs: 900_000 })
            expect(off.statusCode).toBe(200)
            expect(off.json()).toEqual({ enabled: false, periodMs: 900_000, nextRunAt: null })
            expect((await call("GET", "/schedule")).json()).toEqual(off.json())
        })

        it("rejects an interval that is missing, too short or not a whole number", async () => {
            const responses = await Promise.all([
                call("PUT", "/schedule", { enabled: true }),
                call("PUT", "/schedule", { enabled: true, periodMs: 999 }),
                call("PUT", "/schedule", { enabled: true, periodMs: 90_000.5 }),
                call("PUT", "/schedule", { enabled: "yes", periodMs: 900_000 })
            ])

            expect(responses.map(it => it.statusCode)).toEqual([ 400, 400, 400, 400 ])
        })
    })

    describe("tasks", () => {
        const body = {
            id: "task-1",
            title: "Lab 3",
            brief: "Scheduling",
            link: "https://canvas.example/lab3",
            due: "2026-11-30T07:59:00.000Z",
            done: false,
            type: "ASSIGNMENT",
            sourceType: "assignment",
            excludedBy: [],
            availability: "PRESENT",
            targets: [
                { targetId: "target-1", state: "SYNCED", error: null, pushedAt: "2026-11-20T10:05:00.000Z" },
                { targetId: "target-2", state: "FAILED", error: "The list is full.", pushedAt: null }
            ],
            sourceId: "instance-1",
            identifier: "assignment/42",
            course: { id: "course-1", shortName: "CPEN 221", name: "CPEN 221 Software Construction", term: "2026W1" },
            lastSyncedAt: "2026-11-20T10:00:00.000Z",
            createdAt: "2026-11-20T10:00:00.000Z",
            updatedAt: "2026-11-20T10:00:00.000Z"
        }

        it("lists tasks with their course, sorted by due time", async () => {
            const res = await call("GET", "/tasks")

            expect(res.statusCode).toBe(200)
            expect(res.json()).toEqual([ body ])
            expect(fake.taskQueries).toEqual([ { where: {}, include: { sourceCourse: { include: { course: true } }, source: true, targets: { orderBy: { targetId: "asc" } } }, orderBy: [ { due: { sort: "asc", nulls: "last" } }, { id: "asc" } ] } ])
        })

        it("turns the query into filters", async () => {
            await call("GET", "/tasks?sourceId=s1&courseId=c1&q=lab")

            expect(fake.taskQueries[0]).toMatchObject({
                // A course is the user's, so the filter covers it in every source
                where: { sourceId: "s1", sourceCourse: { courseId: "c1" }, title: { contains: "lab", mode: "insensitive" } }
            })
        })

        it("rejects an unknown query parameter or status", async () => {
            expect((await call("GET", "/tasks?status=done")).statusCode).toBe(400)
            expect((await call("GET", "/tasks?done=true")).statusCode).toBe(400)
        })

        it("tells what excludes a task as plugins say at that moment, and filters on it", async () => {
            const rule = Events.evTaskFilter.register((ev) => {
                // A rule sees the course too, as a target would
                if (ev.task.course.shortName === "CPEN 221" && ev.task.title.startsWith("Lab")) {
                    ev.exclude("Skip labs")
                }
            })

            try {
                expect((await call("GET", "/tasks")).json()).toEqual([ { ...body, excludedBy: [ "Skip labs" ] } ])
                expect((await call("GET", "/tasks/task-1")).json()).toMatchObject({ excludedBy: [ "Skip labs" ] })
                expect((await call("GET", "/tasks?status=excluded")).json()).toHaveLength(1)
                expect((await call("GET", "/tasks?status=eligible")).json()).toEqual([])
            } finally {
                Events.evTaskFilter.removeHandler(rule)
            }

            // The rule is gone, and so is the exclusion, without a run in between
            expect((await call("GET", "/tasks?status=eligible")).json()).toEqual([ body ])
            expect((await call("GET", "/tasks?status=excluded")).json()).toEqual([])
        })

        it("gets one task, or 404", async () => {
            expect((await call("GET", "/tasks/task-1")).json()).toEqual(body)
            expect((await call("GET", "/tasks/nope")).statusCode).toBe(404)
        })
    })

    describe("courses", () => {
        it("lists courses with what each source calls them", async () => {
            expect((await call("GET", "/courses")).json()).toEqual([ courseBody ])
        })

        it("changes the short name and archives a course", async () => {
            const renamed = await call("PATCH", "/courses/course-1", { shortName: "Software" })
            expect(renamed.statusCode).toBe(200)
            expect(renamed.json()).toEqual({ ...courseBody, shortName: "Software" })

            const cleared = await call("PATCH", "/courses/course-1", { shortName: null, archived: true })
            expect(cleared.json()).toEqual({ ...courseBody, shortName: null, archived: true })

            const named = await call("PATCH", "/courses/course-1", { name: "Software Construction" })
            expect(named.json()).toMatchObject({ name: "Software Construction" })
            expect((await call("PATCH", "/courses/course-1", { name: null })).json()).toMatchObject({ name: null })
        })

        it("rejects a change of nothing, of something else, or of a course that does not exist", async () => {
            expect((await call("PATCH", "/courses/course-1", {})).statusCode).toBe(400)
            expect((await call("PATCH", "/courses/course-1", { term: "x" })).statusCode).toBe(400)
            expect((await call("PATCH", "/courses/course-1", { name: "x".repeat(201) })).statusCode).toBe(400)
            expect((await call("PATCH", "/courses/course-1", { shortName: "x".repeat(101) })).statusCode).toBe(400)
            expect((await call("PATCH", "/courses/nope", { archived: true })).statusCode).toBe(404)
        })

        it("moves a course of a source into another course or one of its own, and answers with every course", async () => {
            const merged = await call("PATCH", "/source-courses/source-course-1", { courseId: "course-1" })
            expect(merged.statusCode).toBe(200)
            expect(merged.json()).toEqual([ courseBody ])

            expect((await call("PATCH", "/source-courses/source-course-1", { courseId: null })).statusCode).toBe(200)
            expect(fake.moves).toEqual([ [ "source-course-1", "course-1" ], [ "source-course-1", null ] ])
        })

        it("answers 404 when what is moved or where it is moved to does not exist, and 400 without a destination", async () => {
            expect((await call("PATCH", "/source-courses/nope", { courseId: null })).statusCode).toBe(404)
            expect((await call("PATCH", "/source-courses/source-course-1", { courseId: "nope" })).statusCode).toBe(404)
            expect((await call("PATCH", "/source-courses/source-course-1", {})).statusCode).toBe(400)
        })
    })

    it("answers unknown API paths and malformed JSON with the Error body", async () => {
        const unknown = await call("GET", "/nope")
        const malformed = await server.inject({
            method: "POST",
            url: `${API_PREFIX}/sources`,
            headers: { "content-type": "application/json" },
            payload: "{"
        })

        expect(unknown.statusCode).toBe(404)
        expect(unknown.json()).toMatchObject({ error: "NotFound", data: null })
        expect(malformed.statusCode).toBe(400)
        expect(malformed.json()).toMatchObject({ error: "IllegalRequest", data: null })
    })
})
