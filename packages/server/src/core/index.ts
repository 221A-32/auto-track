import { fastify, type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import path from 'path'
import fs from 'fs'
import { unifyDatabaseConfig, type Config } from './config'
import { PrismaClient, type Prisma, type SourceCourse, type Task } from '../generated/prisma/client'
import type { StudentCourse, StudentTask } from './task'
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
    listCourses, moveSourceCourse, removeSourceCourse, reportCourse, updateCourse,
    type CoursePatch, type CourseWithSources
} from './courses'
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
    getSchedule(): SyncSchedule {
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
     * @pre the SourceCourse `task.course` and the SourceProviderInstance `task.source` exist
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
                type: task.type,
                sourceType: task.sourceType ?? null,
                sourceCourseId: task.course,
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
     * Make a target forget which Tasks it has published. The tasks in the target stay but are
     * no longer updated, and the next run creates every eligible Task there again, e.g. in a
     * list the target was just pointed to.
     *
     * @param targetId id of the TargetProviderInstance
     * @returns how many records were dropped
     * @pre `runApp` has resolved
     * @post no TaskTarget of the target is persisted; nothing in the target has changed
     */
    async forgetTargetTasks(targetId: string): Promise<number> {
        const { count } = await this.prisma.taskTarget.deleteMany({ where: { targetId } })
        return count
    }

    /**
     * Report a course of a source: create it, or replace the one from the same source with the
     * same identifier.
     *
     * Fires `evCourseCreate` before anything is persisted. Handlers may modify the fields;
     * the course is created or replaced with what they hold after all handlers ran. If a
     * handler cancels it, nothing is persisted.
     *
     * A course with both `course.source` and `course.identifier` is looked up by them; a
     * replaced one keeps its id, its Tasks, `createdAt` and the course of the user it is part
     * of. Without them a new one is created on every call.
     *
     * Every course of a source is part of a course of the user, which holds what the user
     * decides, such as the short name. A new course of a source is put into the course of
     * the user that is not archived and has `course.shortName` as its short name, ignoring
     * case; if there is none, or no short name is suggested, it gets a new one of its own.
     * The suggested short name is only taken while the course of the user has none.
     *
     * @param course fields of the course as the source reports it
     * @returns id of the created or replaced SourceCourse, to be used as `StudentTask.course`,
     *          or null if `evCourseCreate` was canceled
     * @pre `runApp` has resolved
     * @pre the SourceProviderInstance `course.source`, if set, exists
     * @pre `course.source` and `course.identifier` are either both set or both omitted
     * @post if the result is not null, a SourceCourse holding the final fields is persisted
     *       and is part of a Course
     * @post no short name the user has set is changed
     * @post if the result is null, nothing persisted has changed
     */
    async addCourse(course: StudentCourse): Promise<string | null> {
        if ((course.source === undefined) !== (course.identifier === undefined)) {
            throw new Error("A course needs both a source and an identifier, or neither")
        }

        const ev = await Events.evCourseCreate.invoke(new Events.EventCourseCreate(course, {
            data: {
                name: course.name,
                active: course.active,
                term: course.term,
                sourceId: course.source ?? null,
                identifier: course.identifier ?? null
            }
        }))
        if (ev.isCanceled()) {
            return null
        }

        const key = course.source === undefined || course.identifier === undefined
            ? null
            : { sourceId: course.source, identifier: course.identifier }

        return reportCourse(this.prisma, ev.dbCourse.data, key, course.shortName)
    }

    /**
     * Map the source specific identifier of a course to its id.
     *
     * @param source id of the SourceProviderInstance the course comes from
     * @param identifier identifier of the course on `source`
     * @returns id of the SourceCourse from `source` with `identifier`, or null if there is none
     * @pre `runApp` has resolved
     * @post nothing persisted has changed
     */
    async resolveCourseId(source: string, identifier: string): Promise<string | null> {
        const found = await this.prisma.sourceCourse.findUnique({
            where: { sourceId_identifier: { sourceId: source, identifier } },
            select: { id: true }
        })

        return found?.id ?? null
    }

    /**
     * Get a course of a source by id.
     *
     * Fires `evCourseQuery` with the result.
     *
     * @param id id of the SourceCourse, as `addCourse` returned it
     * @returns the SourceCourse with `id`, or null if there is none
     * @pre `runApp` has resolved
     * @post nothing persisted has changed
     */
    async getSourceCourse(id: string): Promise<SourceCourse | null> {
        const found = await this.prisma.sourceCourse.findUnique({ where: { id } })

        await Events.evCourseQuery.invoke(new Events.EventCourseQuery(id, found))

        return found
    }

    /**
     * Delete a course of a source. The course of the user it was part of is deleted with
     * it if nothing else is part of it.
     *
     * Fires `evCourseDelete` before it is deleted; if a handler cancels it, it is kept.
     *
     * @param id id of the SourceCourse to delete
     * @returns true if it was deleted, false if `evCourseDelete` was canceled
     * @pre `runApp` has resolved
     * @pre a SourceCourse with `id` exists
     * @pre no Task belongs to the SourceCourse with `id`
     * @post if the result is true, no SourceCourse with `id` is persisted, and no Course is left without one
     * @post if the result is false, nothing persisted has changed
     */
    async deleteSourceCourse(id: string): Promise<boolean> {
        const found = await this.prisma.sourceCourse.findUniqueOrThrow({ where: { id } })

        const ev = await Events.evCourseDelete.invoke(new Events.EventCourseDelete(found))
        if (ev.isCanceled()) {
            return false
        }

        await removeSourceCourse(this.prisma, found)

        return true
    }

    /**
     * @returns every course of the user with the courses of sources that are part of it,
     *          oldest first
     * @pre `runApp` has resolved
     * @post nothing persisted has changed
     */
    listCourses(): Promise<CourseWithSources[]> {
        return listCourses(this.prisma)
    }

    /**
     * Change what the user decides about a course: its short name, its full name and whether it is archived.
     *
     * @param id id of the Course
     * @param patch the fields to change; omitted fields are kept. A short name of only
     *        spaces counts as none, so that the next pull suggests one again; a full name
     *        of only spaces counts as none, so that the course goes by the name of its source
     * @returns the changed Course with its sources, or null if there is no Course with `id`
     * @pre `runApp` has resolved
     * @post the Course with `id` holds `patch`
     */
    updateCourse(id: string, patch: CoursePatch): Promise<CourseWithSources | null> {
        return updateCourse(this.prisma, id, patch)
    }

    /**
     * Make a course of a source part of another course of the user, which merges two
     * courses, or of a new one of its own, which splits one. Its Tasks move with it.
     * A course of the user that is left without any course of a source is deleted.
     *
     * @param sourceCourseId id of the SourceCourse to move
     * @param courseId id of the Course to move it into, or null for a new one
     * @returns `moved`, or which of the two does not exist; nothing is changed then
     * @pre `runApp` has resolved
     * @post on `moved`, the SourceCourse is part of the Course with `courseId`, or of a
     *       new Course without a short name; no Course is left without a SourceCourse
     */
    moveSourceCourse(sourceCourseId: string, courseId: string | null): Promise<"moved" | "no_source_course" | "no_course"> {
        return moveSourceCourse(this.prisma, sourceCourseId, courseId)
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
