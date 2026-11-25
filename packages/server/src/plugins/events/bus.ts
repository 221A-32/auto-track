import type { MaybeAsync } from '../../utils'

export abstract class CancellableEvent {
    name: string

    constructor(name: string) {
        this.name = name
    }

    abstract cancel(): void
    abstract setCanceled(status: boolean): void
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
}

export class Void {}

/**
 * Interception point of a workflow step that plugins can attach hooks to.
 */
export class EventBus<T extends EventParameter> {
    private nextId = 0
    private handlers: EventHandler<T>[] = []

    /**
     * Add a event handler
     *
     * You should not pass one function into EventBus twice (same or different bus)
     *
     * @param handler event handler function
     * @returns Id of your handler
     */
    register(handler: EventHandlerFn<T>): number {
        const h = Object.assign(handler, { id: this.nextId++ })

        this.handlers.push(h)

        return h.id
    }

    async invoke(param: T): Promise<T> {
        for (const handler of this.handlers) {
            const rtn = handler(param)

            if (rtn instanceof Promise) {
                await rtn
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
