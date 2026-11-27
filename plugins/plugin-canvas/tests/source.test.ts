import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourceProviderInstance, StudentTask } from '@auto-track/server'
import { CanvasSource, sourceFactory, type SourceDeps } from '../server/source'
import { CANARY, fakeCanvas, ORIGIN, plannerItem } from './fake-canvas'

// The real module is the running server. Only this class is needed from it at runtime.
vi.mock("@auto-track/server", () => ({
    SourceAuthExpiredError: class SourceAuthExpiredError extends Error {
        override name = "SourceAuthExpiredError"
    },
    ProviderRejection: class ProviderRejection extends Error {
        override name = "ProviderRejection"
    }
}))

const PLUGIN = "@auto-track/plugin-canvas"
const NOW = Date.parse("2026-11-27T12:00:00Z")

type Canvas = ReturnType<typeof fakeCanvas>

function instance(config: Record<string, unknown>, fields: Partial<SourceProviderInstance> = {}): SourceProviderInstance {
    return { id: "source-1", pluginId: PLUGIN, label: "School", enabled: true, config, ...fields } as SourceProviderInstance
}

/** The application around a source: saved instances, Courses, and everything that was logged */
function fakeDeps(canvas: Canvas, instances: SourceProviderInstance[] = [], active: { instance: { id: string }; provider: unknown }[] = [], known: string[] = []) {
    const saved: Record<string, unknown>[] = []
    const courses: Record<string, unknown>[] = []
    const logged: unknown[] = []
    const log = {
        child: () => log,
        warn: (...args: unknown[]) => void logged.push(args),
        error: (...args: unknown[]) => void logged.push(args)
    }

    const deps = {
        plugin: { name: PLUGIN },
        fetch: canvas.fetch,
        now: () => NOW,
        app: {
            getFastify: () => ({ log }),
            getActiveSources: () => active,
            resolveCourseId: async (_source: string, identifier: string) => known.includes(identifier) ? `id-of-${identifier}` : null,
            addCourse: async (course: Record<string, unknown>) => {
                courses.push(course)
                return `id-of-${String(course["identifier"])}`
            },
            getProviders: () => ({
                sources: {
                    listInstances: async () => instances,
                    saveConfig: async (_id: string, config: Record<string, unknown>) => void saved.push(config)
                }
            })
        }
    } as unknown as SourceDeps

    return { deps, saved, courses, logged }
}

async function pull(source: CanvasSource): Promise<StudentTask[]> {
    const tasks: StudentTask[] = []
    for await (const task of source.pullStreaming()) {
        tasks.push(task)
    }

    return tasks
}

