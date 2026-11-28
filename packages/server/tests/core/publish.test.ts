import pino from 'pino'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ActiveTarget } from '../../src/core/providers'
import { availabilityOf, contentHash, exclusionsOf, publishToTarget, type PullState } from '../../src/core/publish'
import { anchorOf, anchorTag, PushError, TargetAuthExpiredError, type PushedTask, type PushResult, type RemoteTask } from '../../src/core/target-provider'
import { Events } from '../../src/plugins/events'
import { fakeTaskTargets } from './fake-task-targets'

/** Stands in for every credential; must never be recorded as the reason of a failure */
const CANARY = "CANARY-SECRET-7f3a"

const log = pino({ level: "silent" })

function task(id: string, fields: Partial<PushedTask> = {}): PushedTask {
    return {
        id,
        title: `Title of ${id}`,
        brief: "",
        link: `https://source.example/${id}`,
        due: new Date("2026-12-01T08:00:00Z"),
        done: false,
        type: "ASSIGNMENT",
        sourceType: "assignment",
        sourceId: "source-1",
        sourceCourseId: "source-course-1",
        identifier: id,
        createdBy: "canvas",
        lastSyncedAt: new Date("2026-11-20T10:00:00Z"),
        createdAt: new Date("2026-11-20T10:00:00Z"),
        updatedAt: new Date("2026-11-20T10:00:00Z"),
        course: { id: "course-1", shortName: "ALGO 101", name: "Algorithms", term: "2026W1" },
        ...fields
    }
}

/** A remote task: `anchor` is null once the user removed it, `held` is set once they marked it */
interface RemoteCopy {
    title: string
    version: number
    anchor: string | null
    held?: boolean
}

/** A target that keeps what it is given under ids of its own, like a task list would */
function fakeTarget(id = "target-1") {
    const remote = new Map<string, RemoteCopy>()
    const calls: { task: string; existing: RemoteTask | null }[] = []
    const state = {
        /** Throws this instead of writing, for the Task with the given id */
        fail: new Map<string, unknown>(),
        fingerprint: "v1"
    }
    let nextId = 1

    const target = {
        instance: { id, pluginId: "caldav", label: `Label of ${id}` },
        provider: {
            fingerprint: () => state.fingerprint,
            push: async (it: PushedTask, existing: RemoteTask | null): Promise<PushResult> => {
                calls.push({ task: it.id, existing })
                if (state.fail.has(it.id)) {
                    throw state.fail.get(it.id)
                }

                const found = existing ? remote.get(existing.remoteId) : undefined
                const copy = found?.anchor === anchorOf(it) ? found : undefined
                if (!existing || !copy) {
                    const remoteId = `remote-${nextId++}`
                    remote.set(remoteId, { title: it.title, version: 1, anchor: anchorOf(it) })
                    return { remoteId, version: "1", created: true }
                }
                if (copy.held) {
                    return { held: true }
                }

                copy.title = it.title
                copy.version++
                return { remoteId: existing.remoteId, version: String(copy.version) }
            }
        }
    } as unknown as ActiveTarget

    return { target, remote, calls, state }
}

