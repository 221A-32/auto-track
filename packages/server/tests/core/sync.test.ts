import pino from 'pino'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AutoTrack } from '../../src/core'
import { builtinSyncPlugin, getSyncSchedule, setSyncSchedule, startSync } from '../../src/core/builtin/sync'
import type { ActiveSource, ActiveTarget } from '../../src/core/providers'
import { SourceAuthExpiredError, type SourceProvider } from '../../src/core/source-provider'
import type { StudentTask } from '../../src/core/task'
import { Events } from '../../src/plugins/events'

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
    return { instance: { id, pluginId: "canvas", label: `Label of ${id}` } as ActiveSource["instance"], provider: { pullStreaming: pull } }
}

function target(id: string, push: ActiveTarget["provider"]["push"]): ActiveTarget {
    return { instance: { id, pluginId: "caldav", label: `Label of ${id}` } as ActiveTarget["instance"], provider: { push } }
}

/** An application with the given sources, no targets, and a record of what the sync wrote */
function fakeApp(sources: ActiveSource[], targets: ActiveTarget[] = [], stored: { id: string; title: string }[] = []) {
    /** What the database holds of the course of every stored Task */
    const sourceCourse = { id: "source-course-1", name: "Algorithms and Data Structures", term: "2026W1", course: { id: "course-1", shortName: "Algorithms", name: null } }

    const saved: StudentTask[] = []
    const recorded = new Map<string, Record<string, unknown>>()
    /** The one job the sync registers: when it triggers first and how often, or null if there is none */
    const job = { current: null as { periodMs: number; firstAt: number } | null }
    const settings = { current: {} as Record<string, unknown> }

    const app = {
        getFastify: () => ({ log: pino({ level: "silent" }) }),
        getPluginManager: () => ({ getPlugin: () => null }),
        getActiveSources: () => sources,
        getActiveTargets: () => targets,
        addTask: async (_plugin: unknown, it: StudentTask) => {
            saved.push(it)
            return `task-${saved.length}`
        },
        getScheduler: () => ({
            schedule: async (_plugin: unknown, _label: string, periodMs: number, firstAt: number) => {
                job.current = { periodMs, firstAt }
            },
            remove: async () => {
                job.current = null
            },
            nextTrigger: () => job.current ? new Date(job.current.firstAt) : null
        }),
        getPrisma: () => ({
            pluginInstance: {
                upsert: async ({ update }: { update: { config?: Record<string, unknown> } }) => {
                    settings.current = update.config ?? settings.current
                    return { config: settings.current }
                }
            },
            task: { findMany: async () => stored.map(it => ({ ...it, sourceCourse })) },
            sourceProviderInstance: {
                updateMany: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
                    recorded.set(where.id, data)
                }
            }
        })
    }

    return { app: app as unknown as AutoTrack, saved, recorded, job, settings }
}

/** Runs a full sync to its end and returns its result */
async function sync() {
    const started = startSync("manual")!
    await started.done

    expect(started.run.status).toBe("finished")
    return started.run.result!
}

describe("builtin sync", () => {
    beforeAll(async () => {
        // The sync learns the name of its plugin and registers its event handlers when loaded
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

    it("reports what it did per source and per target", async () => {
        const fake = fakeApp(
            [
                source("source-1", async function* () {
                    yield task("a")
                }),
                source("source-2", async function* () {
                    yield task("b")
                    throw new Error("broke off")
                })
            ],
            [
                target("target-1", async () => undefined),
                target("target-2", async (it) => {
                    if (it.title === "bad") {
                        throw new Error("rejected")
                    }
                })
            ],
            [ { id: "task-1", title: "good" }, { id: "task-2", title: "bad" } ]
        )
        current.app = fake.app

        const result = await sync()

        expect(result.sourceResults).toEqual([
            { sourceId: "source-1", label: "Label of source-1", saved: 1, canceled: 0, failed: 0, ok: true },
            { sourceId: "source-2", label: "Label of source-2", saved: 1, canceled: 0, failed: 0, ok: false }
        ])
        expect(result.targetResults).toEqual([
            { targetId: "target-1", label: "Label of target-1", pushed: 2, excluded: 0, failed: 0 },
            { targetId: "target-2", label: "Label of target-2", pushed: 1, excluded: 0, failed: 1 }
        ])
        expect(result).toMatchObject({ pushed: 3, pushFailed: 1, sourcesFailed: 1 })
    })

    it("hands a target each task with the course it belongs to", async () => {
        const pushed: unknown[] = []
        const fake = fakeApp([], [ target("target-1", async it => void pushed.push(it)) ], [ { id: "task-1", title: "Lab 3" } ])
        current.app = fake.app

        await sync()

        // The short name is the user's, the full name and the term are the source's
        expect(pushed).toEqual([ {
            id: "task-1",
            title: "Lab 3",
            course: { id: "course-1", shortName: "Algorithms", name: "Algorithms and Data Structures", term: "2026W1" }
        } ])
    })

    it("runs every hour unless told otherwise", () => {
        const fake = fakeApp([])
        current.app = fake.app

        expect(getSyncSchedule()).toEqual({ enabled: true, periodMs: 3_600_000, nextRunAt: null })
    })

    it("applies a changed schedule at once, with the next run one interval away", async () => {
        const fake = fakeApp([])
        current.app = fake.app
        const before = Date.now()

        const schedule = await setSyncSchedule({ enabled: true, periodMs: 900_000 })

        expect(fake.settings.current).toEqual({ enabled: true, period: 900_000 })
        expect(fake.job.current?.periodMs).toBe(900_000)
        expect(fake.job.current?.firstAt).toBeGreaterThanOrEqual(before + 900_000)
        expect(schedule).toEqual({ enabled: true, periodMs: 900_000, nextRunAt: new Date(fake.job.current!.firstAt) })
    })

    it("stops scheduling runs when turned off, and remembers the interval", async () => {
        const fake = fakeApp([])
        current.app = fake.app
        await setSyncSchedule({ enabled: true, periodMs: 900_000 })

        expect(await setSyncSchedule({ enabled: false, periodMs: 900_000 })).toEqual({ enabled: false, periodMs: 900_000, nextRunAt: null })
        expect(fake.job.current).toBeNull()
    })

    it("refuses an interval the scheduler cannot hold and keeps the schedule", async () => {
        const fake = fakeApp([])
        current.app = fake.app
        await setSyncSchedule({ enabled: true, periodMs: 900_000 })

        await expect(setSyncSchedule({ enabled: true, periodMs: 999 })).rejects.toBeInstanceOf(RangeError)
        await expect(setSyncSchedule({ enabled: true, periodMs: 2 ** 31 })).rejects.toBeInstanceOf(RangeError)
        expect(fake.job.current?.periodMs).toBe(900_000)
    })

    it("keeps reporting the schedule in effect when settings saved elsewhere are not valid", async () => {
        const fake = fakeApp([])
        current.app = fake.app
        await setSyncSchedule({ enabled: false, periodMs: 900_000 })

        // What `PUT /plugins/{name}/config` does, which does not know the settings of a plugin
        await Events.evPluginConfigUpdate.invoke(new Events.EventPluginConfigUpdate(builtinSyncPlugin, { period: "soon" }))

        expect(getSyncSchedule()).toEqual({ enabled: false, periodMs: 900_000, nextRunAt: null })
    })
})
