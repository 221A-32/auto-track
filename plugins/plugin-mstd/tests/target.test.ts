import type { TargetProviderInstance } from '@auto-track/server'
import { describe, expect, it, vi } from 'vitest'
import { HOLD_CATEGORY } from '../server/mapping'
import { targetFactory, ToDoTarget, type TargetDeps } from '../server/target'
import { fakeGraph } from './fake-graph'
import { CANARY, fakeMsal } from './fake-msal'
import { config, PLUGIN, pushed } from './fixtures'

vi.mock("@auto-track/server", () => import('./fake-server'))

function instance(fields: Partial<TargetProviderInstance> = {}): TargetProviderInstance {
    return { id: "target-1", pluginId: PLUGIN, label: "Personal", enabled: true, config: config(), ...fields } as TargetProviderInstance
}

function setup(instances: TargetProviderInstance[] = []) {
    const graph = fakeGraph()
    const msal = fakeMsal()
    const saved: { id: string; config: Record<string, unknown> }[] = []
    const logged: unknown[] = []

    const deps = {
        plugin: { name: PLUGIN },
        fetch: graph.fetch,
        createMsalApp: msal.factory,
        app: {
            getLogger: () => ({ warn: (...args: unknown[]) => void logged.push(args) }),
            getProviders: () => ({
                targets: {
                    listInstances: async () => instances,
                    saveConfig: async (id: string, next: Record<string, unknown>) => void saved.push({ id, config: next })
                }
            })
        }
    } as unknown as TargetDeps

    return { graph, msal, saved, logged, deps, target: new ToDoTarget(deps, instance()) }
}

