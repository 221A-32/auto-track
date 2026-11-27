import {
    ProviderRejection, SourceAuthExpiredError,
    type AutoTrack, type Plugin, type SourceProvider, type SourceProviderFactory, type SourceProviderInstance, type StudentTask
} from '@auto-track/server'
import { CanvasAuthError, CanvasClient, CanvasError, type CanvasCourse } from './client'
import { CanvasConfig, type CanvasAccount } from './config'
import { CookieJar } from './cookies'
import { toTask, type CourseRef } from './mapping'

const DAY = 86_400_000

/** How far back and ahead of now items are fetched, in milliseconds */
const WINDOW_BEFORE = 7 * DAY
const WINDOW_AFTER = 90 * DAY

/** What a source needs from its surroundings; narrowed down so tests can stand in for it */
export interface SourceDeps {
    app: Pick<AutoTrack, "addCourse" | "resolveCourseId" | "getProviders" | "getFastify" | "getActiveSources">
    plugin: Plugin
    /** Stands in for `fetch` in tests */
    fetch?: typeof fetch
    /** Stands in for the clock in tests */
    now?: () => number
}

/** Builds the client of a config, and the jar it keeps up to date when the config holds cookies */
function connect(config: CanvasConfig, fetchFn: typeof fetch | undefined): { client: CanvasClient; jar: CookieJar | null } {
    if (config.token !== undefined) {
        return { client: new CanvasClient(config.instanceUrl, { token: config.token }, fetchFn), jar: null }
    }

    const host = new URL(config.instanceUrl).hostname
    const jar = CookieJar.parse(config.cookies ?? "", host)
    if (jar.empty) {
        throw new ProviderRejection(`These cookies hold none for ${host}. Copy them while logged in to ${host}.`)
    }

    return { client: new CanvasClient(config.instanceUrl, { cookies: jar }, fetchFn), jar }
}

/**
 * Read a config the user entered.
 *
 * @throws ProviderRejection telling the user what to correct, without repeating what they entered
 */
function parseConfig(raw: unknown): CanvasConfig {
    const config = CanvasConfig.safeParse(raw)
    if (config.success) {
        return config.data
    }

    const fields = new Set(config.error.issues.map(it => it.path[0]))
    if (fields.has("instanceUrl")) {
        throw new ProviderRejection("Enter the address of your Canvas as instanceUrl, such as https://canvas.example.edu")
    }
    if (fields.has("cookies") || fields.has("token")) {
        throw new ProviderRejection("cookies and token must be text that is not empty.")
    }

    throw new ProviderRejection("Give either cookies or a token, not both: {\"instanceUrl\": \"…\", \"cookies\": \"…\"}")
}

/**
 * Fetches the planner items of one Canvas account as Tasks.
 *
 * Every pull first asks Canvas who the credentials belong to, which tells an expired session
 * apart from other failures and catches credentials of another account. Then it reads the
 * whole window, and the list of courses, before yielding anything, so a pull that fails
 * halfway changes no Task.
 *
 * With cookies, the session is kept alive on a best effort basis: Canvas renews the session
 * cookie with every response, and the renewed cookies are saved after every pull. That works
 * as long as pulls are more frequent than the session lifetime of the instance (one day unless
 * the instance changed it). Once the session is gone, only new cookies from the user help.
 */
export class CanvasSource implements SourceProvider {
    private readonly deps: SourceDeps
    private readonly instanceId: string
    private config: CanvasConfig
    private readonly client: CanvasClient
    private readonly jar: CookieJar | null
    private closed = false
    /** The account the credentials belong to, as far as it is known; saved with the config on the first pull */
    private known: CanvasAccount | undefined

    /**
     * @param verified the account the credentials were just checked to belong to, if they were
     * @throws ProviderRejection if `instance.config` is not a valid CanvasConfig
     */
    constructor(deps: SourceDeps, instance: SourceProviderInstance, verified?: CanvasAccount) {
        this.deps = deps
        this.instanceId = instance.id
        this.config = parseConfig(instance.config)
        this.known = this.config.account ?? verified

        const { client, jar } = connect(this.config, deps.fetch)
        this.client = client
        this.jar = jar
    }

