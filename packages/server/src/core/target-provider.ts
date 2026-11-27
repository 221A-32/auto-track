import type { Task } from '../generated/prisma/client'

export interface TargetProvider {
    push(task: Task): Promise<void>

    /** Release resources; called once on shutdown */
    close?(): Promise<void> | void
}

export interface TargetProviderFactory {
    create(config: Record<string, unknown>): TargetProvider
}
