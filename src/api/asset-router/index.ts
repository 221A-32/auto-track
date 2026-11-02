import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import type { Plugin } from '../../plugins/plugin'

// Stub Type
// TODO Complete this class/interface/type
/**
 * Serves web assets provided by plugins over HTTP.
 */
export interface AssetRouter {
    /**
     * Register the asset routes on the Fastify instance.
     *
     * @param fastify Fastify instance of the application
     * @param config options passed when registering this router as a Fastify plugin
     * @pre `fastify` is not listening yet
     * @post assets of every plugin registered via `registerPlugin` are served
     */
    registerRoutes(fastify: FastifyInstance, config: FastifyPluginOptions): Promise<void>

    /**
     * Register a plugin whose assets should be served.
     *
     * @param plguin plugin providing the assets
     * @pre `plguin` is loaded by PluginManager
     * @post assets of `plguin` are served
     */
    registerPlugin(plguin: Plugin): void
}
