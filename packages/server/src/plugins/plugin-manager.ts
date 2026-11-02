import type { Plugin } from './plugin'

/**
 * Loads plugin packages and keeps the registry of loaded plugins.
 */
export interface PluginManager {
    /**
     * Load a plugin package and add it to the registry.
     *
     * @param path path of the plugin package directory
     * @returns the loaded plugin
     * @pre `path` points to an npm package directory
     * @pre no plugin with the same package name is loaded
     * @post the returned plugin is available via `getPlugin` and `listPlugins`
     */
    loadPlugin(path: string): Promise<Plugin>

    /**
     * Look up a loaded plugin by name.
     *
     * @param name package name of the plugin
     * @returns the loaded plugin, or null if no plugin with `name` is loaded
     * @post the registry is unchanged
     */
    getPlugin(name: string): Plugin | null

    /**
     * List all loaded plugins.
     *
     * @returns every loaded plugin
     * @post the registry is unchanged
     */
    listPlugins(): Plugin
}
