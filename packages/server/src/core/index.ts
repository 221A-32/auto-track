import { fastify, type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import path from 'path'
import fs from 'fs'
import { unifyDatabaseConfig, type Config } from './config'
import { PrismaClient, type Course, type Task, type Term } from '../generated/prisma/client'
import type { StudentCourse, StudentTask, StudentTerm } from './task'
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
     * Fires `evTaskCreate` before the Task is persisted. Handlers may modify or
     * replace the creation arguments; the Task is created with what they hold after
     * all handlers ran. If a handler cancels it, nothing is persisted.
     *
     * @param plugin the Plugin creating the Task, recorded as its creator
     * @param task fields of the Task to create
     * @returns id of the created Task, or null if `evTaskCreate` was canceled
     * @pre `runApp` has resolved
     * @pre the Course `task.course` and the SourceProviderInstance `task.source` exist
     * @pre handlers keep `id` in the selected fields of the creation arguments
     * @post if the result is not null, a Task created from the final creation arguments is persisted
     * @post if the result is null, no new Task is persisted
     */
    async addTask(plugin: Plugin, task: StudentTask): Promise<string | null> {
        const ev = await Events.evTaskCreate.invoke(new Events.EventTaskCreate(task, {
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
        }))
        if (ev.isCanceled()) {
            return null
        }

        const created = await this.prisma.task.create(ev.dbTask)

        return created.id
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
     * Fires `evTaskQuery` with the result.
     *
     * @param id id of the Task
     * @returns the Task with `id`, or null if there is none
     * @pre `runApp` has resolved
     * @post persisted Tasks are unchanged
     */
    async getTask(id: string): Promise<Task | null> {
        const found = await this.prisma.task.findUnique({ where: { id } })

        await Events.evTaskQuery.invoke(new Events.EventTaskQuery(id, found))

        return found
    }

    /**
     * Delete a Task.
     *
     * Fires `evTaskDelete` before the Task is deleted; if a handler cancels it,
     * the Task is kept.
     *
     * @param id id of the Task to delete
     * @returns true if the Task was deleted, false if `evTaskDelete` was canceled
     * @pre `runApp` has resolved
     * @pre a Task with `id` exists
     * @post if the result is true, no Task with `id` is persisted
     * @post if the result is false, the Task with `id` is unchanged
     */
    async deleteTask(id: string): Promise<boolean> {
        const found = await this.prisma.task.findUniqueOrThrow({ where: { id } })

        const ev = await Events.evTaskDelete.invoke(new Events.EventTaskDelete(found))
        if (ev.isCanceled()) {
            return false
        }

        await this.prisma.task.delete({ where: { id } })
        return true
    }

    /**
     * Create a Course.
     *
     * Fires `evCourseCreate` before the Course is persisted. Handlers may modify or
     * replace the creation arguments; the Course is created with what they hold after
     * all handlers ran. If a handler cancels it, nothing is persisted.
     *
     * @param course fields of the Course to create
     * @returns id of the created Course, or null if `evCourseCreate` was canceled
     * @pre `runApp` has resolved
     * @pre the Term `course.term` exists
     * @pre handlers keep `id` in the selected fields of the creation arguments
     * @post if the result is not null, a Course created from the final creation arguments is persisted
     * @post if the result is null, no new Course is persisted
     */
    async addCourse(course: StudentCourse): Promise<string | null> {
        const ev = await Events.evCourseCreate.invoke(new Events.EventCourseCreate(course, {
            data: {
                name: course.name,
                active: course.active,
                termId: course.term
            }
        }))
        if (ev.isCanceled()) {
            return null
        }

        const created = await this.prisma.course.create(ev.dbCourse)

        return created.id
    }

    /**
     * Get a Course by id.
     *
     * Fires `evCourseQuery` with the result.
     *
     * @param id id of the Course
     * @returns the Course with `id`, or null if there is none
     * @pre `runApp` has resolved
     * @post persisted Courses are unchanged
     */
    async getCourse(id: string): Promise<Course | null> {
        const found = await this.prisma.course.findUnique({ where: { id } })

        await Events.evCourseQuery.invoke(new Events.EventCourseQuery(id, found))

        return found
    }

    /**
     * Delete a Course.
     *
     * Fires `evCourseDelete` before the Course is deleted; if a handler cancels it,
     * the Course is kept.
     *
     * @param id id of the Course to delete
     * @returns true if the Course was deleted, false if `evCourseDelete` was canceled
     * @pre `runApp` has resolved
     * @pre a Course with `id` exists
     * @pre no Task belongs to the Course with `id`
     * @post if the result is true, no Course with `id` is persisted
     * @post if the result is false, the Course with `id` is unchanged
     */
    async deleteCourse(id: string): Promise<boolean> {
        const found = await this.prisma.course.findUniqueOrThrow({ where: { id } })

        const ev = await Events.evCourseDelete.invoke(new Events.EventCourseDelete(found))
        if (ev.isCanceled()) {
            return false
        }

        await this.prisma.course.delete({ where: { id } })
        return true
    }

    /**
     * Create a Term.
     *
     * Fires `evTermCreate` before the Term is persisted. Handlers may modify or
     * replace the creation arguments; the Term is created with what they hold after
     * all handlers ran. If a handler cancels it, nothing is persisted.
     *
     * @param term fields of the Term to create
     * @returns id of the created Term, or null if `evTermCreate` was canceled
     * @pre `runApp` has resolved
     * @pre handlers keep `id` in the selected fields of the creation arguments
     * @post if the result is not null, a Term created from the final creation arguments is persisted
     * @post if the result is null, no new Term is persisted
     */
    async addTerm(term: StudentTerm): Promise<string | null> {
        const ev = await Events.evTermCreate.invoke(new Events.EventTermCreate(term, {
            data: {
                year: term.year,
                season: term.season,
                term: term.term,
                startingAt: term.startingAt,
                endsAt: term.endsAt
            }
        }))
        if (ev.isCanceled()) {
            return null
        }

        const created = await this.prisma.term.create(ev.dbTerm)

        return created.id
    }

    /**
     * Get a Term by id.
     *
     * Fires `evTermQuery` with the result.
     *
     * @param id id of the Term
     * @returns the Term with `id`, or null if there is none
     * @pre `runApp` has resolved
     * @post persisted Terms are unchanged
     */
    async getTerm(id: string): Promise<Term | null> {
        const found = await this.prisma.term.findUnique({ where: { id } })

        await Events.evTermQuery.invoke(new Events.EventTermQuery(id, found))

        return found
    }

    /**
     * Delete a Term.
     *
     * Fires `evTermDelete` before the Term is deleted; if a handler cancels it,
     * the Term is kept.
     *
     * @param id id of the Term to delete
     * @returns true if the Term was deleted, false if `evTermDelete` was canceled
     * @pre `runApp` has resolved
     * @pre a Term with `id` exists
     * @pre no Course belongs to the Term with `id`
     * @post if the result is true, no Term with `id` is persisted
     * @post if the result is false, the Term with `id` is unchanged
     */
    async deleteTerm(id: string): Promise<boolean> {
        const found = await this.prisma.term.findUniqueOrThrow({ where: { id } })

        const ev = await Events.evTermDelete.invoke(new Events.EventTermDelete(found))
        if (ev.isCanceled()) {
            return false
        }

        await this.prisma.term.delete({ where: { id } })
        return true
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
