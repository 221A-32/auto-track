import type { TaskType } from '../generated/prisma/enums'

/**
 * Fields of a Task exchanged between plugins and the core.
 */
export interface StudentTask {
    /** Title of the Task */
    title: string
    /** Description of task */
    brief: string
    /** External link to task */
    link: string
    /** Timestamp of due time (Absolute UTC TS to avoid timezone issues), or null if the Task has no deadline */
    due: number | null
    /** Is completed */
    done: boolean
    /** Source UUID */
    source: string
    /** UUID of the course of the source the Task belongs to, as `addCourse` returned it */
    course: string
    type: TaskType
    /** What the source itself calls the kind of the Task, e.g. `discussion_topic`, when `type` is coarser */
    sourceType?: string
    /** Source specific identifier */
    identifier: string
}

/**
 * A course as a source reports it, exchanged between plugins and the core.
 */
export interface StudentCourse {
    /** Full name of the course on its source */
    name: string
    /**
     * A short name to suggest for the course, e.g. the short code the source has for it.
     * It only becomes the short name while the user has not set one, and decides which
     * course of the user a new course is put into; see `AutoTrack.addCourse`.
     */
    shortName?: string
    /** Name of the term the Course belongs to, kept as the source gives it, or null if that is not known */
    term: string | null
    /** Whether the course is still running on its source */
    active: boolean
    /** UUID of the source the Course comes from; set it together with `identifier` */
    source?: string
    /**
     * Source specific identifier. A Course with `source` and `identifier` is unique:
     * adding it again replaces the existing one instead of creating a duplicate.
     */
    identifier?: string
}
