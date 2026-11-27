import type { StudentCourse } from '../../core/task'
import type { Prisma, SourceCourse } from '../../generated/prisma/client'
import { CancellableEvent, Event, EventBus } from './bus'

/**
 * Fired before a course of a source is created, or replaces the one from the same source
 * with the same identifier. Handlers may modify `dbCourse.data`; the course is created or
 * replaced with whatever it holds after all handlers ran. Which course of the user it is
 * part of is decided by the core and is not theirs to set.
 * Canceling it skips the creation or replacement.
 */
export class EventCourseCreate extends CancellableEvent {
    stuCourse: StudentCourse
    /** Fields the SourceCourse is created or replaced with */
    dbCourse: { data: Prisma.SourceCourseUncheckedCreateWithoutCourseInput }

    constructor(stuCourse: StudentCourse, dbCourse: { data: Prisma.SourceCourseUncheckedCreateWithoutCourseInput }) {
        super("EventCourseCreate")

        this.stuCourse = stuCourse
        this.dbCourse = dbCourse
    }
}

/**
 * Fired after a course of a source is looked up by id.
 */
export class EventCourseQuery extends Event {
    id: string
    /** The SourceCourse found, or null if there is none */
    dbCourse: SourceCourse | null

    constructor(id: string, dbCourse: SourceCourse | null) {
        super("EventCourseQuery")

        this.id = id
        this.dbCourse = dbCourse
    }
}

/**
 * Fired before a course of a source is deleted. Canceling it keeps it.
 */
export class EventCourseDelete extends CancellableEvent {
    dbCourse: SourceCourse

    constructor(dbCourse: SourceCourse) {
        super("EventCourseDelete")

        this.dbCourse = dbCourse
    }
}

export const evCourseCreate = new EventBus<EventCourseCreate>()
export const evCourseQuery = new EventBus<EventCourseQuery>()
export const evCourseDelete = new EventBus<EventCourseDelete>()