    /** The time span of the planner a pull reads; an item due outside it is not in the pull, whether it still exists or not */
    pullWindow(): { from: Date; to: Date } {
        const now = (this.deps.now ?? Date.now)()
        return { from: new Date(now - WINDOW_BEFORE), to: new Date(now + WINDOW_AFTER) }
    }

    async* pullStreaming(): AsyncGenerator<StudentTask> {
        const window = this.pullWindow()
        const log = this.deps.app.getFastify().log.child({ plugin: this.deps.plugin.name, source: this.instanceId })

        let account: CanvasAccount
        let listed: Awaited<ReturnType<CanvasClient["listPlannerItems"]>>
        let listedCourses: Map<string, CanvasCourse>
        try {
            account = await this.client.getSelf()

            if (this.known && this.known.id !== account.id) {
                throw new SourceAuthExpiredError(
                    `These credentials belong to another Canvas account (${account.name}). Add that account as a new source instead.`
                )
            }

            listed = await this.client.listPlannerItems(window.from, window.to)
            // The planner names the course of an item, but not its term, its short code or whether it is over
            listedCourses = await this.client.listCourses()
        } catch (e) {
            if (e instanceof CanvasAuthError) {
                throw new SourceAuthExpiredError(this.config.token !== undefined
                    ? "Canvas no longer accepts the saved access token. Edit this source to enter a new one."
                    : "The Canvas session ran out. Edit this source to paste new cookies.")
            }

            throw e
        } finally {
            // Also after a failure: the requests that did succeed have renewed the session
            await this.save()
        }

        await this.save(account)

        if (listed.unreadable > 0) {
            log.warn({ unreadable: listed.unreadable }, "Skipped planner items in a form this plugin does not know")
        }

        // A course that is over no longer has items in the planner, so it would stay as it was
        // last seen. Tell the core about the ones it knows; the others never had an item here.
        for (const [ id, course ] of listedCourses) {
            if (course.concluded && await this.deps.app.resolveCourseId(this.instanceId, `course:${id}`) !== null) {
                await this.reportCourse({ identifier: `course:${id}`, name: course.name ?? `Course ${id}`, canvasCourseId: id }, listedCourses)
            }
        }

        // One course per Canvas course, reported once per pull so a renamed course is renamed here too
        const courses = new Map<string, string | null>()
        for (const item of listed.items) {
            const { task, course } = toTask(item, this.config.instanceUrl)

            let courseId = courses.get(course.identifier)
            if (courseId === undefined) {
                courseId = await this.reportCourse(course, listedCourses)
                courses.set(course.identifier, courseId)
            }

            // Another plugin refused the course, and a Task cannot exist without one
            if (courseId === null) {
                continue
            }

            // `source` is filled in by the core with the id of this instance
            yield { ...task, course: courseId, source: "" }
        }
    }

    /**
     * Report a course to the core, with what the course list of Canvas tells about it.
     *
     * The short name is only a suggestion: Canvas has the nickname the user gave the course,
     * or else the course code of the institution, which is passed on as it is. How an
     * institution builds its codes is not this plugin's to know; the user sets the short name.
     *
     * @returns id of the course, or null if another plugin refused it
     */
    private reportCourse(course: CourseRef, listed: Map<string, CanvasCourse>): Promise<string | null> {
        // A group, and items outside any course, are not in the course list
        const canvas = course.canvasCourseId === null ? undefined : listed.get(course.canvasCourseId)

        return this.deps.app.addCourse({
            name: canvas?.name ?? course.name,
            ...canvas?.shortName ? { shortName: canvas.shortName } : {},
            // Kept as Canvas names it: institutions name terms in ways that cannot be told apart reliably
            term: canvas?.term ?? null,
            active: !(canvas?.concluded ?? false),
            source: this.instanceId,
            identifier: course.identifier
        })
    }

    /** The Canvas account this source reads, or undefined if no request has told yet */
    get account(): CanvasAccount | undefined {
        return this.known
    }

