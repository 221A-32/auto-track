import type { ToDoConfig } from './config'

// Stub Type
// TODO Complete this class/interface/type

/**
 * A task list of the user in Microsoft To Do.
 */
export interface ToDoList {
    /** Graph id of the list */
    id: string
    /** Name shown to the user */
    displayName: string
}

/**
 * A Microsoft To Do task managed by auto-track.
 */
export interface ToDoTask {
    /** Id of the Task it represents, written as the `[at-mstd:<source>/<id>]` tag in the body */
    taskId: string
    /** Title of the task */
    title: string
    /** Body of the task, ending with the tag */
    body: string
    /** Due time of the Task */
    due: Date
    /** Whether the task is marked as completed */
    completed: boolean
}

/**
 * Talks to Microsoft Graph on behalf of one Microsoft To Do TargetProviderInstance.
 */
export interface ToDoClient {
    /**
     * Check that the token cache can still acquire a Graph token.
     *
     * @param config account and token cache to check
     * @returns true if a token was acquired
     * @post `config.tokenCache` may be refreshed; nothing in Microsoft To Do is changed
     */
    validate(config: ToDoConfig): Promise<boolean>

    /**
     * List the task lists of the user.
     *
     * @param config account and token cache of the user
     * @returns every task list of the user
     * @pre `validate(config)` resolves to true
     * @post nothing in Microsoft To Do is changed
     */
    listTaskLists(config: ToDoConfig): Promise<ToDoList[]>

    /**
     * List the tasks in the configured list that carry an auto-track tag.
     *
     * @param config account, token cache and list to search
     * @returns every tagged task in the list, keyed by Task id
     * @pre `validate(config)` resolves to true
     * @post nothing in Microsoft To Do is changed
     */
    listManagedTasks(config: ToDoConfig): Promise<Map<string, ToDoTask>>

    /**
     * Create a task in the configured list, or update the one with the same tag.
     *
     * @param config account, token cache and list to write to
     * @param task task to write
     * @pre `validate(config)` resolves to true
     * @post the list contains exactly one task tagged with `task.taskId`, with the fields of `task`
     */
    putTask(config: ToDoConfig, task: ToDoTask): Promise<void>
}
