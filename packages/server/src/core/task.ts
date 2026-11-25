import type { TaskType } from '../generated/prisma/enums'

/**
 * Fields of a Task exchanged between plugins and the core.
 */
export interface RawTask {
    /** Title of the Task */
    title: string
    /** Description of task */
    brief: string
    /** External link to task */
    link: string
    /** Timestamp of due time (Absolute UTC TS to avoid timezone issues) */
    due: number
    /** Is completed */
    done: boolean
    /** Source UUID */
    source: string
    /** Course UUID */
    course: string
    type: TaskType
}
