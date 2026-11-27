import { describe, expect, it } from 'vitest'
import { CanvasAuthError, CanvasClient, CanvasError } from '../server/client'
import { CookieJar } from '../server/cookies'
import { CANARY, fakeCanvas, ORIGIN, plannerItem } from './fake-canvas'

const START = new Date("2026-11-20T00:00:00Z")
const END = new Date("2027-02-25T00:00:00Z")

function withCookies(canvas: ReturnType<typeof fakeCanvas>) {
    const jar = CookieJar.parse(`canvas_session=${canvas.state.session}`, "canvas.example.edu")
    return { jar, client: new CanvasClient(ORIGIN, { cookies: jar }, canvas.fetch) }
}

describe("CanvasClient", () => {
    it("tells who the cookies belong to, without following a redirect", async () => {
        const canvas = fakeCanvas({ user: { id: 11, name: "Jane Doe" } })
        const { client } = withCookies(canvas)

        expect(await client.getSelf()).toEqual({ id: "11", name: "Jane Doe" })
        expect(canvas.state.seen[0]).toMatchObject({ path: "/api/v1/users/self", redirect: "manual", authorization: null })
    })

    it("signs requests with a token instead of cookies", async () => {
        const canvas = fakeCanvas()
        const client = new CanvasClient(ORIGIN, { token: canvas.state.token }, canvas.fetch)

        expect(await client.getSelf()).toEqual({ id: "11", name: "Jane Doe" })
        expect(canvas.state.seen[0]).toMatchObject({ cookie: null, authorization: `Bearer ${canvas.state.token}` })
    })

    it("sends the cookie Canvas issued last, so the session stays alive", async () => {
        const canvas = fakeCanvas()
        const { jar, client } = withCookies(canvas)

        // The fake, like Canvas, stops accepting a cookie once it issued the next one
        await client.getSelf()
        await client.getSelf()
        await client.listPlannerItems(START, END)

        expect(jar.changed).toBe(true)
        expect(jar.toString()).toBe(`canvas_session=${canvas.state.session}`)
    })

    it("reads every page of the planner", async () => {
        const canvas = fakeCanvas({ items: [ 1, 2, 3, 4, 5 ].map(it => plannerItem(it)), pageSize: 2 })
        const { client } = withCookies(canvas)

        const { items, unreadable } = await client.listPlannerItems(START, END)

        expect(items.map(it => it.plannable_id)).toEqual([ "1", "2", "3", "4", "5" ])
        expect(unreadable).toBe(0)
        expect(canvas.state.seen).toHaveLength(3)
        expect(Object.fromEntries(canvas.state.seen[0]!.query)).toEqual({
            start_date: "2026-11-20T00:00:00.000Z",
            end_date: "2027-02-25T00:00:00.000Z",
            per_page: "100"
        })
    })

    it("lists every course with its term, the shortest name Canvas has for it, and whether it is over", async () => {
        const canvas = fakeCanvas()
        const { client } = withCookies(canvas)

        expect(await client.listCourses()).toEqual(new Map([
            // The course code of the institution, as it is
            [ "101", { name: "Algorithms and Data Structures", shortName: "ALGO 101 A 2026", term: "2026W1", concluded: false } ],
            // The user gave this one a nickname in Canvas, which then stands in for the name
            [ "202", { name: "Calculus II", shortName: "Calc", term: "Default Term", concluded: false } ],
            [ "404", { name: "Introduction to Logic", shortName: "LOGIC 1", term: "2025W2", concluded: true } ],
            // Nothing is known of a course the user may no longer open
            [ "303", { name: null, shortName: null, term: null, concluded: false } ]
        ]))
        expect(canvas.state.seen[0]!.query.getAll("include[]")).toEqual([ "term", "concluded" ])
    })

    it("leaves out an item it cannot read and says so", async () => {
        const canvas = fakeCanvas({ items: [ plannerItem(1), { plannable_type: "assignment" }, plannerItem(3) ], pageSize: 10 })
        const { client } = withCookies(canvas)

        const { items, unreadable } = await client.listPlannerItems(START, END)

        expect(items.map(it => it.plannable_id)).toEqual([ "1", "3" ])
        expect(unreadable).toBe(1)
    })

    it("fails as a whole when a later page fails", async () => {
        const canvas = fakeCanvas({ items: [ 1, 2, 3, 4, 5 ].map(it => plannerItem(it)), pageSize: 2 })
        canvas.state.failPlanner = { status: 502, fromPage: 3 }
        const { client } = withCookies(canvas)

        await expect(client.listPlannerItems(START, END)).rejects.toThrow("canvas.example.edu answered 502 for /api/v1/planner/items.")
    })

    it("reports rejected credentials as such and keeps the cookies it had", async () => {
        const canvas = fakeCanvas()
        const jar = CookieJar.parse("canvas_session=expired", "canvas.example.edu")
        const client = new CanvasClient(ORIGIN, { cookies: jar }, canvas.fetch)

        await expect(client.getSelf()).rejects.toBeInstanceOf(CanvasAuthError)
        // The anonymous cookies of the rejection must not replace the session
        expect(jar.toString()).toBe("canvas_session=expired")
        expect(jar.changed).toBe(false)
    })

    it("treats a redirect, as to the login page, as rejected credentials", async () => {
        const client = new CanvasClient(ORIGIN, { token: "t" }, (async () => {
            return new Response(null, { status: 302, headers: { location: `${ORIGIN}/login` } })
        }) as typeof fetch)

        await expect(client.getSelf()).rejects.toBeInstanceOf(CanvasAuthError)
    })

    it("never sends credentials to a next page on another site", async () => {
        const canvas = fakeCanvas()
        canvas.state.nextOrigin = "https://evil.example"
        const { client } = withCookies(canvas)

        await expect(client.listPlannerItems(START, END)).rejects.toThrow("Canvas pointed to a page on another site.")
        expect(canvas.state.seen).toHaveLength(1)
    })

    it("keeps credentials out of the error when Canvas cannot be reached", async () => {
        const client = new CanvasClient(ORIGIN, { token: CANARY }, (async (_url, init) => {
            throw new TypeError(`fetch failed with headers ${JSON.stringify(init?.headers)}`)
        }) as typeof fetch)

        const error = await client.getSelf().catch((e: unknown) => e)

        expect(error).toBeInstanceOf(CanvasError)
        expect(error).not.toBeInstanceOf(CanvasAuthError)
        expect((error as Error).message).toBe("Could not reach canvas.example.edu.")
        expect(String((error as Error).cause)).not.toContain(CANARY)
    })
})
