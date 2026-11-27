import { fastify, type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import path from 'path'
import fs from 'fs'
import { unifyDatabaseConfig, type Config } from './config'
import { PrismaClient, type Course, type Prisma, type Task, type Term } from '../generated/prisma/client'
import type { StudentCourse, StudentTask, StudentTerm } from './task'
import { Scheduler } from '../schedule'
import { AssetRouter } from '../api/asset-router'
import { PluginManager } from '../plugins/plugin-manager'
import { lateinit } from '../utils'
import type { Logger } from 'pino'
import pino from 'pino'
import { PrismaPg } from '@prisma/adapter-pg'
import { API_SERVER_OPTIONS, registerRoutes } from '../api'
import { Events } from '../plugins/events'
import { setEventErrorReporter } from '../plugins/events/bus'
import type { Plugin } from '../plugins/plugin'
import { getPluginConfig, savePluginConfig } from '../plugins/configure'
import { ProviderRegistry, type ActiveSource, type ActiveTarget } from './providers'
import type { SourceProviderFactory } from './source-provider'
import type { TargetProviderFactory } from './target-provider'
import { builtinPlugins } from './builtin'
import {
    getSyncSchedule, listSyncRuns, setSyncSchedule, startSync,
    type RunScope, type RunTrigger, type StartedRun, type SyncRun, type SyncSchedule
} from './builtin/sync'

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

    @lateinit private accessor providers!: ProviderRegistry
    /** Settles once the Scheduler has stopped */
    private schedulerRun: Promise<void> | null = null
    private shutdownRun: Promise<void> | null = null

    /**
     * Start the application.
     *
     * Order: load plugins (builtin first), build Fastify and connect the database, fire
     * `evEventServerReady` for plugins to initialize, instantiate enabled providers from the
     * factories plugins registered, restore and start the Scheduler, then listen.
     *
     * @param config listen address, port and database connection
     * @pre called at most once
     * @pre the database described by `config` is reachable
     * @post PrismaClient is connected and attached to the Fastify instance
     * @post every enabled provider instance whose plugin registered a factory is active
     * @post the Scheduler is triggering jobs
     * @post the Fastify instance is listening on `config.listenAddress` and `config.port`
     */
    async runApp(config: Config): Promise<void> {
        this.logger = pino({
            level: config.logLevel,
            ...config.pinoExtraConfig
        })

        setEventErrorReporter((err, event, handlerId) => {
            this.logger.error({ err, event: event.name, handler: handlerId }, `Handler of ${event.name} threw`)
        })

        // Plugins only register handlers and factories in onLoad; nothing else exists yet
        this.providers = new ProviderRegistry(() => this.prisma, () => this.logger)
        // Created before plugins load, so they can register their assets from onLoad
        this.assetRouter = new AssetRouter()
        this.pluginManager = new PluginManager(config.pluginBaseDir, this)

        for (const plugin of builtinPlugins) {
            try {
                await this.pluginManager.loadPluginInstance(plugin)
            } catch (err: unknown) {
                this.logger.error(err, `Failed to load builtin plugin ${plugin.name}`)
            }
        }
        for (const it of fs.readdirSync(config.pluginBaseDir)) {
            try {
                await this.pluginManager.loadPlugin(it)
            } catch (err: unknown) {
                this.logger.error(err, `Failed to load plugin ${it}`)
            }
        }

        await Events.evFastifyPreInit.invoke(new Events.EventFastifyPreInit(config))

        this.fastify = fastify({
            loggerInstance: this.logger as FastifyBaseLogger,
            ...config.fastifyExtraConfig,
            ...API_SERVER_OPTIONS
        })

        this.prisma = new PrismaClient({
            adapter: new PrismaPg(unifyDatabaseConfig(config.database))
        })
        await this.prisma.$connect()

        this.fastify.decorate("prisma", this.prisma)

        registerRoutes(this.fastify)

        await this.fastify.register(fastifyStatic, {
            root: path.resolve(config.frontEndBaseDir),
            serve: true
        })

        await this.fastify.register(this.assetRouter.registerRoutes.bind(this.assetRouter))

        await Events.evFastifyPostInit.invoke(new Events.EventFastifyPostInit(this.fastify, this.prisma, config))

        this.scheduler = new Scheduler(this)

        // Plugins initialize here: read their config, schedule jobs, register factories
        await Events.evEventServerReady.invoke(new Events.EventServerReady(this))

        await this.providers.instantiate()

        await this.scheduler.restoreState()
        this.schedulerRun = this.scheduler.start().catch((err: unknown) => {
            this.logger.error(err, "Scheduler crashed")
        })

        await this.fastify.listen({
            host: config.listenAddress,
            port: config.port
        })
    }

    /**
     * Shut the application down gracefully. Calling it again returns the same Promise.
     *
     * Fires `evServerShutdown`, stops accepting requests, stops the Scheduler and waits for
     * running jobs, closes active providers, then disconnects the database.
     *
     * @pre `runApp` has resolved
     * @post the Fastify instance is closed and no scheduled job is running
     * @post every active provider's `close` has settled
     * @post PrismaClient is disconnected
     */
    shutdown(): Promise<void> {
        this.shutdownRun ??= this.doShutdown()
        return this.shutdownRun
    }

    private async doShutdown(): Promise<void> {
        this.logger.info("Shutting down")

        await Events.evServerShutdown.invoke(new Events.EventServerShutdown(this))

        await this.fastify.close()

        await this.scheduler.stop()
        await this.schedulerRun

        await this.providers.close()

        await this.prisma.$disconnect()

        this.logger.info("Shut down")
    }

    /**
     * Register the SourceProviderFactory of a plugin.
     *
     * @param plugin the plugin providing `factory`
     * @param factory builds a SourceProvider from the config of a SourceProviderInstance
     * @throws Error if `plugin` already registered one, or providers are already instantiated (after `evEventServerReady`)
     * @pre called from the `onLoad` of `plugin` or from an `evEventServerReady` handler
     * @post every enabled SourceProviderInstance of `plugin` is built with `factory` during `runApp`
     */
    registerSourceFactory(plugin: Plugin, factory: SourceProviderFactory): void {
        this.providers.registerSourceFactory(plugin, factory)
    }

    /**
     * Register the TargetProviderFactory of a plugin.
     *
     * @param plugin the plugin providing `factory`
     * @param factory builds a TargetProvider from the config of a TargetProviderInstance
     * @throws Error if `plugin` already registered one, or providers are already instantiated (after `evEventServerReady`)
     * @pre called from the `onLoad` of `plugin` or from an `evEventServerReady` handler
     * @post every enabled TargetProviderInstance of `plugin` is built with `factory` during `runApp`
     */
    registerTargetFactory(plugin: Plugin, factory: TargetProviderFactory): void {
        this.providers.registerTargetFactory(plugin, factory)
    }

    /**
     * @returns the source and target provider slots, which add, change, reload and remove
     *          provider instances at runtime (e.g. from HTTP handlers)
     * @pre `runApp` has resolved
     */
    getProviders(): ProviderRegistry {
        return this.providers
    }

    /**
     * @returns the providers built from enabled SourceProviderInstances
     * @pre `runApp` has resolved
     */
    getActiveSources(): readonly ActiveSource[] {
        return this.providers.sources.list()
    }

    /**
     * @returns the providers built from enabled TargetProviderInstances
     * @pre `runApp` has resolved
     */
    getActiveTargets(): readonly ActiveTarget[] {
        return this.providers.targets.list()
    }

    /**
     * Start a sync run unless one is in progress.
     *
     * @param trigger what started the run
     * @param scope limits the run to one source or one target; a full run if omitted
     * @returns the started run, or null if a run is already in progress
     * @pre `runApp` has resolved
     * @post if the result is not null, no other run can start until its `done` settles
     */
    startRun(trigger: RunTrigger, scope?: RunScope): StartedRun | null {
        return startSync(trigger, scope)
    }

    /**
     * @param limit largest number of runs to return
     * @returns the most recent sync runs, newest first, including one in progress
     */
    listRuns(limit?: number): SyncRun[] {
        return listSyncRuns(limit)
    }

    /**
     * @returns whether runs are started on a schedule, their interval and when the next one starts
     * @pre `runApp` has resolved
     */
    getSchedule(): Promise<SyncSchedule> {
        return getSyncSchedule()
    }

    /**
     * Change when runs are started automatically; see `setSyncSchedule`.
     *
     * @param schedule whether runs are scheduled, and their interval in milliseconds
     * @returns the schedule now in effect
     * @throws RangeError if the interval is out of range
     * @pre `runApp` has resolved
     */
    setSchedule(schedule: Pick<SyncSchedule, "enabled" | "periodMs">): Promise<SyncSchedule> {
        return setSyncSchedule(schedule)
    }

    /**
     * Create a Task, or replace the Task from the same source with the same identifier.
     *
     * Fires `evTaskCreate` before anything is persisted. Handlers may modify or replace the
     * creation arguments; the Task is created or replaced with what they hold after all
     * handlers ran. If a handler cancels it, nothing is persisted.
     *
     * The existing Task is looked up by (`task.source`, `task.identifier`), not by what
     * handlers put into the creation arguments. A replaced Task keeps its id and `createdAt`.
     *
     * @param plugin the Plugin creating the Task, recorded as its creator
     * @param task fields of the Task to create
     * @returns id of the created or replaced Task, or null if `evTaskCreate` was canceled
     * @pre `runApp` has resolved
     * @pre the Course `task.course` and the SourceProviderInstance `task.source` exist
     * @pre handlers keep `id` in the selected fields of the creation arguments
     * @post if the result is not null, the Task from `task.source` with `task.identifier`
     *       holds the final creation arguments
     * @post if the result is null, persisted Tasks are unchanged
     */
    async addTask(plugin: Plugin, task: StudentTask): Promise<string | null> {
        const ev = await Events.evTaskCreate.invoke(new Events.EventTaskCreate(task, {
            data: {
                lastSyncedAt: new Date(),
                createdBy: plugin.name,
                title: task.title,
                brief: task.brief,
                link: task.link,
                due: task.due === null ? null : new Date(task.due),
                done: task.done,
                managed: false,
                type: task.type,
                courseId: task.course,
                sourceId: task.source,
                identifier: task.identifier
            }
        }))
        if (ev.isCanceled()) {
            return null
        }

        const { data, ...rest } = ev.dbTask
        const saved = await this.prisma.task.upsert({
            ...rest,
            where: { sourceId_identifier: { sourceId: task.source, identifier: task.identifier } },
            create: data,
            // Creation data also works as replacement data, except for nested `create` relations
            update: data as Prisma.TaskUncheckedUpdateInput
        })

        return saved.id
    }

    /**
     * Map the source specific identifier of a Task to its id.
     *
     * @param source id of the SourceProviderInstance the Task comes from
     * @param identifier identifier of the Task on `source`
     * @returns id of the Task from `source` with `identifier`, or null if there is none
     * @pre `runApp` has resolved
     * @post persisted Tasks are unchanged
     */
    async resolveTaskId(source: string, identifier: string): Promise<string | null> {
        const found = await this.prisma.task.findUnique({
            where: { sourceId_identifier: { sourceId: source, identifier } },
            select: { id: true }
        })

        return found?.id ?? null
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
     * Create a Course, or replace the Course from the same source with the same identifier.
     *
     * Fires `evCourseCreate` before anything is persisted. Handlers may modify or replace
     * the creation arguments; the Course is created or replaced with what they hold after
     * all handlers ran. If a handler cancels it, nothing is persisted.
     *
     * A Course with both `course.source` and `course.identifier` is looked up by them, not by
     * what handlers put into the creation arguments; a replaced Course keeps its id, its Tasks
     * and `createdAt`. Without them a new Course is created on every call.
     *
     * @param course fields of the Course to create
     * @returns id of the created or replaced Course, or null if `evCourseCreate` was canceled
     * @pre `runApp` has resolved
     * @pre the Term `course.term`, if not null, and the SourceProviderInstance `course.source`, if set, exist
     * @pre `course.source` and `course.identifier` are either both set or both omitted
     * @pre handlers keep `id` in the selected fields of the creation arguments
     * @post if the result is not null, a Course holding the final creation arguments is persisted
     * @post if the result is null, persisted Courses are unchanged
     */
    async addCourse(course: StudentCourse): Promise<string | null> {
        if ((course.source === undefined) !== (course.identifier === undefined)) {
            throw new Error("A Course needs both a source and an identifier, or neither")
        }

        const ev = await Events.evCourseCreate.invoke(new Events.EventCourseCreate(course, {
            data: {
                name: course.name,
                active: course.active,
                termId: course.term,
                sourceId: course.source ?? null,
                identifier: course.identifier ?? null
            }
        }))
        if (ev.isCanceled()) {
            return null
        }

        if (course.source === undefined || course.identifier === undefined) {
            return (await this.prisma.course.create(ev.dbCourse)).id
        }

        const { data, ...rest } = ev.dbCourse
        const saved = await this.prisma.course.upsert({
            ...rest,
            where: { sourceId_identifier: { sourceId: course.source, identifier: course.identifier } },
            create: data,
            // Creation data also works as replacement data, except for nested `create` relations
            update: data as Prisma.CourseUncheckedUpdateInput
        })

        return saved.id
    }

    /**
     * Map the source specific identifier of a Course to its id.
     *
     * @param source id of the SourceProviderInstance the Course comes from
     * @param identifier identifier of the Course on `source`
     * @returns id of the Course from `source` with `identifier`, or null if there is none
     * @pre `runApp` has resolved
     * @post persisted Courses are unchanged
     */
    async resolveCourseId(source: string, identifier: string): Promise<string | null> {
        const found = await this.prisma.course.findUnique({
            where: { sourceId_identifier: { sourceId: source, identifier } },
            select: { id: true }
        })

        return found?.id ?? null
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
     * Get the config of a plugin, creating an empty one if it has none.
     *
     * The result is a plain object, ready to be checked with e.g. `Schema.parse(config)`.
     *
     * @param plugin the plugin whose config to get
     * @returns the persisted config of `plugin`
     * @throws Error if the persisted config is not a JSON object
     * @pre `runApp` has resolved
     * @post a config for `plugin` is persisted; if there was none, it is `{}`
     */
    async getConfig(plugin: Plugin): Promise<Record<string, unknown>> {
        return getPluginConfig(plugin)
    }

    /**
     * Save the config of a plugin, replacing any config it had.
     *
     * @param plugin the plugin whose config to save
     * @param config the new config
     * @pre `runApp` has resolved
     * @post the config of `plugin` is `config`
     * @post `evPluginConfigUpdate` has been handled
     */
    async saveConfig(plugin: Plugin, config: Prisma.InputJsonObject): Promise<void> {
        await savePluginConfig(plugin, config)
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