describe("publishToTarget", () => {
    let db: ReturnType<typeof fakeTaskTargets>
    let list: ReturnType<typeof fakeTarget>

    const publish = (tasks: PushedTask[]) => publishToTarget(db.prisma, log, list.target, tasks)

    beforeEach(() => {
        db = fakeTaskTargets()
        list = fakeTarget()
    })

    it("creates a task once and remembers which remote task it is", async () => {
        expect(await publish([ task("a"), task("b") ])).toEqual({ created: 2, updated: 0, unchanged: 0, excluded: 0, held: 0, failed: 0 })

        expect(db.record("a", "target-1")).toMatchObject({ state: "SYNCED", remoteId: "remote-1", version: "1", lastError: null })
        expect(db.record("a", "target-1")?.lastPushedAt).toBeInstanceOf(Date)
        expect(db.statuses.get("target-1")).toEqual({ status: "OK", lastError: null })
    })

    it("writes nothing on the next run while nothing changed, also after a restart", async () => {
        await publish([ task("a"), task("b") ])
        // A restart loses the provider and everything in memory; the records are in the database
        const restarted = fakeTarget()
        list = { ...restarted, remote: list.remote }

        expect(await publish([ task("a"), task("b") ])).toMatchObject({ created: 0, updated: 0, unchanged: 2 })
        expect(restarted.calls).toEqual([])
        expect(list.remote.size).toBe(2)
    })

    it("updates the copy it made when the task changes, handing the target what it returned", async () => {
        await publish([ task("a") ])
        list.calls.length = 0

        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 0, updated: 1, unchanged: 0 })

        expect(list.calls).toEqual([ { task: "a", existing: { remoteId: "remote-1", version: "1" } } ])
        expect(list.remote.get("remote-1")).toEqual({ title: "Renamed", version: 2, anchor: "at:a" })
        expect(db.record("a", "target-1")).toMatchObject({ version: "2" })
    })

    it("counts a change of the course name or short name as a change of the task", async () => {
        await publish([ task("a") ])

        const renamed = task("a", { course: { id: "course-1", shortName: "Algorithms", name: "Algorithms", term: "2026W1" } })
        expect(await publish([ renamed ])).toMatchObject({ updated: 1 })
        expect(await publish([ renamed ])).toMatchObject({ updated: 0, unchanged: 1 })
    })

    it("does not count what a target is not given to write as a change", async () => {
        await publish([ task("a") ])

        const fetchedAgain = task("a", { lastSyncedAt: new Date("2026-11-27T10:00:00Z"), updatedAt: new Date("2026-11-27T10:00:00Z") })
        expect(await publish([ fetchedAgain ])).toMatchObject({ updated: 0, unchanged: 1 })
    })

    it("writes every task again when the target says it now writes them differently", async () => {
        await publish([ task("a"), task("b") ])
        list.state.fingerprint = "v2"

        expect(await publish([ task("a"), task("b") ])).toMatchObject({ created: 0, updated: 2, unchanged: 0 })
    })

    it("creates again what the user deleted in the target, once the task changes", async () => {
        await publish([ task("a") ])
        list.remote.clear()

        // Nothing is written while the task stays as it is, so the deletion goes unnoticed
        expect(await publish([ task("a") ])).toMatchObject({ created: 0, unchanged: 1 })
        expect(list.remote.size).toBe(0)

        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 1, updated: 0 })
        expect(list.remote.get("remote-2")).toMatchObject({ title: "Renamed", anchor: "at:a" })
        expect(db.record("a", "target-1")).toMatchObject({ state: "SYNCED", remoteId: "remote-2", version: "1" })
    })

    it("makes a new copy when the anchor is gone from the old one, which it leaves alone", async () => {
        await publish([ task("a") ])
        list.remote.get("remote-1")!.anchor = null

        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 1, updated: 0 })

        expect(list.remote.get("remote-1")).toMatchObject({ title: "Title of a", version: 1 })
        expect(list.remote.get("remote-2")).toMatchObject({ title: "Renamed", anchor: "at:a" })
        expect(db.record("a", "target-1")).toMatchObject({ remoteId: "remote-2" })
    })

    it("does not take the copy of another task for its own", async () => {
        await publish([ task("a") ])
        list.remote.get("remote-1")!.anchor = anchorOf({ id: "b" })

        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 1 })
        expect(list.remote.get("remote-1")).toMatchObject({ title: "Title of a" })
    })

    it("leaves a copy the user holds as it is, and updates it once they let go", async () => {
        await publish([ task("a") ])
        list.remote.get("remote-1")!.held = true

        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 0, updated: 0, held: 1, failed: 0 })
        expect(list.remote.get("remote-1")).toMatchObject({ title: "Title of a", version: 1 })
        expect(db.record("a", "target-1")).toMatchObject({ state: "HELD", remoteId: "remote-1", lastError: null })
        expect(db.statuses.get("target-1")).toEqual({ status: "OK", lastError: null })

        // Asked again on every run, also while the task stays as it is
        list.calls.length = 0
        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ held: 1, unchanged: 0 })
        expect(list.calls).toHaveLength(1)

        list.remote.get("remote-1")!.held = false
        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ updated: 1, held: 0 })
        expect(list.remote.get("remote-1")).toMatchObject({ title: "Renamed", version: 2 })
        expect(db.record("a", "target-1")).toMatchObject({ state: "SYNCED" })
    })

    it("counts a target that holds a task it was never given as a failure", async () => {
        const provider = list.target.provider as { push: unknown }
        provider.push = async () => ({ held: true })

        expect(await publish([ task("a") ])).toMatchObject({ held: 0, failed: 1 })
        expect(db.record("a", "target-1")).toMatchObject({ state: "FAILED", remoteId: null })
    })

    it("puts the anchor of a task in brackets for text", () => {
        expect(anchorTag({ id: "0193-abc" })).toBe("[at:0193-abc]")
    })

    it("records a failure with the reason the target gives, and publishes the rest", async () => {
        list.state.fail.set("a", new PushError("The list is full."))
        list.state.fail.set("b", new Error(`request with password ${CANARY} failed`))

        expect(await publish([ task("a"), task("b"), task("c") ])).toMatchObject({ created: 1, failed: 2 })

        expect(db.record("a", "target-1")).toMatchObject({ state: "FAILED", lastError: "The list is full.", remoteId: null })
        // What an arbitrary error says may quote the config, so it is not passed on
        expect(db.record("b", "target-1")?.lastError).not.toContain(CANARY)
        expect(db.record("c", "target-1")).toMatchObject({ state: "SYNCED" })
        expect(db.statuses.get("target-1")).toEqual({ status: "ERROR", lastError: "The last run could not publish 2 items." })
    })

    it("tries a failed task again on the next run, without making a second copy", async () => {
        await publish([ task("a") ])
        list.state.fail.set("a", new Error("timeout"))
        await publish([ task("a", { title: "Renamed" }) ])
        expect(db.record("a", "target-1")).toMatchObject({ state: "FAILED", remoteId: "remote-1" })

        list.state.fail.clear()
        // Nothing changed since the failure, and yet it is not skipped
        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 0, updated: 1, failed: 0 })

        expect(list.remote.size).toBe(1)
        expect(db.record("a", "target-1")).toMatchObject({ state: "SYNCED", lastError: null })
        expect(db.statuses.get("target-1")).toEqual({ status: "OK", lastError: null })
    })

    it("stops at a target that needs a sign-in and says so", async () => {
        list.state.fail.set("b", new TargetAuthExpiredError("Sign in to the task list again."))

        expect(await publish([ task("a"), task("b"), task("c") ])).toMatchObject({ created: 1, failed: 2 })

        // The one after it was not even attempted
        expect(list.calls.map(it => it.task)).toEqual([ "a", "b" ])
        expect(db.record("c", "target-1")).toBeUndefined()
        expect(db.statuses.get("target-1")).toEqual({ status: "SIGN_IN_REQUIRED", lastError: "Sign in to the task list again." })
    })

    it("keeps a task a plugin holds back from this target, and its record, as they are", async () => {
        await publish([ task("a"), task("b") ])
        const rule = Events.evTaskPush.register((ev) => {
            if (ev.task.id === "a") {
                ev.cancel()
            }
        })

        try {
            expect(await publish([ task("a", { title: "Renamed" }), task("b") ])).toMatchObject({ excluded: 1, unchanged: 1, updated: 0 })
        } finally {
            Events.evTaskPush.removeHandler(rule)
        }

        expect(list.remote.get("remote-1")?.title).toBe("Title of a")
        expect(db.record("a", "target-1")).toMatchObject({ state: "SYNCED" })
        // Once it is let through again, it is updated, not created
        expect(await publish([ task("a", { title: "Renamed" }) ])).toMatchObject({ created: 0, updated: 1 })
    })

    it("publishes what a plugin made of the task, and sees a change of that too", async () => {
        const prefix = { text: "[x] " }
        const rule = Events.evTaskPush.register((ev) => {
            ev.task.title = prefix.text + ev.task.title
        })

        try {
            await publish([ task("a") ])
            expect(list.remote.get("remote-1")?.title).toBe("[x] Title of a")

            prefix.text = "[y] "
            expect(await publish([ task("a") ])).toMatchObject({ updated: 1 })
        } finally {
            Events.evTaskPush.removeHandler(rule)
        }
    })

    it("keeps the records of two targets apart", async () => {
        const other = fakeTarget("target-2")
        await publish([ task("a") ])

        expect(await publishToTarget(db.prisma, log, other.target, [ task("a") ])).toMatchObject({ created: 1 })
        expect(db.size()).toBe(2)
    })
})

