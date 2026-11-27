import type { AutoTrack } from '../core'
import type { MaybeAsync } from '../utils'

/**
 * Entry point of a plugin, run once when the plugin is loaded.
 * `this` is bound to the Plugin being loaded (not available in arrow functions).
 *
 * @param app the application
 */
export type PluginOnLoad = MaybeAsync<(this: Plugin, app: AutoTrack) => void>

type PluginInstance = {
    onLoad: PluginOnLoad
} & object

/**
 * A plugin package loaded by PluginManager.
 */
export interface Plugin {
    /** Package name, unique among loaded plugins */
    name: string
    /** Package version */
    version: string
    /** Package author */
    author: string[]
    /** Path of the package directory the plugin was loaded from */
    path: string
    /** Absolute path of the frontend base dir, or null if the plugin has no web config page */
    webBase: string | null
    /** Module exported by the package entry point */
    instance: PluginInstance
}

export const builtinPluginSentinel = {
    "this plugin is": "builtin",
    "this special object is to indicate builtin plugins": "no module instance will be here",
    builtin: true
}

export function defineBuiltinPlugin(plugin: Omit<Plugin, 'instance' | 'webBase' | 'path'> & { onLoad: PluginOnLoad }): Plugin {
    return {
        ...plugin,
        webBase: null,
        path: "<builtin>",
        instance: {
            ...builtinPluginSentinel,
            onLoad: plugin.onLoad
        }
    }
}

export function isBuiltinPlugin(plugin: Plugin) {
    return plugin.path == "<builtin>"
}
