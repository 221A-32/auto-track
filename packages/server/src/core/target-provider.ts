import type { Task, TargetProviderInstance } from '../generated/prisma/client'

export interface TargetProvider {
    push(task: Task): Promise<void>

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
