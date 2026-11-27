import type { Season, TaskType } from '../generated/prisma/enums'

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
    /** Term UUID */
    term: string
    active: boolean
}

export interface StudentTerm {
    year: number
    season: Season
    term: number
    startingAt: Date
    endsAt: Date
}
