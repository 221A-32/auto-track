import z from 'zod'
import type { CanvasAccount } from './config'
import { CookieJar } from './cookies'

/** Canvas answers within a few seconds; a request that takes this long is given up, in milliseconds */
const TIMEOUT = 30_000

/** Largest page Canvas serves by default */
const PAGE_SIZE = 100

/** More pages than any list of this plugin holds; stops a pagination that never ends */
const MAX_PAGES = 200

/** Ids are requested as strings: as numbers they can exceed what JavaScript represents exactly */
const ACCEPT = "application/json+canvas-string-ids, application/json"

const Id = z.union([ z.string(), z.number() ]).transform(String)

const Self = z.object({
    id: Id,
    name: z.string().nullish()
})

/** The fields of a course this plugin uses; see the Courses API of Canvas */
const Course = z.object({
    id: Id,
    /** Full name of the course, or the nickname the user gave it in Canvas if they did */
    name: z.string().nullish(),
    /** Full name of the course; only present if the user gave it a nickname */
    original_name: z.string().nullish(),
    /** The short code the institution gave the course */
    course_code: z.string().nullish(),
    /** Present because the list is requested with `include[]=concluded` */
    concluded: z.boolean().nullish(),
    /** Present because the list is requested with `include[]=term` */
    term: z.object({
        name: z.string().nullish()
    }).nullish()
})

/** What Canvas tells about a course beyond what a planner item carries */
export interface CanvasCourse {
    /** Full name of the course, or null if Canvas does not tell */
    name: string | null
    /**
     * The shortest name Canvas has for the course: the nickname the user gave it in Canvas,
     * otherwise the course code of the institution, as it is. Null if there is neither.
     */
    shortName: string | null
    /** Name of the term as Canvas gives it, or null if it names none */
    term: string | null
    /** Whether the course is over */
    concluded: boolean
}

/** The fields of a planner item this plugin uses; see the Planner API of Canvas */
export const PlannerItem = z.object({
    /** `Course`, `Group` or `User` */
    context_type: z.string().nullish(),
    course_id: Id.nullish(),
    group_id: Id.nullish(),
    /** Name of the course or group */
    context_name: z.string().nullish(),
    plannable_id: Id,
    /** E.g. `assignment`, `quiz`, `announcement`, `discussion_topic`, `wiki_page`, `planner_note`, `calendar_event` */
    plannable_type: z.string(),
    /** The date the planner files the item under; what it means depends on the type, see `dueOf` */
    plannable_date: z.string().nullish(),
    plannable: z.object({
        title: z.string().nullish(),
        /** Due date of the assignment itself, before any extension for the user */
        due_at: z.string().nullish(),
        /** Date a page, discussion or note was put on the to-do list for */
        todo_date: z.string().nullish(),
        /** Text of a planner note */
        details: z.string().nullish()
    }),
    /** Path on the instance, or missing for a planner note */
    html_url: z.string().nullish(),
    /** State of the user's submission, or false if the item takes none */
    submissions: z.union([
        z.boolean(),
        z.object({
            submitted: z.boolean().nullish(),
            excused: z.boolean().nullish(),
            graded: z.boolean().nullish(),
            redo_request: z.boolean().nullish()
        })
    ]).nullish(),
    /** Set once the user ticked or unticked the item in the planner */
    planner_override: z.object({
        marked_complete: z.boolean().nullish()
    }).nullish()
})

export type PlannerItem = z.infer<typeof PlannerItem>

/**
 * Thrown when a request to Canvas fails. The message can be shown to the user and never
 * contains credentials.
 */
export class CanvasError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options)

        this.name = "CanvasError"
    }
}

/** Thrown when Canvas does not accept the credentials, e.g. because the session ran out */
export class CanvasAuthError extends CanvasError {
    constructor(message: string) {
        super(message)

        this.name = "CanvasAuthError"
    }
}

/** How a client signs its requests: the cookies of a browser session, or an access token */
export type CanvasCredentials = { cookies: CookieJar } | { token: string }

/**
 * Reads from the REST API of one Canvas instance as one user. It only sends GET requests,
 * so nothing on Canvas is changed.
 *
 * With cookies, the `Set-Cookie` headers of every response Canvas did not reject are applied to the
 * jar, which keeps the session alive as long as requests keep coming; the caller saves the jar.
 */
export class CanvasClient {
    private readonly origin: string
    private readonly credentials: CanvasCredentials
    private readonly fetch: typeof fetch

    /**
     * @param origin origin of the instance, e.g. `https://canvas.example.edu`
     * @param credentials cookies or token of the user
     * @param fetchFn stands in for `fetch` in tests
     */
    constructor(origin: string, credentials: CanvasCredentials, fetchFn: typeof fetch = fetch) {
        this.origin = origin
        this.credentials = credentials
        this.fetch = fetchFn
    }

    /**
     * @returns the user the credentials belong to
     * @throws CanvasAuthError if Canvas does not accept the credentials
     * @throws CanvasError if the request fails for another reason
     */
    async getSelf(): Promise<CanvasAccount> {
        const { body } = await this.get(`${this.origin}/api/v1/users/self`)
        const self = Self.safeParse(body)
        if (!self.success) {
            throw new CanvasError("Canvas answered with something that is not a user.")
        }

        return { id: self.data.id, name: self.data.name ?? "" }
    }

