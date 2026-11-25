import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import '@fastify/static'
import path from 'path'
import type { Plugin } from '../../plugins/plugin'
import { checked } from '../../utils/types'
import { apiBaseError, Errors, mkAPIError } from '../shared'

/**
 * Serves web assets provided by plugins over HTTP.
 */
export class AssetRouter {
    private readonly pathMap = new Map<string, string>()

    /**
     * Register the asset routes on the Fastify instance.
     *
     * @param fastify Fastify instance of the application
     * @pre `fastify` is not listening yet
     * @post assets of every plugin registered via `registerPlugin` are served
     */
    registerRoutes(fastify: FastifyInstance, opts: FastifyPluginOptions): void {
        fastify.route({
            url: "/plugin/assets/:id/*",
            method: "GET",
            schema: {
                params: {
                    type: "object",
                    properties: {
                        id: { type: "string" },
                        "*": { type: "string", minLength: 1 }
                    },
                    required: [ "id", "*" ]
                },
                response: {
                    400: apiBaseError(null)
                }
            },
            handler: async function (req, rep) {
                const id: string = checked(req.params).id
                const filePath: string = checked(req.params)["*"]

                if (filePath.split("/").some((it) => {
                    for (let i = 0; i < it.length; i++) {
                        if (it.charAt(i) != ".") {
                            return false
                        }
                    }
                    return true
                })) {
                    return rep.code(400).send(mkAPIError(Errors.ILLEGAL_REQUEST, "'.' is not allowed", null))
                }

                return rep.sendFile(path.join(id, filePath), opts.base)
            }
        })
    }

    /**
     * Register a plugin whose assets should be served.
     *
     * @param plguin plugin providing the assets
     * @pre `plguin` is loaded by PluginManager
     * @post assets of `plguin` are served
     */
    registerPlugin(plugin: Plugin): void {
        if (plugin.webBase) {
            this.pathMap.set(`${plugin.name}/`, plugin.webBase)
        }
    }
}