describe("ToDoTarget", () => {
    it("creates a task with the tag of the Task and returns where it is", async () => {
        const { graph, target } = setup()

        const result = await target.push(pushed(), null)

        expect(result).toEqual({ remoteId: "task-1", version: "W/\"1\"", created: true })
        expect(graph.tasks()).toHaveLength(1)
        expect(graph.task("task-1")).toMatchObject({
            title: "Lab 3: Scheduling",
            dueDateTime: { dateTime: "2026-10-20T00:00:00", timeZone: "America/Vancouver" },
            linkedResources: [ { externalId: "[at:0193-task]" } ]
        })
    })

    it("updates its copy and leaves completion and categories to the user", async () => {
        const { graph, target } = setup()
        await target.push(pushed(), null)
        Object.assign(graph.task("task-1"), { status: "completed", categories: [ "Blue category" ] })

        const result = await target.push(pushed({ title: "Lab 3 (extended)", due: new Date("2026-10-23T06:59:00Z") }), { remoteId: "task-1", version: "W/\"1\"" })

        expect(result).toEqual({ remoteId: "task-1", version: "W/\"2\"", created: false })
        expect(graph.tasks()).toHaveLength(1)
        expect(graph.task("task-1")).toMatchObject({
            title: "Lab 3 (extended)",
            dueDateTime: { dateTime: "2026-10-22T00:00:00", timeZone: "America/Vancouver" },
            status: "completed",
            categories: [ "Blue category" ]
        })
        // Only what the Task decides is written
        expect(Object.keys(graph.seen.find(it => it.method === "PATCH")!.body!).sort()).toEqual([ "body", "dueDateTime", "title" ])
    })

    it("points the link to the new address when the link of the Task changes", async () => {
        const { graph, target } = setup()
        await target.push(pushed(), null)

        await target.push(pushed({ link: "https://canvas.example.edu/courses/1/quizzes/9" }), { remoteId: "task-1", version: null })

        expect(graph.task("task-1").linkedResources[0]).toMatchObject({
            externalId: "[at:0193-task]",
            webUrl: "https://canvas.example.edu/courses/1/quizzes/9"
        })
    })

    it("creates the task again when the user deleted it", async () => {
        const { graph, target } = setup()
        await target.push(pushed(), null)
        graph.remove("task-1")

        const result = await target.push(pushed(), { remoteId: "task-1", version: null })

        expect(result).toMatchObject({ created: true })
        expect(graph.tasks().map(it => it.id)).toEqual([ (result as { remoteId: string }).remoteId ])
    })

    it("leaves a task that no longer carries the tag alone and makes a new one", async () => {
        const { graph, target } = setup()
        await target.push(pushed(), null)
        graph.task("task-1").linkedResources = []

        const result = await target.push(pushed({ title: "Changed" }), { remoteId: "task-1", version: null })

        expect(result).toMatchObject({ created: true })
        expect(graph.tasks().map(it => it.title)).toEqual([ "Lab 3: Scheduling", "Changed" ])
    })

    it("does not write a copy the user holds", async () => {
        const { graph, target } = setup()
        await target.push(pushed(), null)
        graph.task("task-1").categories = [ "Blue category", HOLD_CATEGORY.toUpperCase() ]

        expect(await target.push(pushed({ title: "Changed" }), { remoteId: "task-1", version: null })).toEqual({ held: true })
        expect(graph.task("task-1").title).toBe("Lab 3: Scheduling")
        expect(graph.seen.filter(it => it.method !== "GET")).toHaveLength(1)
    })

    it("tells that the sign-in ran out, whether MSAL or Graph says so", async () => {
        const { msal, target } = setup()
        msal.state.signedOut = true

        await expect(target.push(pushed(), null)).rejects.toMatchObject({ name: "TargetAuthExpiredError", message: expect.stringContaining("sign in again") as string })
    })

    it("tells the user when the list is gone or Graph keeps throttling", async () => {
        const { graph, target } = setup()

        graph.interrupt.push(graph.throttled("0"), graph.throttled("0"), graph.throttled("0"))
        await expect(target.push(pushed(), null)).rejects.toMatchObject({ name: "PushError", message: expect.stringContaining("limiting requests") as string })

        graph.removeList("list-1")
        await expect(target.push(pushed(), null)).rejects.toMatchObject({ name: "PushError", message: expect.stringContaining("“School” no longer exists") as string })
    })

    it("saves the token cache when MSAL renewed a token, and only then", async () => {
        const { msal, saved, target } = setup()

        await target.push(pushed(), null)
        expect(saved).toEqual([])

        msal.state.rotate = true
        await target.push(pushed({ id: "0193-other" }), null)
        expect(saved).toHaveLength(1)
        expect(saved[0]).toMatchObject({ id: "target-1", config: { list: { id: "list-1" }, tokenCache: expect.stringContaining("rt-renewed-1") as string } })
    })

    it("does not save tokens once it was replaced", async () => {
        const { msal, saved, target } = setup()
        target.close()
        msal.state.rotate = true

        await target.push(pushed(), null)
        expect(saved).toEqual([])
    })

    it("writes every Task again when the time zone or the start of the day changes", () => {
        const { deps, target } = setup()

        expect(new ToDoTarget(deps, instance()).fingerprint()).toBe(target.fingerprint())
        expect(new ToDoTarget(deps, instance({ config: config({ dayStartsAt: "06:00" }) })).fingerprint()).not.toBe(target.fingerprint())
        expect(new ToDoTarget(deps, instance({ config: config({ timeZone: "Asia/Shanghai" }) })).fingerprint()).not.toBe(target.fingerprint())
    })

    it("describes itself by account and list, without credentials", () => {
        const { target } = setup()

        expect(target.describe()).toBe("jane@outlook.com · list: School")
        expect(target.describe()).not.toContain(CANARY)
    })
})

describe("targetFactory", () => {
    it("accepts a config whose sign-in still yields a token", async () => {
        const { deps } = setup()
        await expect(targetFactory(deps).validate!(instance())).resolves.toBeUndefined()
    })

    it("rejects settings that were not made by signing in", async () => {
        const { deps } = setup()

        await expect(targetFactory(deps).validate!(instance({ config: { listId: "list-1" } }))).rejects.toMatchObject({
            name: "ProviderRejection",
            message: expect.stringContaining("by signing in") as string
        })
        expect(() => targetFactory(deps).create(instance({ config: { dayStartsAt: "25:00" } }))).toThrow("by signing in")
    })

    it("rejects a list that is already a target, but not the instance itself", async () => {
        const { deps } = setup([ instance(), instance({ id: "target-2", config: config({ list: { id: "list-2", name: "Home" } }) }) ])
        const factory = targetFactory(deps)

        await expect(factory.validate!(instance({ id: "target-3" }))).rejects.toMatchObject({ name: "ProviderRejection", message: "This list is already a target." })
        await expect(factory.validate!(instance())).resolves.toBeUndefined()
        await expect(factory.validate!(instance({ id: "target-3", config: config({ list: { id: "list-3", name: "Work" } }) }))).resolves.toBeUndefined()
    })

    it("rejects a sign-in that ran out", async () => {
        const { msal, deps } = setup()
        msal.state.signedOut = true

        await expect(targetFactory(deps).validate!(instance())).rejects.toMatchObject({ name: "ProviderRejection", message: "The sign-in ran out. Sign in again." })
    })
})
