import { request } from './client'
import type { Course, CourseUpdate, Task, TaskFilter } from './types'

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
 * @returns every course, oldest first, with the courses of sources that are part of it
 */
export function listCourses(): Promise<Course[]> {
    return request("GET", "/courses")
}

/**
 * Change the short name of a course or archive it via `PATCH /courses/{id}`.
 *
 * @returns the changed course
 * @throws ApiError with status 404 if there is no course with `id`
 */
export function updateCourse(id: string, patch: CourseUpdate): Promise<Course> {
    return request("PATCH", `/courses/${encodeURIComponent(id)}`, { body: patch })
}

/**
 * Make a course of a source part of another course, which merges the two, or of a new one of
 * its own, which splits one, via `PATCH /source-courses/{id}`.
 *
 * @param sourceCourseId id of the course of a source to move
 * @param courseId id of the course to move it into, or null for a new one
 * @returns every course after the move
 * @throws ApiError with status 404 if either does not exist
 */
export function moveSourceCourse(sourceCourseId: string, courseId: string | null): Promise<Course[]> {
    return request("PATCH", `/source-courses/${encodeURIComponent(sourceCourseId)}`, { body: { courseId } })
}

/**
 * @returns what to call a course: its short name, or else its full name on the first source that has it
 */
export function courseLabel(course: Pick<Course, "shortName" | "sources">): string {
    return course.shortName ?? course.sources[0]?.name ?? "Unnamed course"
}
