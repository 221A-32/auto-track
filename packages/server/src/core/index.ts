import { fastify, type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import path from 'path'
import fs from 'fs'
import { unifyDatabaseConfig, type Config } from './config'
import { PrismaClient } from '../generated/prisma/client'
import type { RawTask } from './task'
import { Scheduler } from '../schedule'
import { AssetRouter } from '../api/asset-router'
import { PluginManager } from '../plugins/plugin-manager'
import { lateinit } from '../utils'
import type { Logger } from 'pino'
import pino from 'pino'
import { PrismaPg } from '@prisma/adapter-pg'
import { registerRoutes } from '../api'
import { Events } from '../plugins/events'
import type { Plugin } from '../plugins/plugin'

// Used for attaching prisma to fastify instance
// so that fastify can manage prisma life-cycle
declare module "fastify" {
    interface FastifyInstance {
        prisma: PrismaClient
    }
}

/**
 * Core of the application. Bootstraps every core component and exposes
 * the API that plugins and other components use to work with Tasks.
 */
export class AutoTrack {
    @lateinit private accessor fastify!: FastifyInstance
    @lateinit private accessor logger!: Logger
    @lateinit private accessor prisma!: PrismaClient
    @lateinit private accessor pluginManager!: PluginManager
    @lateinit private accessor assetRouter!: AssetRouter
    @lateinit private accessor scheduler!: Scheduler

    /**
     * Start the application.
     *
     * @param config listen address, port and database connection
     * @pre called at most once
     * @pre the database described by `config` is reachable
     * @post PrismaClient is connected and attached to the Fastify instance
     * @post the Fastify instance is listening on `config.listenAddress` and `config.port`
     */
    async runApp(config: Config): Promise<void> {
        this.logger = pino({
            level: config.logLevel,
            ...config.pinoExtraConfig
        })

        this.pluginManager = new PluginManager(config.pluginBaseDir, this)

        fs.readdirSync(config.pluginBaseDir).forEach((it) => {
            try {
                this.pluginManager.loadPlugin(it)
            } catch (err: unknown) {
                this.logger.error(err, `Failed to load plugin ${it}`)
            }
        })

        Events.evFastifyPreInit.invoke(new Events.EventFastifyPreInit(config))

        this.fastify = fastify({
            loggerInstance: this.logger as FastifyBaseLogger,
            ...config.fastifyExtraConfig
        })

        this.prisma = new PrismaClient({
            adapter: new PrismaPg(unifyDatabaseConfig(config.database))
        })

        this.fastify.decorate("prisma", this.prisma)

        registerRoutes(this.fastify)

        await this.fastify.register(fastifyStatic, {
            root: path.resolve(config.frontEndBaseDir),
            serve: true
        })

        this.assetRouter = new AssetRouter()
        await this.fastify.register(this.assetRouter.registerRoutes, {
            base: config.frontEndBaseDir
        })

        Events.evFastifyPostInit.invoke(new Events.EventFastifyPostInit(this.fastify, this.prisma, config))

        this.scheduler = new Scheduler(this)

        Events.evEventServerReady.invoke(new Events.EventServerReady(this))

        await this.fastify.listen({
            host: config.listenAddress,
            port: config.port
        })
    }

    /**
     * Create a Task.
     *
     * @param task fields of the Task to create
     * @pre `runApp` has resolved
     * @post a Task with the fields of `task` is persisted
     */
    async addTask(plugin: Plugin, task: RawTask): Promise<void> {
        await this.prisma.task.create({
            data: {
                lastSyncedAt: new Date(),
                createdBy: plugin.name,
                title: task.title,
                brief: task.brief,
                link: task.link,
                due: new Date(task.due),
                done: task.done,
                managed: false,
                type: task.type,
                courseId: task.course,
                sourceId: task.source
            }
        })
    }

    /**
     * Update an existing Task.
     *
     * @param id id of the Task to update
     * @pre `runApp` has resolved
     * @pre a Task with `id` exists
     * @post the Task with `id` is updated
     */
    async updateTask(id: string /* TODO */): Promise<void> {

    }

    /**
     * Get a Task by id.
     *
     * @param id id of the Task
     * @returns fields of the Task with `id`
     * @pre `runApp` has resolved
     * @pre a Task with `id` exists
     * @post persisted Tasks are unchanged
     */
    async getTask(id: string): Promise<RawTask> {

    }

    /**
     * Run one sync of Tasks from source providers to target providers.
     *
     * @pre `runApp` has resolved
     * @post every enabled TargetProviderInstance has received the current Tasks
     */
    async sync(): Promise<void> {

    }

    /**
     * @returns the Scheduler of the application
     * @pre `runApp` has resolved
     */
    getScheduler(): Scheduler {
        return this.scheduler
    }

    /**
     * @returns the AssetRouter of the application
     * @pre `runApp` has resolved
     */
    getAssetRouter(): AssetRouter {
        return this.assetRouter
    }

    /**
     * @returns the Fastify instance of the application
     * @pre `runApp` has resolved
     */
    getFastify(): FastifyInstance {
        return this.fastify
    }

    /**
     * @returns the PrismaClient of the application
     * @pre `runApp` has resolved
     */
    getPrisma(): PrismaClient {
        return this.prisma
    }

    /**
     * @returns the PluginManager of the application
     * @pre `runApp` has resolved
     */
    getPluginManager(): PluginManager {
        return this.pluginManager
    }
}
