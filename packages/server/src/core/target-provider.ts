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

/**
 * The anchor of a Task: what a target writes into the remote task it makes of it, and what
 * tells that a remote task is still the copy of that Task. It never changes for a Task.
 *
 * Where it goes is the target's to decide: a field the user does not see if the target has
 * one, such as the `UID` of a calendar entry, or else `anchorTag` somewhere in the text.
 *
 * @returns the anchor, `at:` followed by the id of the Task
 */
export function anchorOf(task: Pick<Task, "id">): string {
    return `at:${task.id}`
}

/**
 * The anchor of a Task in the form that goes into text the user can see and edit, e.g. the
 * last line of the notes of a remote task.
 *
 * @returns the anchor in square brackets, e.g. `[at:0193…]`
 */
export function anchorTag(task: Pick<Task, "id">): string {
    return `[${anchorOf(task)}]`
}

/**
 * Where the core last saw the copy of a Task in a target. It is a pointer that saves a
 * search, not a promise: the remote task may be gone, or no longer carry the anchor.
 */
export interface RemoteTask {
    /** Id of the task on the target, as `push` returned it */
    remoteId: string
    /** What `push` returned as the version, e.g. an ETag; null if it returned none */
    version: string | null
}

/**
 * What became of a Task in a target: it was written to the remote task `remoteId`, or the
 * user marked its copy there as not to be updated any more, so nothing was written.
 */
export type PushResult
    = {
        remoteId: string
        version?: string | null
        /** Whether a remote task was made for it; if left out, whether `existing` was null */
        created?: boolean
    }
    | { held: true }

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
     * Write one Task to the target: update its copy there, or make one.
     *
     * The copy of a Task is the remote task `existing` points to, as long as that one still
     * carries the anchor of the Task (`anchorOf`). If `existing` is null, the remote task is
     * gone, or its anchor is missing or another one, there is no copy: a new remote task is
     * made, with the anchor, and the old one is left as it is. So a task the user deleted
     * in the target comes back, and one whose anchor they removed is theirs from then on.
     *
     * A target may offer the user a way to mark a copy as not to be updated any more, e.g. a
     * word added to the anchor or a category; what that is, is the target's to decide. A
     * marked copy is not written, and `{ held: true }` is returned.
     *
     * The core calls this only when there is something to do: the Task was never written
     * here, the last attempt failed, its content changed since, or its copy was held last
     * time. So a deleted task comes back once its Task changes, not before.
     *
     * How the Task is laid out is the target's to decide, e.g. whether the short name of the
     * course becomes a category or a prefix of the title. Whether the user completed the
     * task in the target is theirs: an update must leave it as it is.
     *
     * @param task the Task with its course
     * @param existing where the copy was last time, or null if none was ever made here
     * @returns the id, and optionally a version, of the remote task written, which the core
     *          hands back as `existing` next time; or `{ held: true }` if the user marked
     *          the copy as not to be updated
     * @throws TargetAuthExpiredError if the target no longer accepts the saved credentials
     * @throws PushError to tell the user why this Task could not be written; anything else
     *         is logged and shown as a failure without a reason
     * @pre `{ held: true }` is only returned if `existing` is not null
     * @post on a returned id, the remote task holds `task` and its anchor; nothing else in
     *       the target has changed
     * @post on `{ held: true }`, nothing in the target has changed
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
