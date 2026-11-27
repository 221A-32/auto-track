import { request } from './client'
import type { Course, Task, TaskFilter } from './types'

/**
 * List Tasks via `GET /tasks`.
 *
 * @param filter conditions the Tasks should match; all of them by default
 * @returns the matching Tasks, sorted by due time, earliest first
 */
export function listTasks(filter: TaskFilter = {}): Promise<Task[]> {
    // An empty search box means no filter; the server rejects an empty `q`
    return request("GET", "/tasks", { params: { ...filter, q: filter.q || undefined } })
}

/**
 * List Courses via `GET /courses`.
 *
 * @returns every Course, sorted by name
 */
export function listCourses(): Promise<Course[]> {
    return request("GET", "/courses")
}
