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
    /** Course UUID */
    course: string
    type: TaskType
    /** Source specific identifier */
    identifier: string
}

export interface StudentCourse {
    name: string
    /** Name of the term the Course belongs to, kept as the source gives it, or null if that is not known */
    term: string | null
    active: boolean
    /** UUID of the source the Course comes from; set it together with `identifier` */
    source?: string
    /**
     * Source specific identifier. A Course with `source` and `identifier` is unique:
     * adding it again replaces the existing one instead of creating a duplicate.
     */
    identifier?: string
}
