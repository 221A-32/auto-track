import type { AutoTrack } from '@auto-track/server'
import type { ToDoConfig } from './config'
import type { ToDoTask } from './client'

// TODO Replace with the type exported by @auto-track/server once available
type RawTask = Awaited<ReturnType<AutoTrack["getTask"]>>

// Stub Type
// TODO Complete this class/interface/type

/**
 * Result of publishing Tasks to one Microsoft To Do list.
 */
export interface PublishResult {
    /** Number of tasks created */
    created: number
    /** Number of tasks updated */
    updated: number
    /** Ids of the Tasks that failed to publish */
    failed: string[]
}

/**
 * Publishes Tasks to the Microsoft To Do list of one TargetProviderInstance.
 */
export interface ToDoTarget {
    /**
     * Publish Tasks to the configured list.
     *
     * @param config config of the TargetProviderInstance
     * @param tasks Tasks to publish, keyed by Task id
     * @returns how many tasks were created and updated, and which Tasks failed
     * @pre `config` passed `ToDoClient.validate`
     * @post every Task in `tasks` that is not in `failed` has exactly one tagged task in the list
     * @post tasks without an auto-track tag are unchanged
     */
    publish(config: ToDoConfig, tasks: Map<string, RawTask>): Promise<PublishResult>

    /**
     * Convert a Task to a Microsoft To Do task.
     *
     * @param id id of the Task
     * @param task fields of the Task
     * @returns the task representing `task`, tagged with `id`
     */
    toToDoTask(id: string, task: RawTask): ToDoTask
}
