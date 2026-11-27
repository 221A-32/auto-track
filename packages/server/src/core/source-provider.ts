import type { SourceProviderInstance } from '../generated/prisma/client'
import type { StudentTask } from './task'

export interface SourceProvider {
    pullStreaming(): AsyncGenerator<StudentTask>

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
     * @throws to reject the instance; nothing is persisted then
     */
    validate?(instance: SourceProviderInstance): Promise<void> | void
}
