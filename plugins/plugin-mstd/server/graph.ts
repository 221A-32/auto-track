import type { ToDoLink, ToDoTask } from './mapping'

const GRAPH = "https://graph.microsoft.com/v1.0"

/** How often a request Graph asked to repeat later is sent in all */
const ATTEMPTS = 3
/** Longest time one `Retry-After` is honored, so a push cannot stall a run for long */
const MAX_WAIT_MS = 20_000

/**
 * A task list of the user in Microsoft To Do.
 */
export interface ToDoList {
    /** Graph id of the list */
    id: string
    /** Name shown to the user */
    displayName: string
}

/** What Graph tells of a task this plugin wrote, as far as the plugin reads it */
export interface RemoteToDoTask {
    /** Graph id of the task; another one once the user moves it to another list */
    id: string
    /** `@odata.etag` of the task, or null if Graph sent none */
    etag: string | null
    /** Categories the user gave the task */
    categories: string[]
    /** The links of the task; the one this plugin wrote carries the tag of its Task as `externalId` */
    linkedResources: (Partial<ToDoLink> & { id: string })[]
}

/**
 * Graph answered with an error. The message is written for the log; it holds what Graph said
 * and never a token.
 */
export class GraphError extends Error {
    /** HTTP status of the response */
    readonly status: number
    /** `error.code` of the response body, or null if it had none */
    readonly code: string | null

    constructor(status: number, code: string | null, message: string) {
        super(message)

        this.name = "GraphError"
        this.status = status
        this.code = code
    }
}

interface RawTask {
    id: string
    "@odata.etag"?: string
    categories?: string[]
    linkedResources?: RemoteToDoTask["linkedResources"]
}

function toRemote(raw: RawTask): RemoteToDoTask {
    return {
        id: raw.id,
        etag: raw["@odata.etag"] ?? null,
        categories: raw.categories ?? [],
        linkedResources: raw.linkedResources ?? []
    }
}

/** The fields of a task an update writes. Completion, categories and the reminder are the user's and left out */
function fields(task: ToDoTask) {
    return {
        title: task.title,
        body: { content: task.body, contentType: "text" },
        // Null takes the due date away from a task that had one
        dueDateTime: task.due
    }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/**
 * Talks to Microsoft Graph on behalf of one Microsoft account.
 *
 * A request Graph throttles (429) or cannot serve right now (503, 504) is repeated after the
 * time Graph asks for, a few times.
 */
export class ToDoClient {
    private readonly token: () => Promise<string>
    private readonly fetch: typeof fetch
    private readonly wait: (ms: number) => Promise<void>

    /**
     * @param token returns an access token for `Tasks.ReadWrite`; called before every request
     * @param fetchFn stands in for `fetch` in tests
     * @param wait stands in for waiting in tests
     */
    constructor(token: () => Promise<string>, fetchFn: typeof fetch = fetch, wait: (ms: number) => Promise<void> = sleep) {
        this.token = token
        this.fetch = fetchFn
        this.wait = wait
    }

    /**
     * List the task lists of the user.
     *
     * @returns every task list of the user
     * @throws GraphError if Graph answers with an error
     * @post nothing in Microsoft To Do is changed
     */
    async listTaskLists(): Promise<ToDoList[]> {
        const lists: ToDoList[] = []

        let url: string | undefined = `${GRAPH}/me/todo/lists`
        while (url !== undefined) {
            const page: { value: ToDoList[]; "@odata.nextLink"?: string } = await this.request("GET", url)
            lists.push(...page.value.map(it => ({ id: it.id, displayName: it.displayName })))
            url = page["@odata.nextLink"]
        }

        return lists
    }

    /**
     * Read a task with its links.
     *
     * @returns the task, or null if the list has no task with that id, e.g. because the user
     *          deleted it or moved it to another list
     * @throws GraphError if Graph answers with another error
     * @post nothing in Microsoft To Do is changed
     */
    async getTask(listId: string, taskId: string): Promise<RemoteToDoTask | null> {
        try {
            return toRemote(await this.request("GET", `${taskUrl(listId, taskId)}?$expand=linkedResources`))
        } catch (e) {
            if (e instanceof GraphError && e.status === 404) {
                return null
            }

            throw e
        }
    }

    /**
     * Create a task with its link.
     *
     * @returns the created task
     * @throws GraphError if Graph answers with an error; with status 404 if the list is gone
     * @post the list has one more task, holding `task`
     */
    async createTask(listId: string, task: ToDoTask): Promise<RemoteToDoTask> {
        return toRemote(await this.request("POST", `${GRAPH}/me/todo/lists/${encodeURIComponent(listId)}/tasks`, {
            ...fields(task),
            // Without a due date the property is left out; null is only for taking one away
            dueDateTime: task.due ?? undefined,
            linkedResources: [ task.link ]
        }))
    }

    /**
     * Write title, body and due date of a task. Whether it is completed, its categories and
     * everything else the user set are left as they are.
     *
     * @returns the task as it is now; its links are not part of the answer
     * @throws GraphError if Graph answers with an error
     * @post the task holds title, body and due date of `task`
     */
    async updateTask(listId: string, taskId: string, task: ToDoTask): Promise<RemoteToDoTask> {
        return toRemote(await this.request("PATCH", taskUrl(listId, taskId), fields(task)))
    }

    /**
     * Point a link of a task to another address. The tag it carries is left as it is.
     *
     * @throws GraphError if Graph answers with an error
     * @post the link holds `webUrl` and `displayName` of `link`
     */
    async updateLink(listId: string, taskId: string, linkId: string, link: ToDoLink): Promise<void> {
        await this.request("PATCH", `${taskUrl(listId, taskId)}/linkedResources/${encodeURIComponent(linkId)}`, {
            webUrl: link.webUrl,
            displayName: link.displayName
        })
    }

    private async request<T>(method: string, url: string, body?: unknown): Promise<T> {
        for (let attempt = 1; ; attempt++) {
            const res = await this.fetch(url, {
                method,
                headers: {
                    "Authorization": `Bearer ${await this.token()}`,
                    "Accept": "application/json",
                    ...body === undefined ? {} : { "Content-Type": "application/json" }
                },
                ...body === undefined ? {} : { body: JSON.stringify(body) }
            })

            if (res.ok) {
                return (res.status === 204 ? undefined : await res.json()) as T
            }

            if ([ 429, 503, 504 ].includes(res.status) && attempt < ATTEMPTS) {
                const seconds = Number(res.headers.get("Retry-After"))
                await this.wait(Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000 * attempt, MAX_WAIT_MS))
                continue
            }

            const error = (await res.json().catch(() => null) as { error?: { code?: string; message?: string } } | null)?.error
            throw new GraphError(res.status, error?.code ?? null, `Graph answered ${method} with ${res.status}${error?.code ? ` ${error.code}` : ""}${error?.message ? `: ${error.message}` : ""}`)
        }
    }
}

function taskUrl(listId: string, taskId: string): string {
    return `${GRAPH}/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`
}
