import type { AutoTrack, Plugin } from '@auto-track/server'
import { sourceFactory } from './source'

/**
 * Entry point called by PluginManager after the plugin is loaded.
 *
 * @param app the application
 * @post Canvas can be chosen as the plugin of a SourceProviderInstance
 */
export function onLoad(this: Plugin, app: AutoTrack): void {
    app.registerSourceFactory(this, sourceFactory({ app, plugin: this }))
}