describe("CanvasSource", () => {
    let canvas: Canvas

    beforeEach(() => {
        canvas = fakeCanvas({ items: [ plannerItem(1), plannerItem(2), plannerItem(3, { course_id: "202", context_name: "Calculus", plannable_type: "quiz" }) ] })
    })

    it("pulls the planner of the window as Tasks, with one Course per Canvas course", async () => {
        const { deps, courses } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: `${ORIGIN}/login/canvas`, cookies: `canvas_session=${canvas.state.session}` }))

        const tasks = await pull(source)

        expect(tasks.map(it => [ it.identifier, it.type, it.course, it.link ])).toEqual([
            [ "assignment:1", "ASSIGNMENT", "id-of-course:101", `${ORIGIN}/courses/101/assignments/1` ],
            [ "assignment:2", "ASSIGNMENT", "id-of-course:101", `${ORIGIN}/courses/101/assignments/2` ],
            [ "quiz:3", "QUIZ", "id-of-course:202", `${ORIGIN}/courses/101/assignments/3` ]
        ])
        expect(courses).toEqual([
            // Full name, term and a suggested short name come from the course list, not from the planner
            { name: "Algorithms and Data Structures", shortName: "ALGO 101 A 2026", term: "2026W1", active: true, source: "source-1", identifier: "course:101" },
            { name: "Calculus II", shortName: "Calc", term: "Default Term", active: true, source: "source-1", identifier: "course:202" }
        ])

        const planner = canvas.state.seen.find(it => it.path === "/api/v1/planner/items")!
        expect(planner.query.get("start_date")).toBe("2026-11-20T12:00:00.000Z")
        expect(planner.query.get("end_date")).toBe("2027-02-25T12:00:00.000Z")
        // The same span is what it tells the core it reads
        expect(source.pullWindow()).toEqual({ from: new Date("2026-11-20T12:00:00.000Z"), to: new Date("2027-02-25T12:00:00.000Z") })
    })

    it("saves the renewed session and the account, so the next pull and a restart still work", async () => {
        const { deps, saved } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, cookies: `Cookie: canvas_session=${canvas.state.session}; other=1` }))

        expect(source.describe()).toBe(ORIGIN)
        await pull(source)

        expect(saved.at(-1)).toEqual({
            instanceUrl: ORIGIN,
            cookies: `canvas_session=${canvas.state.session}; other=1`,
            account: { id: "11", name: "Jane Doe" }
        })
        // What the user sees of the connection: where and who, never the cookies
        expect(source.describe()).toBe(`${ORIGIN} · Jane Doe (#11)`)

        // The same provider keeps working, and so does one built from what was saved
        expect(await pull(source)).toHaveLength(3)
        expect(await pull(new CanvasSource(deps, instance(saved.at(-1)!)))).toHaveLength(3)
    })

    it("pulls with a token and has no session to save after the first pull", async () => {
        const { deps, saved } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, token: canvas.state.token }))

        expect(await pull(source)).toHaveLength(3)
        expect(saved).toEqual([ { instanceUrl: ORIGIN, token: canvas.state.token, account: { id: "11", name: "Jane Doe" } } ])

        await pull(source)
        expect(saved).toHaveLength(1)
    })

    it("reports a session that ran out as expired", async () => {
        const { deps, saved } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, cookies: "canvas_session=expired" }))

        await expect(pull(source)).rejects.toMatchObject({
            name: "SourceAuthExpiredError",
            message: "The Canvas session ran out. Edit this source to paste new cookies."
        })
        expect(saved).toEqual([])
    })

    it("reports credentials of another account as expired instead of mixing two accounts", async () => {
        const { deps } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, token: canvas.state.token, account: { id: "99", name: "Someone Else" } }))

        await expect(pull(source)).rejects.toMatchObject({ name: "SourceAuthExpiredError", message: expect.stringContaining("another Canvas account") })
    })

    it("yields nothing but still saves the renewed session when the planner fails halfway", async () => {
        canvas.state.failPlanner = { status: 500, fromPage: 2 }
        const { deps, saved } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, cookies: `canvas_session=${canvas.state.session}` }))

        const tasks: StudentTask[] = []
        await expect((async () => {
            for await (const task of source.pullStreaming()) {
                tasks.push(task)
            }
        })()).rejects.toThrow("answered 500")

        expect(tasks).toEqual([])
        expect(saved.at(-1)).toMatchObject({ cookies: `canvas_session=${canvas.state.session}` })
    })

    it("gives no term to a group, to items outside any course, or to a course Canvas names no term for", async () => {
        canvas = fakeCanvas({
            items: [
                plannerItem(1, { course_id: "999", context_name: "Unlisted" }),
                plannerItem(2, { context_type: "Group", course_id: null, group_id: "7", context_name: "Team 7" }),
                plannerItem(3, { context_type: "User", course_id: null, context_name: null, plannable_type: "planner_note" })
            ],
            pageSize: 10
        })
        const { deps, courses } = fakeDeps(canvas)

        await pull(new CanvasSource(deps, instance({ instanceUrl: ORIGIN, token: canvas.state.token })))

        expect(courses.map(it => [ it["identifier"], it["term"] ])).toEqual([ [ "course:999", null ], [ "group:7", null ], [ "personal", null ] ])
        // Nor a short name to suggest; the name is what the planner calls them
        expect(courses.map(it => [ it["name"], "shortName" in it ])).toEqual([ [ "Unlisted", false ], [ "Team 7", false ], [ "Personal", false ] ])
    })

    it("marks a course it knows as over once Canvas says so, though the planner no longer shows it", async () => {
        const { deps, courses } = fakeDeps(canvas, [], [], [ "course:404" ])

        await pull(new CanvasSource(deps, instance({ instanceUrl: ORIGIN, token: canvas.state.token })))

        expect(courses.find(it => it["identifier"] === "course:404")).toEqual({
            name: "Introduction to Logic", shortName: "LOGIC 1", term: "2025W2", active: false, source: "source-1", identifier: "course:404"
        })
    })

    it("does not bring in a finished course that never had an item here", async () => {
        const { deps, courses } = fakeDeps(canvas)

        await pull(new CanvasSource(deps, instance({ instanceUrl: ORIGIN, token: canvas.state.token })))

        expect(courses.map(it => it["identifier"])).toEqual([ "course:101", "course:202" ])
    })

    it("yields nothing when the terms cannot be read, rather than Courses that lost theirs", async () => {
        canvas.state.failCourses = 503
        const { deps, courses } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, token: canvas.state.token }))

        await expect(pull(source)).rejects.toThrow("answered 503 for /api/v1/courses")
        expect(courses).toEqual([])
    })

    it("writes nothing back once it was replaced, so new settings are not undone", async () => {
        const { deps, saved } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, cookies: `canvas_session=${canvas.state.session}` }))

        source.close()
        await pull(source)

        expect(saved).toEqual([])
    })

    it("never logs or throws a credential", async () => {
        canvas.state.failPlanner = { status: 500, fromPage: 1 }
        const { deps, logged } = fakeDeps(canvas)
        const source = new CanvasSource(deps, instance({ instanceUrl: ORIGIN, cookies: `canvas_session=${canvas.state.session}` }))

        const error = await pull(source).catch((e: unknown) => e)

        expect(`${String(error)} ${JSON.stringify(logged)}`).not.toContain(CANARY)
    })
})

