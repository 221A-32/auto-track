// Stub Type
// TODO Complete this class/interface/type
/**
 * A plugin package loaded by PluginManager.
 */
export interface Plugin {
    /** Package name, unique among loaded plugins */
    name: string
    /** Package version */
    version: string
    /** Package author */
    author: string
    /** Path of the package directory the plugin was loaded from */
    path: string
    /** Module exported by the package entry point */
    instance: object
}
