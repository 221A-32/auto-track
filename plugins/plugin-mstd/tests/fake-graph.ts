import { CANARY } from './fake-msal'

const GRAPH = "https://graph.microsoft.com/v1.0"

/** A task as the fake keeps it; `status` is the user's and must survive every update */
export interface StoredTask {
    id: string
    title: string
    body: { content: string; contentType: string }
    dueDateTime: { dateTime: string; timeZone: string } | null
    status: string
    categories: string[]
    linkedResources: { id: string; externalId?: string; webUrl?: string; displayName?: string; applicationName?: string }[]
    version: number
}

/** A request the fake received */
export interface Seen {
    method: string
    path: string
    body: Record<string, unknown> | null
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } })
}

const error = (status: number, code: string) => json(status, { error: { code, message: `fake ${code}` } })

/**
 * Microsoft Graph in memory, as far as this plugin uses it: the task lists of one account and
 * the tasks in them. Answers 401 to anything but the token of that account.
 */
export function fakeGraph(listNames: Record<string, string> = { "list-1": "School" }) {
    const lists = new Map(Object.entries(listNames).map(([ id, displayName ]) => [ id, { id, displayName, tasks: new Map<string, StoredTask>() } ]))
    const seen: Seen[] = []
    /** Responses to give instead of serving the next requests, e.g. to throttle */
    const interrupt: Response[] = []
    let nextId = 1
    /** How many lists a page of `GET /me/todo/lists` holds */
    let pageSize = 100

    const view = (task: StoredTask, expand: boolean) => {
        const { version, linkedResources, ...rest } = task
        return { ...rest, "@odata.etag": `W/"${version}"`, ...expand ? { linkedResources } : {} }
    }

    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url)
        const method = init?.method ?? "GET"
        const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null
        const path = url.href.slice(GRAPH.length)
        seen.push({ method, path, body })

        const authorization = new Headers(init?.headers).get("Authorization") ?? ""
        if (!authorization.startsWith(`Bearer ${CANARY}-at-`)) {
            return error(401, "InvalidAuthenticationToken")
        }
        const interrupted = interrupt.shift()
        if (interrupted) {
            return interrupted
        }

        const parts = url.pathname.slice("/v1.0".length).split("/").filter(Boolean).map(decodeURIComponent)
        if (parts[0] !== "me" || parts[1] !== "todo" || parts[2] !== "lists") {
            return error(400, "BadRequest")
        }

        if (parts.length === 3 && method === "GET") {
            const all = [ ...lists.values() ].map(({ id, displayName }) => ({ id, displayName }))
            const skip = Number(url.searchParams.get("$skip") ?? 0)
            const more = skip + pageSize < all.length
            return json(200, { value: all.slice(skip, skip + pageSize), ...more ? { "@odata.nextLink": `${GRAPH}/me/todo/lists?$skip=${skip + pageSize}` } : {} })
        }

        const list = lists.get(parts[3] ?? "")
        if (!list || parts[4] !== "tasks") {
            return error(404, "ErrorItemNotFound")
        }

        if (parts.length === 5 && method === "POST" && body) {
            const task: StoredTask = {
                id: `task-${nextId++}`,
                title: body["title"] as string,
                body: body["body"] as StoredTask["body"],
                dueDateTime: (body["dueDateTime"] as StoredTask["dueDateTime"] | undefined) ?? null,
                status: "notStarted",
                categories: [],
                linkedResources: ((body["linkedResources"] as StoredTask["linkedResources"] | undefined) ?? []).map(it => ({ ...it, id: `link-${nextId++}` })),
                version: 1
            }
            list.tasks.set(task.id, task)
            return json(201, view(task, true))
        }

        const task = list.tasks.get(parts[5] ?? "")
        if (!task) {
            return error(404, "ErrorItemNotFound")
        }

        if (parts.length === 6 && method === "GET") {
            return json(200, view(task, url.searchParams.get("$expand") === "linkedResources"))
        }
        if (parts.length === 6 && method === "PATCH" && body) {
            // Graph leaves alone what a PATCH does not name
            Object.assign(task, body, { version: task.version + 1 })
            return json(200, view(task, false))
        }
        if (parts.length === 8 && parts[6] === "linkedResources" && method === "PATCH" && body) {
            const link = task.linkedResources.find(it => it.id === parts[7])
            if (!link) {
                return error(404, "ErrorItemNotFound")
            }

            Object.assign(link, body)
            return json(200, link)
        }

        return error(400, "BadRequest")
    }) as typeof fetch

    return {
        fetch: fetchFn,
        seen,
        interrupt,
        throttled: (retryAfter = "2") => json(429, { error: { code: "TooManyRequests", message: "slow down" } }, { "Retry-After": retryAfter }),
        failing: (status: number) => error(status, "Failure"),
        setPageSize: (size: number) => {
            pageSize = size
        },
        /** The tasks of a list, oldest first */
        tasks: (listId = "list-1") => [ ...lists.get(listId)!.tasks.values() ],
        task: (id: string, listId = "list-1") => lists.get(listId)!.tasks.get(id)!,
        /** Deletes a task as its user would */
        remove: (id: string, listId = "list-1") => void lists.get(listId)!.tasks.delete(id),
        removeList: (listId: string) => void lists.delete(listId)
    }
}
