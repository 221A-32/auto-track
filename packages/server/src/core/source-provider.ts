import type { SourceProviderInstance } from '../generated/prisma/client'
import type { StudentTask } from './task'

/**
 * Thrown by `SourceProvider.pullStreaming` when the source no longer accepts the saved
 * credentials, e.g. a session cookie ran out. The source is then shown as expired, with
 * the message of the error, until its credentials are replaced.
 */
export class SourceAuthExpiredError extends Error {
    /**
     * @param message one line that can be shown to the user; must not contain credentials
     */
    constructor(message: string, options?: ErrorOptions) {
        super(message, options)

        this.name = "SourceAuthExpiredError"
    }
}

export interface SourceProvider {
    /**
     * Yield every Task of the source.
     *
     * @throws SourceAuthExpiredError if the source no longer accepts the saved credentials;
     *         anything else if the pull fails for another reason. Either way the Tasks
     *         yielded before are kept and the source is shown as expired or stale.
     */
    pullStreaming(): AsyncGenerator<StudentTask>

    /**
     * The time span the next pull covers, for a source that only reads Tasks due within a
     * window of time. A Task due outside it that a pull does not yield is then not taken
     * to be gone from the source.
     *
     * @returns the span, or null if a pull yields every Task there is
     */
    pullWindow?(): { from: Date; to: Date } | null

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

export interface SourceProviderFactory {
    /**
     * Build the provider of an instance. Called whenever the instance is (re-)activated,
     * including after every restart.
     *
     * @param instance the instance to build; `instance.config` is a JSON object.
     *        When adding or changing an instance it is not persisted yet, but its id is final
     * @throws to reject the instance; nothing is persisted then
     */
    create(instance: SourceProviderInstance): SourceProvider

    /**
     * Check an instance before it is persisted, e.g. that its credentials are accepted.
     * Called when an instance is added, and when it is changed while enabled.
     *
     * @param instance the instance to check, as `create` receives it
     * @throws to reject the instance; nothing is persisted then. Throw a `ProviderRejection`
     *         to tell the user why; the message of any other error is only logged
     */
    validate?(instance: SourceProviderInstance): Promise<void> | void
}