describe("sourceFactory", () => {
    const valid = (canvas: Canvas) => ({ instanceUrl: ORIGIN, cookies: `canvas_session=${canvas.state.session}` })

    it("accepts credentials Canvas accepts", async () => {
        const canvas = fakeCanvas()
        const factory = sourceFactory(fakeDeps(canvas).deps)

        await expect(factory.validate!(instance(valid(canvas)))).resolves.toBeUndefined()
    })

    it("tells the user what to correct in a config, without getting as far as a request", async () => {
        const canvas = fakeCanvas()
        const factory = sourceFactory(fakeDeps(canvas).deps)
        const url = "Enter the address of your Canvas as instanceUrl, such as https://canvas.example.edu"
        const either = "Give either cookies or a token, not both"

        for (const [ config, reason ] of [
            [ { cookies: "canvas_session=x" }, url ],
            [ { instanceUrl: "canvas.example.edu", token: "t" }, url ],
            [ { instanceUrl: "ftp://canvas.example.edu", token: "t" }, url ],
            [ { instanceUrl: ORIGIN }, either ],
            [ { instanceUrl: ORIGIN, cookies: "canvas_session=x", token: "t" }, either ],
            [ { instanceUrl: ORIGIN, cookies: 5 }, "cookies and token must be text" ],
            [ { instanceUrl: ORIGIN, cookies: `other.example\tFALSE\t/\tTRUE\t0\tcanvas_session\t${CANARY}` }, "These cookies hold none for canvas.example.edu" ]
        ] as const) {
            const error = await Promise.resolve().then(() => factory.validate!(instance(config))).catch((e: unknown) => e as Error)

            expect(error, JSON.stringify(config)).toMatchObject({ name: "ProviderRejection", message: expect.stringContaining(reason) })
            expect((error as Error).message).not.toContain(CANARY)
        }
        expect(canvas.state.seen).toEqual([])
    })

    it("tells the user when Canvas rejects the credentials or cannot be reached", async () => {
        const canvas = fakeCanvas()
        const factory = sourceFactory(fakeDeps(canvas).deps)

        await expect(factory.validate!(instance({ instanceUrl: ORIGIN, cookies: "canvas_session=expired" }))).rejects.toMatchObject({
            name: "ProviderRejection",
            message: "Canvas did not accept these cookies. Copy them again while logged in."
        })
        await expect(factory.validate!(instance({ instanceUrl: ORIGIN, token: "wrong" }))).rejects.toMatchObject({
            name: "ProviderRejection",
            message: expect.stringContaining("Canvas did not accept this access token.")
        })

        const down = sourceFactory({ ...fakeDeps(canvas).deps, fetch: (async () => {
            throw new TypeError(`fetch failed for ${CANARY}`)
        }) as typeof fetch })
        await expect(down.validate!(instance({ instanceUrl: ORIGIN, token: CANARY }))).rejects.toMatchObject({
            name: "ProviderRejection",
            message: "Could not reach canvas.example.edu."
        })
    })

    it("rejects an account that is already connected, but not the same account on another instance", async () => {
        const canvas = fakeCanvas()
        const account = { id: "11", name: "Jane Doe" }
        const here = instance({ instanceUrl: ORIGIN, token: "t", account }, { id: "source-0", label: "Old one" })
        const elsewhere = instance({ instanceUrl: "https://canvas.other.edu", token: "t", account }, { id: "source-0" })
        const otherPlugin = instance({ instanceUrl: ORIGIN, token: "t", account }, { id: "source-0", pluginId: "another-plugin" })

        await expect(sourceFactory(fakeDeps(canvas, [ here ]).deps).validate!(instance(valid(canvas))))
            .rejects.toMatchObject({ name: "ProviderRejection", message: "Jane Doe on canvas.example.edu is already connected as “Old one”." })
        await expect(sourceFactory(fakeDeps(canvas, [ elsewhere, otherPlugin ]).deps).validate!(instance(valid(canvas))))
            .resolves.toBeUndefined()
    })

    it("refuses a second source for an account whose first one has not pulled yet", async () => {
        const canvas = fakeCanvas()
        // As the core does it: the first source is validated, built and saved, with no account in its config yet
        const saved = [ instance(valid(canvas), { id: "source-0", label: "First" }) ]
        const active: { instance: { id: string }; provider: unknown }[] = []
        const factory = sourceFactory(fakeDeps(canvas, saved, active).deps)

        await factory.validate!(saved[0]!)
        active.push({ instance: saved[0]!, provider: factory.create(saved[0]!) })

        await expect(factory.validate!(instance(valid(canvas), { id: "source-1" })))
            .rejects.toMatchObject({ message: "Jane Doe on canvas.example.edu is already connected as “First”." })
    })

    it("lets a source take new credentials of its own account only", async () => {
        const canvas = fakeCanvas()
        const mine = instance({ instanceUrl: ORIGIN, token: "old", account: { id: "11", name: "Jane Doe" } })
        const someoneElses = instance({ instanceUrl: ORIGIN, token: "old", account: { id: "99", name: "Someone Else" } })

        await expect(sourceFactory(fakeDeps(canvas, [ mine ]).deps).validate!(instance(valid(canvas)))).resolves.toBeUndefined()
        await expect(sourceFactory(fakeDeps(canvas, [ someoneElses ]).deps).validate!(instance(valid(canvas))))
            .rejects.toMatchObject({ name: "ProviderRejection", message: "These cookies belong to Jane Doe. Add that account as a new source instead." })
    })
})
