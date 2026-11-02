import { post } from './client'
import type { Task, TaskFilter } from './types'

/**
 * List Tasks via `POST /api/v1/task/list`.
 *
 * @param filter conditions the Tasks should match
 * @returns the matching Tasks
 * @post Tasks on the server are unchanged
 */
export function listTasks(filter: TaskFilter): Promise<Task[]> {
    return post("/task/list", filter)
}

/**
 * Get a Task via `POST /api/v1/task/get`.
 *
 * @param id id of the Task
 * @returns the Task with `id`
 * @pre a Task with `id` exists
 * @post Tasks on the server are unchanged
 */
export function getTask(id: string): Promise<Task> {
    return post("/task/get", { id })
}

/**
 * Update a Task via `POST /api/v1/task/set`.
 *
 * @param id id of the Task
 * @param fields fields to update
 * @pre a Task with `id` exists
 * @post the Task with `id` is updated on the server
 */
export function setTask(id: string, fields: Task): Promise<void> {
    return post("/task/set", { ...fields, id })
}

/**
 * Add a Task via `POST /api/v1/task/add`.
 *
 * @param task fields of the Task
 * @post a Task is persisted on the server
 */
export function addTask(task: Task): Promise<void> {
    return post("/task/add", task)
}
