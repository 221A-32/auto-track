import { describe, expect, it, vi } from 'vitest'
import { GraphError, ToDoClient } from '../server/graph'
import { toToDoTask } from '../server/mapping'
import { fakeGraph } from './fake-graph'
import { CANARY } from './fake-msal'
import { pushed, VANCOUVER } from './fixtures'

vi.mock("@auto-track/server", () => import('./fake-server'))

function setup(lists?: Record<string, string>) {
    const graph = fakeGraph(lists)
    const waits: number[] = []
    const client = new ToDoClient(async () => `${CANARY}-at-home-jane`, graph.fetch, async ms => void waits.push(ms))

    return { graph, waits, client }
}

describe("ToDoClient", () => {
    it("lists the task lists over every page", async () => {
        const { graph, client } = setup({ a: "Tasks", b: "School", c: "Home" })
        graph.setPageSize(2)

        expect(await client.listTaskLists()).toEqual([
            { id: "a", displayName: "Tasks" }, { id: "b", displayName: "School" }, { id: "c", displayName: "Home" }
        ])
        expect(graph.seen).toHaveLength(2)
    })

    it("creates a task with its link and reads it back with it", async () => {
        const { graph, client } = setup()

        const created = await client.createTask("list-1", toToDoTask(pushed(), VANCOUVER))
        expect(graph.seen[0]!.body).toEqual({
            title: "Lab 3: Scheduling",
            body: { content: expect.stringContaining("CPEN 221") as string, contentType: "text" },
            dueDateTime: { dateTime: "2026-10-20T00:00:00", timeZone: "America/Vancouver" },
            linkedResources: [ expect.objectContaining({ externalId: "[at:0193-task]" }) ]
        })

        const read = await client.getTask("list-1", created.id)
        expect(read).toMatchObject({ id: created.id, etag: "W/\"1\"", categories: [] })
        expect(read!.linkedResources[0]).toMatchObject({ externalId: "[at:0193-task]", webUrl: pushed().link })
    })

    it("leaves the due date out of a new task that has none, and takes it away from one that had", async () => {
        const { graph, client } = setup()

        const created = await client.createTask("list-1", toToDoTask(pushed({ due: null }), VANCOUVER))
        expect(graph.seen[0]!.body).not.toHaveProperty("dueDateTime")

        await client.updateTask("list-1", created.id, toToDoTask(pushed({ due: null }), VANCOUVER))
        expect(graph.seen[1]!.body).toHaveProperty("dueDateTime", null)
    })

    it("tells a task that is gone by null", async () => {
        const { client } = setup()
        expect(await client.getTask("list-1", "nope")).toBeNull()
    })

    it("repeats a throttled request after the time Graph asks for", async () => {
        const { graph, waits, client } = setup()
        graph.interrupt.push(graph.throttled("2"), graph.failing(503))

        expect(await client.listTaskLists()).toHaveLength(1)
        expect(waits).toEqual([ 2000, 2000 ])
    })

    it("gives up after a few attempts, with what Graph said and no token", async () => {
        const { graph, client } = setup()
        graph.interrupt.push(graph.throttled("1"), graph.throttled("1"), graph.throttled("1"))

        const failure = await client.listTaskLists().catch((e: unknown) => e)
        expect(failure).toBeInstanceOf(GraphError)
        expect(failure).toMatchObject({ status: 429, code: "TooManyRequests" })
        expect((failure as Error).message).not.toContain(CANARY)
    })

    it("does not wait longer than it may, whatever Graph asks for", async () => {
        const { graph, waits, client } = setup()
        graph.interrupt.push(graph.throttled("3600"))

        await client.listTaskLists()
        expect(waits).toEqual([ 20_000 ])
    })
})
