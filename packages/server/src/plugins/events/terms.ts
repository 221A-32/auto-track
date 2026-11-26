import type { StudentTerm } from '../../core/task'
import type { Prisma, Term } from '../../generated/prisma/client'
import { CancellableEvent, Event, EventBus } from './bus'

/**
 * Fired before a Term is persisted. Handlers may modify or replace `dbTerm`;
 * the Term is created with whatever `dbTerm` holds after all handlers ran.
 * Canceling it skips the creation.
 */
export class EventTermCreate extends CancellableEvent {
    stuTerm: StudentTerm
    /** Arguments passed to `prisma.term.create` */
    dbTerm: Prisma.TermCreateArgs

    constructor(stuTerm: StudentTerm, dbTerm: Prisma.TermCreateArgs) {
        super("EventTermCreate")

        this.stuTerm = stuTerm
        this.dbTerm = dbTerm
    }
}

/**
 * Fired after a Term is looked up by id.
 */
export class EventTermQuery extends Event {
    id: string
    /** The Term found, or null if there is none */
    dbTerm: Term | null

    constructor(id: string, dbTerm: Term | null) {
        super("EventTermQuery")

        this.id = id
        this.dbTerm = dbTerm
    }
}

/**
 * Fired before a Term is deleted. Canceling it keeps the Term.
 */
export class EventTermDelete extends CancellableEvent {
    dbTerm: Term

    constructor(dbTerm: Term) {
        super("EventTermDelete")

        this.dbTerm = dbTerm
    }
}

export const evTermCreate = new EventBus<EventTermCreate>()
export const evTermQuery = new EventBus<EventTermQuery>()
export const evTermDelete = new EventBus<EventTermDelete>()
