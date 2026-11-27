import pino from 'pino'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutoTrack } from '../../src/core'
import { builtinSyncPlugin, startSync } from '../../src/core/builtin/sync'
import type { ActiveSource } from '../../src/core/providers'
import { SourceAuthExpiredError, type SourceProvider } from '../../src/core/source-provider'
import type { StudentTask } from '../../src/core/task'

/** Stands in for every credential; must never be recorded as the reason of a failure */
const CANARY = "CANARY-SECRET-7f3a"

/** The application the sync acts on; replaced for every test */
const current = vi.hoisted(() => ({ app: null as unknown }))

// The sync gets the application from `getAppInstance`. The real module starts the server
// when imported, so it is replaced as a whole.
vi.mock("../../src/main", () => ({ getAppInstance: () => current.app }))

function task(identifier: string): StudentTask {
    return { title: identifier, brief: "", link: "", due: null, done: false, source: "", course: "course-1", type: "OTHER", identifier }
}

function source(id: string, pull: SourceProvider["pullStreaming"]): ActiveSource {
    return { instance: { id, pluginId: "canvas" } as ActiveSource["instance"], provider: { pullStreaming: pull } }
}

/** An application with the given sources, no targets, and a record of what the sync wrote */
function fakeApp(sources: ActiveSource[]) {
    const saved: StudentTask[] = []
    const recorded = new Map<string, Record<string, unknown>>()

    const app = {
        getFastify: () => ({ log: pino({ level: "silent" }) }),
        getPluginManager: () => ({ getPlugin: () => null }),
        getActiveSources: () => sources,
        getActiveTargets: () => [],
        addTask: async (_plugin: unknown, it: StudentTask) => {
            saved.push(it)
            return `task-${saved.length}`
        },
        getPrisma: () => ({
            task: { findMany: async () => [] },
            sourceProviderInstance: {
                updateMany: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
                    recorded.set(where.id, data)
                }
            }
        })
    }

    return { app: app as unknown as AutoTrack, saved, recorded }
}

/** Runs a full sync to its end and returns its result */
async function sync() {
    const started = startSync("manual")!
    await started.done

    expect(started.run.status).toBe("finished")
    return started.run.result!
}

describe("builtin sync", () => {
    beforeEach(async () => {
        // The sync logs under the name of its plugin, which it learns when loaded
        await builtinSyncPlugin.instance.onLoad.call(builtinSyncPlugin, null as unknown as AutoTrack)
    })

    it("saves pulled tasks under their source and records the source as OK", async () => {
        const fake = fakeApp([ source("source-1", async function* () {
            yield task("a")
            yield task("b")
        }) ])
        current.app = fake.app

        const result = await sync()

        expect(result).toMatchObject({ sources: 1, sourcesFailed: 0, saved: 2 })
        expect(fake.saved.map(it => [ it.source, it.identifier ])).toEqual([ [ "source-1", "a" ], [ "source-1", "b" ] ])
        expect(fake.recorded.get("source-1")).toEqual({ status: "OK", lastSuccessAt: expect.any(Date), lastError: null })
    })

    it("records a source whose pull fails as stale, without the cause, and still pulls the others", async () => {
        const fake = fakeApp([
            source("source-1", async function* () {
                yield task("a")
                throw new Error(`request with cookie ${CANARY} failed`)
            }),
            source("source-2", async function* () {
                yield task("b")
            })
        ])
        current.app = fake.app

        const result = await sync()

        expect(result).toMatchObject({ sources: 2, sourcesFailed: 1, saved: 2 })
        // Neither the time of the last success nor the Task pulled before the failure is lost
        expect(fake.recorded.get("source-1")).toEqual({ status: "STALE", lastError: expect.any(String) })
        expect(JSON.stringify(fake.recorded.get("source-1"))).not.toContain(CANARY)
        expect(fake.recorded.get("source-2")).toMatchObject({ status: "OK" })
    })

    it("records a source that reports expired credentials as expired, with its message", async () => {
        // eslint-disable-next-line require-yield -- fails before the first Task
        const fake = fakeApp([ source("source-1", async function* () {
            throw new SourceAuthExpiredError("The session ran out. Paste new cookies.")
        }) ])
        current.app = fake.app

        const result = await sync()

        expect(result).toMatchObject({ sourcesFailed: 1, saved: 0 })
        expect(fake.recorded.get("source-1")).toEqual({ status: "EXPIRED", lastError: "The session ran out. Paste new cookies." })
    })
})
