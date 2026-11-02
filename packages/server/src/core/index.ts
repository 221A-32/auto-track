import type { FastifyInstance } from 'fastify'
import type { Config } from './config'
import type { PrismaClient } from '../generated/prisma/client'
import type { RawTask } from './task'
import type { Scheduler } from '../schedule'
import type { AssetRouter } from '../api/asset-router'
import type { PluginManager } from '../plugins/plugin-manager'

// Used for attaching prisma to fastify instance
// so that fastify can manage prisma life-cycle
// TODO call fastify.decorate after initialized fastify and prisma
declare module "fastify" {
    interface FastifyInstance {
        prisma: PrismaClient
    }
}

// Stub Type
// TODO Complete this class/interface/type
/**
 * Core of the application. Bootstraps every core component and exposes
 * the API that plugins and other components use to work with Tasks.
 */
export interface AutoTrack {
    /**
     * Start the application.
     *
     * @param config listen address, port and database connection
     * @pre called at most once
     * @pre the database described by `config` is reachable
     * @post PrismaClient is connected and attached to the Fastify instance
     * @post the Fastify instance is listening on `config.listenAddress` and `config.port`
     */
    runApp(config: Config): Promise<void>

    /**
     * Create a Task.
     *
     * @param task fields of the Task to create
     * @pre `runApp` has resolved
     * @post a Task with the fields of `task` is persisted
     */
    addTask(task: RawTask): Promise<void>

    /**
     * Update an existing Task.
     *
     * @param id id of the Task to update
     * @pre `runApp` has resolved
     * @pre a Task with `id` exists
     * @post the Task with `id` is updated
     */
    updateTask(id: string, /* TODO */): Promise<void>

    /**
     * Get a Task by id.
     *
     * @param id id of the Task
     * @returns fields of the Task with `id`
     * @pre `runApp` has resolved
     * @pre a Task with `id` exists
     * @post persisted Tasks are unchanged
     */
    getTask(id: string): Promise<RawTask>

    /**
     * Run one sync of Tasks from source providers to target providers.
     *
     * @pre `runApp` has resolved
     * @post every enabled TargetProviderInstance has received the current Tasks
     */
    sync(): Promise<void>

    /**
     * @returns the Scheduler of the application
     * @pre `runApp` has resolved
     */
    getScheduler(): Scheduler

    /**
     * @returns the AssetRouter of the application
     * @pre `runApp` has resolved
     */
    getAssetRouter(): AssetRouter

    /**
     * @returns the Fastify instance of the application
     * @pre `runApp` has resolved
     */
    getFastify(): FastifyInstance

    /**
     * @returns the PrismaClient of the application
     * @pre `runApp` has resolved
     */
    getPrisma(): PrismaClient

    /**
     * @returns the PluginManager of the application
     * @pre `runApp` has resolved
     */
    getPluginManager(): PluginManager
}
