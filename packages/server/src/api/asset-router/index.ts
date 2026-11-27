import type { FastifyInstance } from 'fastify'
import '@fastify/static'
import type { Plugin } from '../../plugins/plugin'
import { checked } from '../../utils/types'
import { apiBaseError, Errors, mkAPIError } from '../shared'

/**
 * Serves web assets provided by plugins over HTTP, at `/plugin/assets/<plugin name>/<file>`.
 * The plugin name is URL-encoded, e.g. `@scope%2Fpkg` for `@scope/pkg`.
 */
export class AssetRouter {
    /** Plugin name -> absolute path of its frontend base dir */
    private readonly pathMap = new Map<string, string>()

    /**
     * Fastify plugin registering the asset routes. An arrow function, so it can be
     * passed to `fastify.register` unbound.
     *
     * @pre `fastify` is not listening yet
     * @post assets of every plugin registered via `registerPlugin`, before or after this, are served
     */
    async registerRoutes(fastify: FastifyInstance): Promise<void> {
        const pathMap = this.pathMap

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
                    400: apiBaseError(null),
                    404: apiBaseError(null)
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

                const base = pathMap.get(id)
                if (!base) {
                    return rep.code(404).send(mkAPIError(Errors.NOT_FOUND, `Plugin "${id}" serves no assets`, null))
                }

                return rep.sendFile(filePath, base)
            }
        })
    }

    /**
     * Register a plugin whose assets should be served. Plugins call this themselves.
     *
     * @param plugin plugin providing the assets
     * @pre `plugin` is loaded by PluginManager
     * @post if `plugin.webBase` is set, the files under it are served
     */
    registerPlugin(plugin: Plugin): void {
        if (plugin.webBase) {
            this.pathMap.set(plugin.name, plugin.webBase)
        }
    }
}