    /**
     * List the planner items of the user in a date window, following every page.
     *
     * @param start only items from this time on
     * @param end only items up to this time
     * @returns every item in the window, and how many more were left out because this
     *          plugin could not read them
     * @throws CanvasAuthError if Canvas does not accept the credentials
     * @throws CanvasError if any page fails; a partial list is never returned
     */
    async listPlannerItems(start: Date, end: Date): Promise<{ items: PlannerItem[]; unreadable: number }> {
        const first = new URL(`${this.origin}/api/v1/planner/items`)
        first.searchParams.set("start_date", start.toISOString())
        first.searchParams.set("end_date", end.toISOString())
        first.searchParams.set("per_page", String(PAGE_SIZE))

        const items: PlannerItem[] = []
        let unreadable = 0

        for (const raw of await this.list(first)) {
            const item = PlannerItem.safeParse(raw)
            if (item.success) {
                items.push(item.data)
            } else {
                unreadable++
            }
        }

        return { items, unreadable }
    }

    /**
     * List every course of the user, including concluded ones, with what the planner does not tell.
     *
     * @returns Canvas course id -> the course
     * @throws CanvasAuthError if Canvas does not accept the credentials
     * @throws CanvasError if any page fails; a partial list is never returned
     */
    async listCourses(): Promise<Map<string, CanvasCourse>> {
        const first = new URL(`${this.origin}/api/v1/courses`)
        first.searchParams.append("include[]", "term")
        first.searchParams.append("include[]", "concluded")
        first.searchParams.set("per_page", String(PAGE_SIZE))

        const courses = new Map<string, CanvasCourse>()
        for (const raw of await this.list(first)) {
            // Canvas lists a course the user may no longer open as little more than an id
            const course = Course.safeParse(raw)
            if (!course.success) {
                continue
            }

            const { id, name, original_name: fullName, course_code: code, concluded, term } = course.data
            courses.set(id, {
                name: (fullName ?? name)?.trim() || null,
                // With a nickname set, `name` is the nickname and `original_name` the real name
                shortName: (fullName ? name : code)?.trim() || null,
                term: term?.name?.trim() || null,
                concluded: concluded === true
            })
        }

        return courses
    }

    /** Reads a list from its first page to its last, following the pages Canvas links to */
    private async list(first: URL): Promise<unknown[]> {
        const all: unknown[] = []
        let url: string | null = first.href

        for (let page = 0; url !== null; page++) {
            if (page === MAX_PAGES) {
                throw new CanvasError(`Canvas listed more than ${MAX_PAGES} pages for ${first.pathname}.`)
            }

            const { body, next } = await this.get(url)
            if (!Array.isArray(body)) {
                throw new CanvasError(`Canvas answered ${first.pathname} with something that is not a list.`)
            }

            all.push(...(body as unknown[]))
            url = next
        }

        return all
    }

    /** Sends one GET request and returns its JSON body and the URL of the next page, if any */
    private async get(url: string): Promise<{ body: unknown; next: string | null }> {
        // Canvas names the next page itself; credentials must never follow it to another site
        const target = new URL(url)
        if (target.origin !== this.origin) {
            throw new CanvasError("Canvas pointed to a page on another site.")
        }

        const headers: Record<string, string> = { accept: ACCEPT }
        if ("token" in this.credentials) {
            headers["authorization"] = `Bearer ${this.credentials.token}`
        } else {
            headers["cookie"] = this.credentials.cookies.toString()
        }

        let res: Response
        try {
            // Without a session Canvas redirects pages to its login; that must not be followed
            res = await this.fetch(target, { headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) })
        } catch (e) {
            // The cause can name the request, whose headers hold the credentials, so it is not passed on
            throw new CanvasError(`Could not reach ${target.host}${e instanceof Error && e.name === "TimeoutError" ? ": it took too long to answer" : ""}.`)
        }

        if (res.status === 401 || (res.status >= 300 && res.status < 400)) {
            throw new CanvasAuthError(`${target.host} did not accept the credentials.`)
        }

        // Only now: an answer to a rejected request carries the cookies of a new, anonymous session.
        // An answer that failed for another reason still renews the session.
        if ("cookies" in this.credentials) {
            this.credentials.cookies.apply(res.headers.getSetCookie())
        }

        if (!res.ok) {
            throw new CanvasError(`${target.host} answered ${res.status} for ${target.pathname}.`)
        }

        let body: unknown
        try {
            // Some Canvas responses to a cookie session are prefixed to keep them from being run as a script
            body = JSON.parse((await res.text()).replace(/^while\(1\);/, ""))
        } catch {
            throw new CanvasError(`${target.host} answered ${target.pathname} with something that is not JSON.`)
        }

        return { body, next: nextPage(res.headers.get("link")) }
    }
}

/** @returns the URL marked `rel="next"` in a `Link` header, or null on the last page */
function nextPage(link: string | null): string | null {
    for (const part of link?.split(",") ?? []) {
        const match = /^\s*<([^>]+)>\s*;.*\brel="?next"?/.exec(part)
        if (match) {
            return match[1]!
        }
    }

    return null
}
