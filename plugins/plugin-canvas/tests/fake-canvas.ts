/** Stands in for every credential; must never show up in an error or a log line */
export const CANARY = "CANARY-SECRET-7f3a"

export const ORIGIN = "https://canvas.example.edu"

/** One request the fake received */
export interface Seen {
    path: string
    query: URLSearchParams
    cookie: string | null
    authorization: string | null
    redirect: RequestInit["redirect"]
}

/** A planner item as Canvas returns it */
export function plannerItem(id: number, fields: Record<string, unknown> = {}) {
    return {
        context_type: "Course",
        course_id: "101",
        context_name: "Algorithms",
        plannable_id: String(id),
        plannable_type: "assignment",
        plannable_date: "2026-12-01T07:59:59Z",
        plannable: { id: String(id), title: `Lab ${id}`, due_at: "2026-12-01T07:59:59Z" },
        html_url: `/courses/101/assignments/${id}`,
        submissions: { submitted: false },
        planner_override: null,
        ...fields
    }
}

/**
 * A Canvas instance in memory, as far as this plugin talks to it. Like the real one it
 * accepts one session cookie or one token, issues a new session cookie with every answer
 * and serves the planner in pages linked by `rel="next"`.
 */
export function fakeCanvas(options: { items?: unknown[]; pageSize?: number; user?: { id: string | number; name: string } } = {}) {
    const state = {
        /** The session cookie value Canvas currently accepts */
        session: `${CANARY}-0`,
        token: `${CANARY}-token`,
        user: options.user ?? { id: "11", name: "Jane Doe" },
        items: options.items ?? [ plannerItem(1), plannerItem(2), plannerItem(3) ],
        /** What `GET /api/v1/courses` lists; the last one is a course the user may no longer open */
        courses: [
            { id: "101", name: "Algorithms and Data Structures", course_code: "ALGO 101 A 2026", concluded: false, term: { id: "7", name: "2026W1", start_at: "2026-09-01T07:00:00Z", end_at: null } },
            { id: "202", name: "Calc", original_name: "Calculus II", course_code: "MATH-2 B 2026", concluded: false, term: { id: "1", name: "Default Term", start_at: null, end_at: null } },
            { id: "404", name: "Introduction to Logic", course_code: "LOGIC 1", concluded: true, term: { id: "6", name: "2025W2" } },
            { id: "303", access_restricted_by_date: true }
        ] as unknown[],
        /** Answers the course list with this status instead */
        failCourses: null as number | null,
        /** Answers the planner with this status instead, from the given page on */
        failPlanner: null as { status: number; fromPage: number } | null,
        /** Where the `next` link of the planner points, to imitate a hostile or broken instance */
        nextOrigin: ORIGIN,
        seen: [] as Seen[]
    }
    const pageSize = options.pageSize ?? 2
    let issued = 0

    const fetchFn = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = new URL(String(input))
        const headers = new Headers(init?.headers)
        state.seen.push({
            path: url.pathname,
            query: url.searchParams,
            cookie: headers.get("cookie"),
            authorization: headers.get("authorization"),
            redirect: init?.redirect
        })

        const signedIn = headers.get("authorization") === `Bearer ${state.token}`
            || (headers.get("cookie") ?? "").split("; ").includes(`canvas_session=${state.session}`)
        if (!signedIn) {
            return Response.json({ status: "unauthenticated", errors: [ { message: "user authorization required" } ] }, {
                status: 401,
                // The real instance hands out a new, anonymous token with a rejection
                headers: { "set-cookie": "_csrf_token=anonymous; path=/; secure" }
            })
        }

        const answer = new Headers()
        if (headers.has("cookie")) {
            state.session = `${CANARY}-${++issued}`
            answer.append("set-cookie", `canvas_session=${state.session}; path=/; secure; HttpOnly; SameSite=None`)
        }

        if (url.pathname === "/api/v1/users/self") {
            return Response.json(state.user, { headers: answer })
        }

        if (url.pathname === "/api/v1/courses") {
            if (state.failCourses !== null) {
                return new Response("upstream error", { status: state.failCourses, headers: answer })
            }

            return Response.json(state.courses, { headers: answer })
        }

        if (url.pathname === "/api/v1/planner/items") {
            const page = Number(url.searchParams.get("page") ?? "1")
            if (state.failPlanner && page >= state.failPlanner.fromPage) {
                return new Response("upstream error", { status: state.failPlanner.status, headers: answer })
            }

            const start = (page - 1) * pageSize
            if (start + pageSize < state.items.length) {
                const next = new URL(url)
                next.searchParams.set("page", String(page + 1))
                answer.set("link", `<${url.href}>; rel="current",<${state.nextOrigin}${next.pathname}${next.search}>; rel="next"`)
            }

            return Response.json(state.items.slice(start, start + pageSize), { headers: answer })
        }

        return new Response("not found", { status: 404, headers: answer })
    }) as typeof fetch

    return { state, fetch: fetchFn }
}