    /** @returns the instance and, once the account is known, the account, e.g. `https://canvas.example.edu · Jane Doe (#12345)` */
    describe(): string {
        return this.known ? `${this.config.instanceUrl} · ${this.known.name} (#${this.known.id})` : this.config.instanceUrl
    }

    close(): void {
        this.closed = true
    }

    /**
     * Write renewed cookies, and the account once it is known, back into the instance config.
     *
     * A provider that was replaced or removed writes nothing: its config is no longer the
     * current one, and writing it back would undo what the user just entered.
     * A failure to save is logged and does not fail the pull.
     */
    private async save(account?: CanvasAccount): Promise<void> {
        const accountIsNew = account !== undefined && (this.config.account?.id !== account.id || this.config.account.name !== account.name)
        if (this.closed || !(this.jar?.changed || accountIsNew)) {
            return
        }

        const next: CanvasConfig = {
            ...this.config,
            ...this.jar ? { cookies: this.jar.toString() } : {},
            ...account ? { account } : {}
        }

        try {
            await this.deps.app.getProviders().sources.saveConfig(this.instanceId, next)
            this.config = next
            this.known = next.account ?? this.known
            this.jar?.markSaved()
        } catch (err) {
            this.deps.app.getFastify().log.error(
                { err, plugin: this.deps.plugin.name, source: this.instanceId },
                "Failed to save the renewed Canvas session"
            )
        }
    }
}

/**
 * @param deps the application and this plugin
 * @returns the factory of Canvas sources
 */
export function sourceFactory(deps: SourceDeps): SourceProviderFactory {
    /**
     * Instance id -> the account `validate` found, for the `create` that follows it. The account
     * is only saved with the first pull, and until then a second source for it must still be refused.
     */
    const verified = new Map<string, CanvasAccount>()

    /** The account of another instance: the saved one, or what its running provider knows */
    const accountOf = (id: string, saved: CanvasConfig): CanvasAccount | undefined => {
        const provider = deps.app.getActiveSources().find(it => it.instance.id === id)?.provider
        return saved.account ?? (provider instanceof CanvasSource ? provider.account : undefined)
    }

    return {
        /**
         * Accepts an instance if Canvas accepts its credentials, the account is not connected
         * already, and, when changing an instance, the credentials still belong to its account.
         */
        async validate(instance) {
            const config = parseConfig(instance.config)
            const host = new URL(config.instanceUrl).host
            const what = config.token !== undefined ? "this access token" : "these cookies"

            let account: CanvasAccount
            try {
                account = await connect(config, deps.fetch).client.getSelf()
            } catch (e) {
                if (e instanceof CanvasAuthError) {
                    throw new ProviderRejection(config.token !== undefined
                        ? "Canvas did not accept this access token. Generate a new one under Account > Settings."
                        : "Canvas did not accept these cookies. Copy them again while logged in.")
                }
                // Written for the user and free of credentials, e.g. "Could not reach canvas.example.edu."
                if (e instanceof CanvasError) {
                    throw new ProviderRejection(e.message)
                }

                throw e
            }

            for (const other of await deps.app.getProviders().sources.listInstances()) {
                if (other.pluginId !== deps.plugin.name) {
                    continue
                }

                const saved = CanvasConfig.safeParse(other.config)
                const theirs = saved.success ? accountOf(other.id, saved.data) : undefined
                if (!saved.success || saved.data.instanceUrl !== config.instanceUrl || theirs === undefined) {
                    continue
                }

                const sameAccount = theirs.id === account.id
                if (other.id === instance.id && !sameAccount) {
                    throw new ProviderRejection(`${what.charAt(0).toUpperCase()}${what.slice(1)} belong${what.endsWith("s") ? "" : "s"} to ${account.name}. Add that account as a new source instead.`)
                }
                if (other.id !== instance.id && sameAccount) {
                    throw new ProviderRejection(`${account.name} on ${host} is already connected as “${other.label}”.`)
                }
            }

            verified.set(instance.id, account)
        },
        create: (instance) => {
            const account = verified.get(instance.id)
            verified.delete(instance.id)

            return new CanvasSource(deps, instance, account)
        }
    }
}
