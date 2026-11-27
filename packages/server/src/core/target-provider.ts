import type { Task, TargetProviderInstance } from '../generated/prisma/client'

/** What a target needs to know of the course a Task belongs to */
export interface TaskCourse {
    /** Id of the course of the user; Tasks of the same course share it across sources */
    id: string
    /** Short name chosen by the user or suggested by the source, for categories and titles; null if there is none */
    shortName: string | null
    /** Full name of the course: the one the user gave it, or else the one the source of the Task gives it */
    name: string
    /** Name of the term as the source gives it, or null if that is not known */
    term: string | null
}

/** A Task as it is handed to a target: with the course it belongs to */
export type PushedTask = Task & { course: TaskCourse }

/** What the core remembers of the copy of a Task in a target, from the last time it was written */
export interface RemoteTask {
    /** Id of the task on the target, as `push` returned it */
    remoteId: string
    /** What `push` returned as the version, e.g. an ETag; null if it returned none */
    version: string | null
}

/**
 * What became of a Task in a target: it exists there under `remoteId`, or the user has
 * deleted it there. A deleted one is not created again.
 */
export type PushResult
    = { remoteId: string; version?: string | null }
        | { removed: true }

/**
 * Thrown by `TargetProvider.push` when the target no longer accepts the saved credentials,
 * e.g. a sign-in ran out. The rest of the run skips the target, which is then shown as
 * needing a sign-in, with the message of the error, until its settings are replaced.
 */
export class TargetAuthExpiredError extends Error {
    /**
     * @param message one line that can be shown to the user; must not contain credentials
     */
    constructor(message: string, options?: ErrorOptions) {
        super(message, options)

        this.name = "TargetAuthExpiredError"
    }
}

/**
 * Thrown by `TargetProvider.push` to tell the user why one Task could not be published.
 * The message of any other error may quote the config and is only logged.
 */
export class PushError extends Error {
    /**
     * @param message one line that can be shown to the user; must not contain credentials
     */
    constructor(message: string, options?: ErrorOptions) {
        super(message, options)

        this.name = "PushError"
    }
}

export interface TargetProvider {
    /**
     * Write one Task to the target: create it, or update the copy made earlier.
     *
     * The core calls this only when there is something to do: the Task was never written
     * here, the last attempt failed, or its content changed since. It never calls it for a
     * Task the user deleted in the target.
     *
     * How the Task is laid out is the target's to decide, e.g. whether the short name of the
     * course becomes a category or a prefix of the title. Whether the user completed the
     * task in the target is theirs: an update must leave it as it is.
     *
     * @param task the Task with its course
     * @param existing the copy written earlier, or null if the Task has to be created
     * @returns the id, and optionally a version, of the remote task, which the core hands
     *          back as `existing` next time; or `{ removed: true }` if `existing` is gone
     *          from the target
     * @throws TargetAuthExpiredError if the target no longer accepts the saved credentials
     * @throws PushError to tell the user why this Task could not be written; anything else
     *         is logged and shown as a failure without a reason
     * @post on a returned id, the remote task holds `task`; nothing else in the target has changed
     */
    push(task: PushedTask, existing: RemoteTask | null): Promise<PushResult>

    /**
     * A value that changes whenever the provider would write Tasks differently, e.g. after a
     * setting that moves the course from the title to a category. Every Task is then written again.
     *
     * @returns the value; it is compared, never read
     */
    fingerprint?(): string

    /**
     * One line about the connection for the user, e.g. the address and the account it uses.
     * It is shown wherever the instance is, so it must not contain credentials.
     *
     * @returns the line, or null if there is nothing to tell yet
     */
    describe?(): string | null

    /** Release resources; called once when the provider is replaced, removed or shut down */
    close?(): Promise<void> | void
}

export interface TargetProviderFactory {
    /**
     * Build the provider of an instance. Called whenever the instance is (re-)activated,
     * including after every restart.
     *
     * @param instance the instance to build; `instance.config` is a JSON object.
     *        When adding or changing an instance it is not persisted yet, but its id is final
     * @throws to reject the instance; nothing is persisted then
     */
    create(instance: TargetProviderInstance): TargetProvider

    /**
     * Check an instance before it is persisted, e.g. that its credentials are accepted.
     * Called when an instance is added, and when it is changed while enabled.
     *
     * @param instance the instance to check, as `create` receives it
     * @throws to reject the instance; nothing is persisted then. Throw a `ProviderRejection`
     *         to tell the user why; the message of any other error is only logged
     */
    validate?(instance: TargetProviderInstance): Promise<void> | void
}
