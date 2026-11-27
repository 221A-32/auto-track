import type { StudentCourse } from '../../core/task'
import type { Course, Prisma } from '../../generated/prisma/client'
import { CancellableEvent, Event, EventBus } from './bus'

/**
 * Fired before a Course is created, or replaces the Course from the same source with the
 * same identifier. Handlers may modify or replace `dbCourse`; the Course is created or
 * replaced with whatever `dbCourse` holds after all handlers ran.
 * Canceling it skips the creation or replacement.
 */
export class EventCourseCreate extends CancellableEvent {
    stuCourse: StudentCourse
    /** Arguments passed to `prisma.course.create` */
    dbCourse: Prisma.CourseCreateArgs

    constructor(stuCourse: StudentCourse, dbCourse: Prisma.CourseCreateArgs) {
        super("EventCourseCreate")

        this.stuCourse = stuCourse
        this.dbCourse = dbCourse
    }
}

/**
 * Fired after a Course is looked up by id.
 */
export class EventCourseQuery extends Event {
    id: string
    /** The Course found, or null if there is none */
    dbCourse: Course | null

    constructor(id: string, dbCourse: Course | null) {
        super("EventCourseQuery")

        this.id = id
        this.dbCourse = dbCourse
    }
}

/**
 * Fired before a Course is deleted. Canceling it keeps the Course.
 */
export class EventCourseDelete extends CancellableEvent {
    dbCourse: Course

    constructor(dbCourse: Course) {
        super("EventCourseDelete")

        this.dbCourse = dbCourse
    }
}

export const evCourseCreate = new EventBus<EventCourseCreate>()
export const evCourseQuery = new EventBus<EventCourseQuery>()
export const evCourseDelete = new EventBus<EventCourseDelete>()
