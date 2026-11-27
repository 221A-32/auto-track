import type { FastifyInstance } from 'fastify'
import { EventBus, Event } from './bus'
import type { PrismaClient } from '../../generated/prisma/client'
import type { Config } from '../../core/config'
import type { AutoTrack } from '../../core'

export class EventFastifyPreInit extends Event {
    config: Config

    constructor(config: Config) {
        super("EventFastifyPreInit")

        this.config = config
    }
}

export class EventFastifyPostInit extends Event {
    fastify: FastifyInstance
    prisma: PrismaClient
    config: Config

    constructor(fastify: FastifyInstance, prisma: PrismaClient, config: Config) {
        super("EventFastifyPostInit")

        this.fastify = fastify
        this.prisma = prisma
        this.config = config
    }
}

export class EventServerReady extends Event {
    app: AutoTrack

    constructor(app: AutoTrack) {
        super("EventServerReady")

        this.app = app
    }
}

export const evFastifyPreInit = new EventBus<EventFastifyPreInit>()
export const evFastifyPostInit = new EventBus<EventFastifyPostInit>()
export const evEventServerReady = new EventBus<EventServerReady>()

/**
 * Fired when the application starts shutting down, before the server closes
 * and the scheduler stops.
 */
export class EventServerShutdown extends Event {
    app: AutoTrack

    constructor(app: AutoTrack) {
        super("EventServerShutdown")

        this.app = app
    }
}

export const evServerShutdown = new EventBus<EventServerShutdown>()
