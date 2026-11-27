import type { Plugin } from '../../plugins/plugin'
import { builtinSyncPlugin } from './sync'

/** Plugins shipped with the core, loaded before plugins from the plugin directory */
export const builtinPlugins: readonly Plugin[] = [
    builtinSyncPlugin
]
