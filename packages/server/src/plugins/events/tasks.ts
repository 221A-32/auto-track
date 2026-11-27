import type { ActiveTarget } from '../../core/providers'
import type { PushedTask } from '../../core/target-provider'
import type { StudentTask } from '../../core/task'
import type { Prisma, Task } from '../../generated/prisma/client'
import { CancellableEvent, Event, EventBus } from './bus'

/**
 * Fired before a Task is created, or replaces the Task from the same source with the
 * same identifier. Handlers may modify or replace `dbTask`; the Task is created or
 * replaced with whatever `dbTask` holds after all handlers ran.
 * Canceling it skips the creation or replacement.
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

/**
 * Fired before a Task is pushed to one target, once per (Task, target) pair of a sync run.
 *
 * Canceling it keeps the Task from that target only, e.g. for exclusion rules.
 * Handlers may also modify `task`, which is what gets pushed; it is a copy per target,
 * so changes affect neither the database nor other targets.
 */
export class EventTaskPush extends CancellableEvent {
    /** The Task that will be pushed, with the course it belongs to */
    task: PushedTask
    /** The target it will be pushed to */
    target: ActiveTarget

    constructor(task: PushedTask, target: ActiveTarget) {
        super("EventTaskPush")

        this.task = task
        this.target = target
    }
}

export const evTaskPush = new EventBus<EventTaskPush>()

/**
 * Fired to ask whether a Task is excluded from every target, e.g. by a rule of the user.
 * A handler that excludes it calls `exclude` with what to tell the user, such as the name
 * of the rule. An excluded Task is not published; what was published of it earlier stays.
 *
 * It is fired for every Task of a run before anything is published, and whenever Tasks are
 * listed, so a handler must be quick and must not change anything.
 */
export class EventTaskFilter extends Event {
    /** The Task in question, with its course; a copy, so changing it has no effect */
    readonly task: PushedTask
    /** What excludes the Task, in the order handlers said so; empty if nothing does */
    readonly excludedBy: string[] = []

    constructor(task: PushedTask) {
        super("EventTaskFilter")

        this.task = task
    }

    /**
     * Exclude the Task from every target.
     *
     * @param by what excludes it, shown to the user, e.g. the name of a rule
     */
    exclude(by: string): void {
        this.excludedBy.push(by)
    }
}

export const evTaskFilter = new EventBus<EventTaskFilter>()
