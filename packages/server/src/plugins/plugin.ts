import type { AutoTrack } from '../core'

type PluginInstance = {
    onLoad: (app: AutoTrack) => (Promise<void> | void)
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
