import type { MaybeAsync } from '../../utils'

export abstract class CancellableEvent {
    protected canceled = false
    name: string

    constructor(name: string) {
        this.name = name
    }

    cancel() {
        this.canceled = true
    }

    setCanceled(status: boolean) {
        this.canceled = status
    }

    isCanceled(): boolean {
        return this.canceled
    }
}

export class Event {
    cancel!: never
    setCanceled!: never

    name: string

    constructor(name: string) {
        this.name = name
    }
}

export type EventParameter = Event | CancellableEvent

export type EventHandlerFn<T extends EventParameter> = MaybeAsync<(param: T) => void>

export type EventHandler<T extends EventParameter> = EventHandlerFn<T> & {
    id: number
    /** 0 runs first; larger runs later */
    priority: number
}

export class Void {}

/** Priority of a handler registered without one */
export const DEFAULT_PRIORITY = 100

/** Receives an error thrown by an event handler */
export type EventErrorReporter = (err: unknown, event: EventParameter, handlerId: number) => void

let reportError: EventErrorReporter = (err, event, handlerId) => {
    console.error(`Handler ${handlerId} of ${event.name} threw`, err)
}

/**
 * Set where errors thrown by event handlers of every EventBus are reported.
 * Defaults to `console.error`.
 *
 * @param reporter receives every error a handler throws or rejects with
 * @returns the reporter it replaces
 */
export function setEventErrorReporter(reporter: EventErrorReporter): EventErrorReporter {
    const previous = reportError
    reportError = reporter
    return previous
}

/**
 * Interception point of a workflow step that plugins can attach hooks to.
 */
export class EventBus<T extends EventParameter> {
    private nextId = 0
    /** Sorted by priority, then by registration order */
    private handlers: EventHandler<T>[] = []

    /**
     * Add a event handler
     *
     * You should not pass one function into EventBus twice (same or different bus)
     *
     * @param handler event handler function
     * @param priority 0 runs first, larger runs later; handlers with equal priority
     *        run in registration order
     * @returns Id of your handler
     */
    register(handler: EventHandlerFn<T>, priority: number = DEFAULT_PRIORITY): number {
        const h = Object.assign(handler, { id: this.nextId++, priority })

        const at = this.handlers.findIndex(it => it.priority > priority)
        if (at === -1) {
            this.handlers.push(h)
        } else {
            this.handlers.splice(at, 0, h)
        }

        return h.id
    }

    /**
     * Run every handler in order, waiting for each async handler before the next.
     *
     * A handler that throws or rejects is reported via the reporter set by
     * `setEventErrorReporter`, and the remaining handlers still run.
     *
     * @param param the event passed to every handler
     * @returns `param`, with the changes handlers made to it
     * @post every handler has been called once and has settled
     */
    async invoke(param: T): Promise<T> {
        for (const handler of this.handlers) {
            try {
                const rtn = handler(param)

                if (rtn instanceof Promise) {
                    await rtn
                }
            } catch (e) {
                try {
                    reportError(e, param, handler.id)
                } catch {
                    // A failing reporter must not stop the remaining handlers
                }
            }
        }

        return param
    }

    removeHandler(id: number | EventHandler<T>): void {
        if (typeof (id) == "number") {
            this.handlers = this.handlers.filter(it => it.id != id)
        } else {
            this.handlers = this.handlers.filter(it => it.id != id.id)
        }
    }
}
