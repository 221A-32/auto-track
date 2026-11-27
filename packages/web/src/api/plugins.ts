import { request } from './client'
import type { Plugin, PluginConfig } from './types'

function configUrl(name: string): string {
    return `/plugins/${encodeURIComponent(name)}/config`
}

/**
 * List the loaded plugins via `GET /plugins`.
 *
 * @returns every loaded plugin, in load order
 */
export function listPlugins(): Promise<Plugin[]> {
    return request("GET", "/plugins")
}

/**
 * Get the settings of a plugin via `GET /plugins/{name}/config`.
 *
 * @param name package name of the plugin
 * @returns the settings, `{}` if the plugin never saved any
 * @throws ApiError with status 404 if no plugin named `name` is loaded
 */
export function getPluginConfig(name: string): Promise<PluginConfig> {
    return request("GET", configUrl(name))
}

/**
 * Replace the settings of a plugin via `PUT /plugins/{name}/config`.
 *
 * @param name package name of the plugin
 * @param config the new settings
 * @returns the saved settings
 * @throws ApiError with status 404 if no plugin named `name` is loaded
 */
export function setPluginConfig(name: string, config: PluginConfig): Promise<PluginConfig> {
    return request("PUT", configUrl(name), { body: config })
}
