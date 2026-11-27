import { request } from './client'
import type { ProviderInstance, ProviderInstanceCreate, ProviderInstanceUpdate, Run } from './types'

/** Which kind of provider instance an API works on */
export type ProviderKind = "source" | "target"

/**
 * Calls for the sources or the targets of the server. Both kinds have the same routes.
 */
export interface ProviderApi {
    /** The kind this API works on */
    kind: ProviderKind

    /**
     * @returns every instance, oldest first, including disabled ones
     */
    list: () => Promise<ProviderInstance[]>

    /**
     * Add an instance.
     *
     * @returns the added instance
     * @throws ApiError with status 422 if the plugin does not accept `input.config`
     */
    add: (input: ProviderInstanceCreate) => Promise<ProviderInstance>

    /**
     * Change the label, enabled state or config of an instance.
     *
     * @returns the changed instance
     * @throws ApiError with status 404 if there is no instance with `id`,
     *         or 422 if the plugin does not accept `patch.config`
     */
    update: (id: string, patch: ProviderInstanceUpdate) => Promise<ProviderInstance>

    /**
     * Remove an instance. Tasks already created in targets are kept.
     *
     * @throws ApiError with status 404 if there is no instance with `id`
     */
    remove: (id: string) => Promise<void>

    /**
     * Start a run limited to one instance: a source is fetched and then published to every
     * target; a target is published to again without fetching.
     *
     * @returns the started run
     * @throws ApiError with status 409 if a run is in progress or the instance is not active
     */
    run: (id: string) => Promise<Run>
}

function providerApi(kind: ProviderKind): ProviderApi {
    const base = kind === "source" ? "/sources" : "/targets"
    const action = kind === "source" ? "refresh" : "retry"
    const one = (id: string) => `${base}/${encodeURIComponent(id)}`

    return {
        kind,
        list: () => request("GET", base),
        add: input => request("POST", base, { body: input }),
        update: (id, patch) => request("PATCH", one(id), { body: patch }),
        remove: id => request("DELETE", one(id)),
        run: id => request("POST", `${one(id)}/${action}`)
    }
}

/** Calls for `/sources` */
export const sourcesApi = providerApi("source")

/** Calls for `/targets` */
export const targetsApi = providerApi("target")
