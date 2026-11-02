import { post } from './client'
import type { ProviderConfigInput, ProviderInstanceInput } from './types'

/**
 * Add a SourceProviderInstance via `POST /api/v1/manage/addSource`.
 *
 * @param input provider, label and config of the instance
 * @pre `input.providerId` is a loaded plugin
 * @post a SourceProviderInstance is persisted on the server
 */
export function addSource(input: ProviderInstanceInput): Promise<void> {
    return post("/manage/addSource", input)
}

/**
 * Add a TargetProviderInstance via `POST /api/v1/manage/addTarget`.
 *
 * @param input provider, label and config of the instance
 * @pre `input.providerId` is a loaded plugin
 * @post a TargetProviderInstance is persisted on the server
 */
export function addTarget(input: ProviderInstanceInput): Promise<void> {
    return post("/manage/addTarget", input)
}

/**
 * Remove a SourceProviderInstance via `POST /api/v1/manage/removeSource`.
 *
 * @param id id of the instance
 * @pre a SourceProviderInstance with `id` exists
 * @post the SourceProviderInstance is deleted on the server
 */
export function removeSource(id: string): Promise<void> {
    return post("/manage/removeSource", { id })
}

/**
 * Remove a TargetProviderInstance via `POST /api/v1/manage/removeTarget`.
 *
 * @param id id of the instance
 * @pre a TargetProviderInstance with `id` exists
 * @post the TargetProviderInstance is deleted on the server
 */
export function removeTarget(id: string): Promise<void> {
    return post("/manage/removeTarget", { id })
}

/**
 * Replace the config of a SourceProviderInstance via `POST /api/v1/manage/setSourceConfig`.
 *
 * @param input id of the instance and its new config
 * @pre a SourceProviderInstance with `input.id` exists
 * @post the config of the SourceProviderInstance is replaced on the server
 */
export function setSourceConfig(input: ProviderConfigInput): Promise<void> {
    return post("/manage/setSourceConfig", input)
}

/**
 * Replace the config of a TargetProviderInstance via `POST /api/v1/manage/setTargetConfig`.
 *
 * @param input id of the instance and its new config
 * @pre a TargetProviderInstance with `input.id` exists
 * @post the config of the TargetProviderInstance is replaced on the server
 */
export function setTargetConfig(input: ProviderConfigInput): Promise<void> {
    return post("/manage/setTargetConfig", input)
}