describe("exclusionsOf", () => {
    it("collects what every plugin says, and lets none change the task", async () => {
        const a = Events.evTaskFilter.register((ev) => {
            ev.exclude("Skip labs")
            ev.task.title = "changed"
        })
        const b = Events.evTaskFilter.register(ev => ev.exclude("Skip this course"))
        const original = task("a")

        try {
            expect(await exclusionsOf(original)).toEqual([ "Skip labs", "Skip this course" ])
        } finally {
            Events.evTaskFilter.removeHandler(a)
            Events.evTaskFilter.removeHandler(b)
        }

        expect(original.title).toBe("Title of a")
        expect(await exclusionsOf(original)).toEqual([])
    })
})

describe("contentHash", () => {
    it("is the same for the same content and differs with the due time", () => {
        expect(contentHash(task("a"), "")).toBe(contentHash(task("a"), ""))
        expect(contentHash(task("a"), "")).not.toBe(contentHash(task("a", { due: null }), ""))
    })
})

describe("availabilityOf", () => {
    const seen = { lastSyncedAt: new Date("2026-11-20T10:00:05Z"), due: new Date("2026-12-01T08:00:00Z") }
    const pulled = (fields: Partial<PullState> = {}): PullState => ({
        status: "OK",
        lastSuccessStartedAt: new Date("2026-11-20T10:00:00Z"),
        lastWindowFrom: null,
        lastWindowTo: null,
        ...fields
    })
    const later = new Date("2026-11-21T10:00:00Z")

    it("is present when the last complete pull yielded it", () => {
        expect(availabilityOf(seen, pulled())).toBe("PRESENT")
    })

    it("is missing when a later complete pull did not yield it", () => {
        expect(availabilityOf(seen, pulled({ lastSuccessStartedAt: later }))).toBe("MISSING")
    })

    it("cannot be told when the task is due outside what the source reads, or has no due time", () => {
        const window = { lastSuccessStartedAt: later, lastWindowFrom: new Date("2026-11-14T10:00:00Z"), lastWindowTo: new Date("2027-02-19T10:00:00Z") }

        expect(availabilityOf(seen, pulled(window))).toBe("MISSING")
        expect(availabilityOf({ ...seen, due: new Date("2026-11-01T08:00:00Z") }, pulled(window))).toBe("UNCONFIRMED")
        expect(availabilityOf({ ...seen, due: null }, pulled(window))).toBe("UNCONFIRMED")
    })

    it("cannot be told when the source is removed, was never read completely, or failed last time", () => {
        expect(availabilityOf(seen, null)).toBe("UNCONFIRMED")
        expect(availabilityOf(seen, pulled({ lastSuccessStartedAt: null }))).toBe("UNCONFIRMED")
        expect(availabilityOf(seen, pulled({ status: "STALE" }))).toBe("UNCONFIRMED")
        expect(availabilityOf(seen, pulled({ status: "EXPIRED", lastSuccessStartedAt: later }))).toBe("UNCONFIRMED")
    })
})
