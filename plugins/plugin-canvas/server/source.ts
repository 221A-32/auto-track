import {
    SourceAuthExpiredError,
    type AutoTrack, type Plugin, type SourceProvider, type SourceProviderFactory, type SourceProviderInstance, type StudentTask
} from '@auto-track/server'
import { CanvasAuthError, CanvasClient } from './client'
import { CanvasConfig, type CanvasAccount } from './config'
import { CookieJar } from './cookies'
import { toTask } from './mapping'

const DAY = 86_400_000

/** How far back and ahead of now items are fetched, in milliseconds */
const WINDOW_BEFORE = 7 * DAY
const WINDOW_AFTER = 90 * DAY

/** What a source needs from its surroundings; narrowed down so tests can stand in for it */
export interface SourceDeps {
    app: Pick<AutoTrack, "addCourse" | "getProviders" | "getFastify">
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

    const jar = CookieJar.parse(config.cookies ?? "", new URL(config.instanceUrl).hostname)
    if (jar.empty) {
        throw new Error(`The cookies hold none for ${new URL(config.instanceUrl).hostname}`)
    }

    return { client: new CanvasClient(config.instanceUrl, { cookies: jar }, fetchFn), jar }
}

/**
 * Fetches the planner items of one Canvas account as Tasks.
 *
 * Every pull first asks Canvas who the credentials belong to, which tells an expired session
 * apart from other failures and catches credentials of another account. Then it reads the
 * whole window before yielding anything, so a pull that fails halfway changes no Task.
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

    /**
     * @throws if `instance.config` is not a valid CanvasConfig
     */
    constructor(deps: SourceDeps, instance: SourceProviderInstance) {
        this.deps = deps
        this.instanceId = instance.id
        this.config = CanvasConfig.parse(instance.config)

        const { client, jar } = connect(this.config, deps.fetch)
        this.client = client
        this.jar = jar
    }

    async* pullStreaming(): AsyncGenerator<StudentTask> {
        const now = (this.deps.now ?? Date.now)()
        const log = this.deps.app.getFastify().log.child({ plugin: this.deps.plugin.name, source: this.instanceId })

        let account: CanvasAccount
        let listed: Awaited<ReturnType<CanvasClient["listPlannerItems"]>>
        try {
            account = await this.client.getSelf()

            const known = this.config.account
            if (known && known.id !== account.id) {
                throw new SourceAuthExpiredError(
                    `These credentials belong to another Canvas account (${account.name}). Add that account as a new source instead.`
                )
            }

            listed = await this.client.listPlannerItems(new Date(now - WINDOW_BEFORE), new Date(now + WINDOW_AFTER))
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

        // One Course per Canvas course, looked up once per pull so a renamed course is renamed here too
        const courses = new Map<string, string | null>()
        for (const item of listed.items) {
            const { task, course } = toTask(item, this.config.instanceUrl)

            let courseId = courses.get(course.identifier)
            if (courseId === undefined) {
                courseId = await this.deps.app.addCourse({
                    name: course.name,
                    term: null,
                    active: true,
                    source: this.instanceId,
                    identifier: course.identifier
                })
                courses.set(course.identifier, courseId)
            }

            // Another plugin refused the Course, and a Task cannot exist without one
            if (courseId === null) {
                continue
            }

            // `source` is filled in by the core with the id of this instance
            yield { ...task, course: courseId, source: "" }
        }
    }

    /** @returns the instance and, once a pull has identified it, the account, e.g. `https://canvas.example.edu · Jane Doe (#12345)` */
    describe(): string {
        const account = this.config.account
        return account ? `${this.config.instanceUrl} · ${account.name} (#${account.id})` : this.config.instanceUrl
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
    return {
        /**
         * Accepts an instance if Canvas accepts its credentials, the account is not connected
         * already, and, when changing an instance, the credentials still belong to its account.
         */
        async validate(instance) {
            const config = CanvasConfig.parse(instance.config)
            const account = await connect(config, deps.fetch).client.getSelf()

            for (const other of await deps.app.getProviders().sources.listInstances()) {
                if (other.pluginId !== deps.plugin.name) {
                    continue
                }

                const saved = CanvasConfig.safeParse(other.config)
                if (!saved.success || saved.data.instanceUrl !== config.instanceUrl || saved.data.account === undefined) {
                    continue
                }

                const sameAccount = saved.data.account.id === account.id
                if (other.id === instance.id && !sameAccount) {
                    throw new Error("These credentials belong to another Canvas account than the one of this source")
                }
                if (other.id !== instance.id && sameAccount) {
                    throw new Error(`This Canvas account is already connected as "${other.label}"`)
                }
            }
        },
        create: instance => new CanvasSource(deps, instance)
    }
}
