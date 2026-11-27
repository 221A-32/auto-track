import * as solid from 'solid-js'
import * as solidWeb from 'solid-js/web'
import { RUNTIME_KEY, type SharedModule } from './shared-modules'

/**
 * Hand the application's Solid runtime to plugin views; see `shared-modules.ts`.
 *
 * @pre called before any plugin view is loaded
 * @post the modules served at the URLs of `SHARED_MODULES` re-export these instances
 */
export function exposeRuntime(): void {
    const modules: Record<SharedModule, object> = {
        "solid-js": solid,
        "solid-js/web": solidWeb
    }

    ;(globalThis as Record<symbol, unknown>)[Symbol.for(RUNTIME_KEY)] = modules
}
