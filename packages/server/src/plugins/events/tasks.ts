import type { StudentTask } from '../../core/task'
import type { Prisma, Task } from '../../generated/prisma/client'
import { CancellableEvent, Event, EventBus } from './bus'

/**
 * Fired before a Task is persisted. Handlers may modify or replace `dbTask`;
 * the Task is created with whatever `dbTask` holds after all handlers ran.
 * Canceling it skips the creation.
 */
export class EventTaskCreate extends CancellableEvent {
    stuTask: StudentTask
    /** Arguments passed to `prisma.task.create` */
    dbTask: Prisma.TaskCreateArgs

    constructor(stuTask: StudentTask, dbTask: Prisma.TaskCreateArgs) {
        super("EventTaskCreate")

        this.stuTask = stuTask
        this.dbTask = dbTask
    }
}

/**
 * Fired after a Task is looked up by id.
 */
export class EventTaskQuery extends Event {
    id: string
    /** The Task found, or null if there is none */
    dbTask: Task | null

    constructor(id: string, dbTask: Task | null) {
        super("EventTaskQuery")

        this.id = id
        this.dbTask = dbTask
    }
}

/**
 * Fired before a Task is deleted. Canceling it keeps the Task.
 */
export class EventTaskDelete extends CancellableEvent {
    dbTask: Task

    constructor(dbTask: Task) {
        super("EventTaskDelete")

        this.dbTask = dbTask
    }
}

export const evTaskCreate = new EventBus<EventTaskCreate>()
export const evTaskQuery = new EventBus<EventTaskQuery>()
export const evTaskDelete = new EventBus<EventTaskDelete>()
