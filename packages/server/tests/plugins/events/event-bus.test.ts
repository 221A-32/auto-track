import { describe, expect, it, vi } from 'vitest'
import { Event, type EventHandler, EventBus, setEventErrorReporter } from '../../../src/plugins/events/bus'

class TestEvent extends Event {
    log: string[] = []

    constructor() {
        super("TestEvent")
    }
}

/** Resolves after the current macrotask, so pending microtasks get a chance to run */
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

describe("EventBus.register", () => {
    it("returns a distinct id for each registration", () => {
        const bus = new EventBus<TestEvent>()

        const ids = [ bus.register(vi.fn()), bus.register(vi.fn()), bus.register(vi.fn()) ]

        expect(new Set(ids).size).toBe(3)
    })

    it("keeps ids independent between buses", () => {
        const a = new EventBus<TestEvent>()
        const b = new EventBus<TestEvent>()

        expect(a.register(vi.fn())).toBe(b.register(vi.fn()))
    })
})

describe("EventBus.invoke", () => {
    it("resolves to the same event object when no handler is registered", async () => {
        const bus = new EventBus<TestEvent>()
        const event = new TestEvent()

        await expect(bus.invoke(event)).resolves.toBe(event)
    })

    it("passes the event to every handler", async () => {
        const bus = new EventBus<TestEvent>()
        const first = vi.fn()
        const second = vi.fn()
        bus.register(first)
        bus.register(second)
        const event = new TestEvent()

        await bus.invoke(event)

        expect(first).toHaveBeenCalledExactlyOnceWith(event)
        expect(second).toHaveBeenCalledExactlyOnceWith(event)
    })

    it("calls handlers in registration order", async () => {
        const bus = new EventBus<TestEvent>()
        bus.register((it) => {
            it.log.push("a")
        })
        bus.register((it) => {
            it.log.push("b")
        })
        bus.register((it) => {
            it.log.push("c")
        })

        const event = await bus.invoke(new TestEvent())

        expect(event.log).toEqual([ "a", "b", "c" ])
    })

    it("returns the event with changes made by handlers", async () => {
        const bus = new EventBus<TestEvent>()
        bus.register((it) => {
            it.name = "changed"
        })

        const event = await bus.invoke(new TestEvent())

        expect(event.name).toBe("changed")
    })

    it("waits for an async handler before calling the next one", async () => {
        const bus = new EventBus<TestEvent>()
        bus.register(async (it) => {
            it.log.push("slow:start")
            await tick()
            it.log.push("slow:end")
        })
        bus.register((it) => {
            it.log.push("next")
        })

        const event = await bus.invoke(new TestEvent())

        expect(event.log).toEqual([ "slow:start", "slow:end", "next" ])
    })

    it("does not resolve until every async handler has resolved", async () => {
        const bus = new EventBus<TestEvent>()
        let release!: () => void
        bus.register(() => new Promise<void>((resolve) => {
            release = resolve
        }))
        let settled = false

        const pending = bus.invoke(new TestEvent()).then(() => {
            settled = true
        })
        await tick()
        expect(settled).toBe(false)

        release()
        await pending
        expect(settled).toBe(true)
    })

    it("reports a sync handler's error and still calls later handlers", async () => {
        const reporter = vi.fn()
        const previous = setEventErrorReporter(reporter)
        try {
            const bus = new EventBus<TestEvent>()
            const later = vi.fn()
            const error = new Error("boom")
            const id = bus.register(() => {
                throw error
            })
            bus.register(later)
            const event = new TestEvent()

            await expect(bus.invoke(event)).resolves.toBe(event)
            expect(reporter).toHaveBeenCalledExactlyOnceWith(error, event, id)
            expect(later).toHaveBeenCalledOnce()
        } finally {
            setEventErrorReporter(previous)
        }
    })

    it("reports an async handler's rejection and still calls later handlers", async () => {
        const reporter = vi.fn()
        const previous = setEventErrorReporter(reporter)
        try {
            const bus = new EventBus<TestEvent>()
            const later = vi.fn()
            const error = new Error("boom")
            const id = bus.register(async () => {
                throw error
            })
            bus.register(later)
            const event = new TestEvent()

            await expect(bus.invoke(event)).resolves.toBe(event)
            expect(reporter).toHaveBeenCalledExactlyOnceWith(error, event, id)
            expect(later).toHaveBeenCalledOnce()
        } finally {
            setEventErrorReporter(previous)
        }
    })

    it("still calls later handlers when the reporter throws", async () => {
        const previous = setEventErrorReporter(() => {
            throw new Error("reporter")
        })
        try {
            const bus = new EventBus<TestEvent>()
            const later = vi.fn()
            bus.register(() => {
                throw new Error("boom")
            })
            bus.register(later)

            await bus.invoke(new TestEvent())
            expect(later).toHaveBeenCalledOnce()
        } finally {
            setEventErrorReporter(previous)
        }
    })

    it("can be invoked repeatedly", async () => {
        const bus = new EventBus<TestEvent>()
        const handler = vi.fn()
        bus.register(handler)

        await bus.invoke(new TestEvent())
        await bus.invoke(new TestEvent())

        expect(handler).toHaveBeenCalledTimes(2)
    })
})

describe("EventBus.removeHandler", () => {
    it("removes only the handler with the given id", async () => {
        const bus = new EventBus<TestEvent>()
        const kept1 = vi.fn()
        const removed = vi.fn()
        const kept2 = vi.fn()
        bus.register(kept1)
        const id = bus.register(removed)
        bus.register(kept2)

        bus.removeHandler(id)
        await bus.invoke(new TestEvent())

        expect(removed).not.toHaveBeenCalled()
        expect(kept1).toHaveBeenCalledOnce()
        expect(kept2).toHaveBeenCalledOnce()
    })

    it("removes only the given handler when passed the handler itself", async () => {
        const bus = new EventBus<TestEvent>()
        const kept = vi.fn()
        const removed = vi.fn()
        bus.register(kept)
        bus.register(removed)

        bus.removeHandler(removed as unknown as EventHandler<TestEvent>)
        await bus.invoke(new TestEvent())

        expect(removed).not.toHaveBeenCalled()
        expect(kept).toHaveBeenCalledOnce()
    })

    it("ignores an id that was never registered", async () => {
        const bus = new EventBus<TestEvent>()
        const handler = vi.fn()
        const id = bus.register(handler)

        bus.removeHandler(id + 100)
        await bus.invoke(new TestEvent())

        expect(handler).toHaveBeenCalledOnce()
    })
})
