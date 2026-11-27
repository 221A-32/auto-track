import type { Prisma } from '../generated/prisma/client'
import { getAppInstance } from '../main'
import type { Plugin } from './plugin'
import { Events } from './events'

/**
 * Get the config of a plugin, creating an empty one if it has none.
 *
 * The result is a plain object, ready to be checked with e.g. `Schema.parse(config)`.
 *
 * @param plugin the plugin whose config to get
 * @returns the persisted config of `plugin`
 * @throws Error if the persisted config is not a JSON object
 * @post a PluginInstance with id `plugin.name` is persisted;
 *       if there was none, its config is `{}`
 */
export async function getPluginConfig(plugin: Plugin): Promise<Record<string, unknown>> {
    const prisma = getAppInstance().getPrisma()
    const instance = await prisma.pluginInstance.upsert({
        where: { id: plugin.name },
        create: { id: plugin.name, config: {} },
        update: {},
        select: { config: true }
    })

    const config = instance.config
    if (typeof config !== "object" || config === null || Array.isArray(config)) {
        throw new Error(`Config of plugin "${plugin.name}" is not a JSON object`)
    }

    return config
}

/**
 * Save the config of a plugin, replacing any config it had.
 *
 * @param plugin the plugin whose config to save
 * @param config the new config
 * @post the PluginInstance with id `plugin.name` is persisted with `config`
 * @post `evPluginConfigUpdate` has been handled
 */
export async function savePluginConfig(plugin: Plugin, config: Prisma.InputJsonObject): Promise<void> {
    const prisma = getAppInstance().getPrisma()

    await prisma.pluginInstance.upsert({
        where: { id: plugin.name },
        create: { id: plugin.name, config },
        update: { config }
    })

    await Events.evPluginConfigUpdate.invoke(new Events.EventPluginConfigUpdate(plugin, config))
}
