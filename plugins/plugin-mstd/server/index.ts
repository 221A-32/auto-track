import type { AutoTrack } from '@auto-track/server'

/**
 * Entry point called by PluginManager after the plugin is loaded.
 *
 * @param app the running application
 * @pre `app.runApp` has resolved
 * @post the Microsoft To Do target is registered to the core and can be chosen as a TargetProviderInstance
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- used once the TODO below is done
export async function onLoad(app: AutoTrack) {
    // TODO Register ToDoTarget once the core exposes a registration API
}
