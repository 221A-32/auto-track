import type { AutoTrack } from '@auto-track/server'
import type { CanvasConfig } from './config'
import type { CanvasAssignment, CanvasCourse } from './client'

// TODO Replace with the type exported by @auto-track/server once available
type RawTask = Awaited<ReturnType<AutoTrack["getTask"]>>

// Stub Type
// TODO Complete this class/interface/type

/**
 * Result of fetching Tasks from one Canvas instance.
 */
export interface FetchResult {
    /** Tasks fetched, keyed by Canvas assignment id */
    tasks: Map<string, RawTask>
    /** Canvas ids of the courses that failed to fetch */
    failed: string[]
}

/**
 * Fetches Tasks from the Canvas instance of one SourceProviderInstance.
 */
export interface CanvasSource {
    /**
     * Fetch the assignments of every active course as Tasks.
     *
     * @param config config of the SourceProviderInstance
     * @returns the fetched Tasks and the courses that failed
     * @pre `config` passed `CanvasClient.validate`
     * @post nothing on Canvas is changed
     * @post every course not in `failed` has all of its assignments with a due time in `tasks`
     */
    fetch(config: CanvasConfig): Promise<FetchResult>

    /**
     * Convert a Canvas assignment to a Task.
     *
     * @param assignment assignment to convert
     * @param course course the assignment belongs to
     * @returns the Task representing `assignment`
     * @pre `assignment.courseId` equals `course.id`
     * @pre `assignment.dueAt` is not null
     */
    toTask(assignment: CanvasAssignment, course: CanvasCourse): RawTask
}
