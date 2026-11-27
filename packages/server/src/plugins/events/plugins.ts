import type { Prisma } from '../../generated/prisma/client'
import type { Plugin } from '../plugin'
import { Event, EventBus } from './bus'

/**
 * Fired after the config of a plugin is saved, so the plugin can apply it
 * without a restart.
 */
export class EventPluginConfigUpdate extends Event {
    /** The plugin whose config was saved */
    plugin: Plugin
    /** The saved config */
    config: Prisma.InputJsonObject

    constructor(plugin: Plugin, config: Prisma.InputJsonObject) {
        super("EventPluginConfigUpdate")

        this.plugin = plugin
        this.config = config
    }
}

export const evPluginConfigUpdate = new EventBus<EventPluginConfigUpdate>()
