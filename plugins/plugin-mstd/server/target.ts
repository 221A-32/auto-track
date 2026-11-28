import {
    ProviderRejection, PushError, TargetAuthExpiredError,
    type AutoTrack, type Plugin, type PushedTask, type PushResult, type RemoteTask,
    type TargetProvider, type TargetProviderFactory, type TargetProviderInstance
} from '@auto-track/server'
import { createMsalApp, SignInRequiredError, TokenSource, type MsalFactory } from './auth'
import { ToDoConfig } from './config'
import { GraphError, ToDoClient } from './graph'
import { HOLD_CATEGORY, LAYOUT_VERSION, toToDoTask } from './mapping'

/** Shown on the card of a target whose sign-in ran out */
const SIGN_IN_REQUIRED = "Sign-in required. Edit this target to sign in again."

/** What a ToDoTarget needs from its surroundings */
export interface TargetDeps {
    app: AutoTrack
    plugin: Plugin
    /** Builds the MSAL client of a registration; `createMsalApp` unless a test replaces it */
    createMsalApp?: MsalFactory
    /** Stands in for `fetch` in tests */
    fetch?: typeof fetch
}

/**
 * @returns the config of an instance
 * @throws ProviderRejection if it is not one this plugin wrote
 */
export function parseConfig(config: unknown): ToDoConfig {
    const parsed = ToDoConfig.safeParse(config)
    if (!parsed.success) {
        // The generic settings form cannot sign in; only the view of this plugin can
        throw new ProviderRejection("A Microsoft To Do target is set up by signing in, not by entering settings.")
    }

    return parsed.data
}

/**
 * Publishes Tasks to the Microsoft To Do list of one TargetProviderInstance.
 *
 * The copy of a Task is the task whose linked resource carries the tag of the Task as its
 * `externalId`. The user holds a copy by giving it the category `HOLD_CATEGORY`. An update
 * writes title, body and due date only, so completion, categories, reminders and steps stay
 * the user's.
 *
 * A task the user moved to another list has another id there and is not found again: like a
 * deleted one, it is created anew in the list of the target once its Task changes.
 */
export class ToDoTarget implements TargetProvider {
    readonly config: ToDoConfig
    private readonly instanceId: string
    private readonly deps: TargetDeps
    private readonly tokens: TokenSource
    private readonly client: ToDoClient
    private closed = false

    /**
     * @throws ProviderRejection if `instance.config` is not a valid ToDoConfig
     */
    constructor(deps: TargetDeps, instance: TargetProviderInstance) {
        this.deps = deps
        this.instanceId = instance.id
        this.config = parseConfig(instance.config)

        const app = (deps.createMsalApp ?? createMsalApp)(this.config)
        this.tokens = new TokenSource(app, this.config.tokenCache, this.config.account.id, cache => this.saveTokenCache(cache))
        this.client = new ToDoClient(() => this.tokens.token(), deps.fetch)
    }

    async push(task: PushedTask, existing: RemoteTask | null): Promise<PushResult> {
        const listId = this.config.list.id
        const wanted = toToDoTask(task, this.config)

        try {
            const found = existing ? await this.client.getTask(listId, existing.remoteId) : null
            // The task the core points to is only the copy of this Task while it carries its tag
            const link = found?.linkedResources.find(it => it.externalId === wanted.link.externalId)
            const copy = found && link ? found : null

            if (!copy || !link) {
                const created = await this.client.createTask(listId, wanted)
                return { remoteId: created.id, version: created.etag, created: true }
            }
            if (copy.categories.some(it => it.trim().toLowerCase() === HOLD_CATEGORY.toLowerCase())) {
                return { held: true }
            }

            const updated = await this.client.updateTask(listId, copy.id, wanted)
            if (link.webUrl !== wanted.link.webUrl || link.displayName !== wanted.link.displayName) {
                await this.client.updateLink(listId, copy.id, link.id, wanted.link)
            }

            return { remoteId: updated.id, version: updated.etag, created: false }
        } catch (e) {
            throw this.explain(e)
        }
    }

    /** Changes with everything that decides how a Task is laid out, so that every Task is written again */
    fingerprint(): string {
        return JSON.stringify([ LAYOUT_VERSION, this.config.timeZone, this.config.dayStartsAt ])
    }

    /** @returns the account and the list, e.g. `jane@outlook.com · list: School` */
    describe(): string {
        return `${this.config.account.username} · list: ${this.config.list.name}`
    }

    close(): void {
        this.closed = true
    }

    /** Turns what went wrong into what the core shows the user; anything else is passed on to be logged */
    private explain(e: unknown): unknown {
        if (e instanceof SignInRequiredError || (e instanceof GraphError && e.status === 401)) {
            return new TargetAuthExpiredError(SIGN_IN_REQUIRED, { cause: e })
        }
        if (e instanceof GraphError && e.status === 404) {
            return new PushError(`The list “${this.config.list.name}” no longer exists. Choose another list for this target.`, { cause: e })
        }
        if (e instanceof GraphError && e.status === 429) {
            return new PushError("Microsoft To Do is limiting requests. The next run tries again.", { cause: e })
        }
        if (e instanceof GraphError && e.status >= 500) {
            return new PushError("Microsoft To Do is not available right now. The next run tries again.", { cause: e })
        }

        return e
    }

    /** Persists the token cache after MSAL renewed a token, so the newest refresh token survives a restart */
    private async saveTokenCache(tokenCache: string): Promise<void> {
        // A replaced provider must not write its tokens over the config that replaced it
        if (this.closed) {
            return
        }

        try {
            await this.deps.app.getProviders().targets.saveConfig(this.instanceId, { ...this.config, tokenCache })
        } catch (err) {
            // The old refresh token stays valid, so the next renewal starts from the saved one
            this.deps.app.getLogger().warn({ err, plugin: this.deps.plugin.name, target: this.instanceId }, "Failed to save the renewed token cache")
        }
    }
}

/**
 * The factory of Microsoft To Do targets.
 *
 * `validate` accepts an instance whose saved sign-in still yields a token and whose list is
 * not the list of another target already.
 */
export function targetFactory(deps: TargetDeps): TargetProviderFactory {
    return {
        async validate(instance) {
            const config = parseConfig(instance.config)

            for (const other of await deps.app.getProviders().targets.listInstances()) {
                const theirs = other.pluginId === deps.plugin.name && other.id !== instance.id ? ToDoConfig.safeParse(other.config) : null
                if (theirs?.success && theirs.data.account.id === config.account.id && theirs.data.list.id === config.list.id) {
                    throw new ProviderRejection("This list is already a target.")
                }
            }

            try {
                await new TokenSource((deps.createMsalApp ?? createMsalApp)(config), config.tokenCache, config.account.id).token()
            } catch (e) {
                if (e instanceof SignInRequiredError) {
                    throw new ProviderRejection("The sign-in ran out. Sign in again.", { cause: e })
                }

                throw new ProviderRejection("Could not reach Microsoft to check the sign-in. Try again.", { cause: e })
            }
        },
        create: instance => new ToDoTarget(deps, instance)
    }
}
