import type { Component } from 'solid-js'
import type { request } from '../api/client'

/**
 * Why a plugin view is being shown.
 *
 * - `add`: connect a new instance
 * - `updateCredentials`: renew the credentials of an existing instance
 * - `changeDestination`: pick another destination for an existing target instance
 * - `settings`: edit the settings of the plugin as a whole
 */
export type PluginViewMode = "add" | "updateCredentials" | "changeDestination" | "settings"

/**
 * An existing SourceProviderInstance or TargetProviderInstance, as far as a plugin view may know it.
 * Credentials are never part of it.
 */
export interface PluginInstanceInfo {
    /** Id of the instance */
    id: string
    /** Label shown to the user */
    label: string
    /** What the plugin itself tells about the connection, e.g. its address and account, or null */
    summary: string | null
}

/**
 * What the application gives a plugin view when mounting it.
 */
export interface PluginHost {
    /** Whether the view configures a source, a target, or the plugin itself (then `mode` is `settings`) */
    kind: "source" | "target" | "plugin"
    /** Why the view is shown */
    mode: PluginViewMode
    /** The instance being edited, or null when `mode` is `add` or `settings` */
    instance: PluginInstanceInfo | null
    /**
     * Send a request to the server HTTP API, with `url` relative to `/api/v1`.
     * The view saves the instance itself, e.g. with `POST /sources`, so credentials never
     * pass through the application.
     */
    request: typeof request
    /** Called by the view once the instance is saved; the application then closes the view */
    onDone: () => void
    /** Called by the view when the user backs out; the application then closes the view */
    onCancel: () => void
}

/** Props of the component a plugin view exports */
export interface PluginViewProps {
    /** Services and callbacks provided by the application */
    host: PluginHost
}

/**
 * The module a plugin serves as its web entry point.
 *
 * Its default export is a Solid component. It runs on the Solid runtime of the application,
 * so the plugin must not bundle `solid-js`: it builds with the specifiers of `SHARED_MODULES`
 * (see `shared-modules.ts`) external and rewritten to the URLs given there. Besides the
 * runtime, the view shares the `PluginHost` and the CSS custom properties of
 * `styles/tokens.css` with the application.
 */
export interface PluginViewModule {
    /** The view. The application renders it and disposes it like any of its own components. */
    default: Component<PluginViewProps>
}

/**
 * Fetch the web entry point of a plugin from the server.
 *
 * @param webEntry URL of the module, the `webEntry` of a plugin returned by `GET /plugins`
 * @returns the module, checked to have a component as its default export
 * @throws if the module cannot be fetched or has no function as its default export
 */
export async function loadPluginView(webEntry: string): Promise<PluginViewModule> {
    // The URL is only known at runtime, so the bundler must leave this import alone
    const loaded = await import(/* @vite-ignore */ webEntry) as { default?: unknown }

    if (typeof loaded.default !== "function") {
        throw new Error(`${webEntry} does not export a component as its default export`)
    }

    return loaded as PluginViewModule
}
