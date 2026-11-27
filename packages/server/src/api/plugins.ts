import type { FastifyPluginAsync } from 'fastify'
import type { Prisma } from '../generated/prisma/client'
import { getAppInstance } from '../main'
import { isBuiltinPlugin, type Plugin } from '../plugins/plugin'
import { errorSchema, listOf, pluginConfigSchema, pluginSchema } from './schemas'
import { ApiError } from './shared'

/** Module a plugin with a web base dir must serve as the entry point of its views */
const WEB_ENTRY_FILE = "index.js"

interface NameParams {
    name: string
}

const nameParamsSchema = {
    type: "object",
    required: [ "name" ],
    properties: {
        name: { type: "string", minLength: 1, description: "Package name of the plugin, URL-encoded, e.g. `@auto-track%2Fplugin-canvas`." }
    }
} as const

/**
 * Routes for the loaded plugins and their settings: `/plugins`.
 */
export function pluginRoutes(): FastifyPluginAsync {
    const app = getAppInstance()

    function toPlugin(plugin: Plugin) {
        return {
            name: plugin.name,
            version: plugin.version,
            author: plugin.author,
            builtin: isBuiltinPlugin(plugin),
            source: app.getProviders().sources.hasFactory(plugin.name),
            target: app.getProviders().targets.hasFactory(plugin.name),
            // Same layout as AssetRouter serves: the plugin name is one URL-encoded segment
            webEntry: plugin.webBase ? `/plugin/assets/${encodeURIComponent(plugin.name)}/${WEB_ENTRY_FILE}` : null
        }
    }

    function loadedPlugin(name: string): Plugin {
        const plugin = app.getPluginManager().getPlugin(name)
        if (!plugin) {
            throw ApiError.notFound(`No plugin named "${name}" is loaded.`)
        }

        return plugin
    }

    return async (fastify) => {
        fastify.get("/plugins", {
            schema: {
                operationId: "listPlugins",
                tags: [ "Plugins" ],
                summary: "List the loaded plugins, in load order.",
                response: { 200: listOf(pluginSchema) }
            }
        }, () => app.getPluginManager().listPlugins().map(toPlugin))

        fastify.get<{ Params: NameParams }>("/plugins/:name/config", {
            schema: {
                operationId: "getPluginConfig",
                tags: [ "Plugins" ],
                summary: "Get the settings of a plugin.",
                description: "Settings of the plugin as a whole, such as the refresh interval of `builtin:Sync`. "
                    + "Plugins must not keep credentials here; those belong in the `config` of a source or target. "
                    + "A plugin that has never saved settings has `{}`.",
                params: nameParamsSchema,
                response: { 200: pluginConfigSchema, 404: errorSchema }
            }
        }, req => app.getConfig(loadedPlugin(req.params.name)))

        fastify.put<{ Params: NameParams; Body: Prisma.InputJsonObject }>("/plugins/:name/config", {
            schema: {
                operationId: "setPluginConfig",
                tags: [ "Plugins" ],
                summary: "Replace the settings of a plugin.",
                description: "The plugin is notified and applies the settings without a restart.",
                params: nameParamsSchema,
                body: pluginConfigSchema,
                response: { 200: pluginConfigSchema, 400: errorSchema, 404: errorSchema }
            }
        }, async (req) => {
            await app.saveConfig(loadedPlugin(req.params.name), req.body)
            return req.body
        })
    }
}
