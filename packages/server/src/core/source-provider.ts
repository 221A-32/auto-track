import type { StudentTask } from './task'

export interface SourceProvider {
    pullStreaming(): AsyncGenerator<StudentTask>

    /** Release resources; called once on shutdown */
    close?(): Promise<void> | void
}

export interface SourceProviderFactory {
    create(config: Record<string, unknown>): SourceProvider
}
