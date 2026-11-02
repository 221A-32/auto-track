import type { FastifyPluginAsync } from 'fastify'

/**
 * Routes for managing source and target provider instances, mounted at `/api/v1/manage`.
 */
export const manageRouets: FastifyPluginAsync = async (fastify) => {
    /**
     * Add a SourceProviderInstance.
     *
     * @pre the request body contains a loaded `providerId`, a `label` and a `config` (TBD)
     * @post a SourceProviderInstance is persisted
     */
    fastify.route({
        method: "POST",
        url: "/addSource",

        handler: () => void 0 // TODO
    })

    /**
     * Add a TargetProviderInstance.
     *
     * @pre the request body contains a loaded `providerId`, a `label` and a `config` (TBD)
     * @post a TargetProviderInstance is persisted
     */
    fastify.route({
        method: "POST",
        url: "/addTarget",

        handler: () => void 0 // TODO
    })

    /**
     * Remove a SourceProviderInstance.
     *
     * @pre the request body contains the id of an existing SourceProviderInstance (TBD)
     * @post the SourceProviderInstance is deleted
     */
    fastify.route({
        method: "POST",
        url: "/removeSource",

        handler: () => void 0 // TODO
    })

    /**
     * Remove a TargetProviderInstance.
     *
     * @pre the request body contains the id of an existing TargetProviderInstance (TBD)
     * @post the TargetProviderInstance is deleted
     */
    fastify.route({
        method: "POST",
        url: "/removeTarget",

        handler: () => void 0 // TODO
    })

    /**
     * Replace the config of a TargetProviderInstance.
     *
     * @pre the request body contains the id of an existing TargetProviderInstance and a `config` (TBD)
     * @post the `config` of the TargetProviderInstance is replaced
     */
    fastify.route({
        method: "POST",
        url: "/setTargetConfig",

        handler: () => void 0 // TODO
    })

    /**
     * Replace the config of a SourceProviderInstance.
     *
     * @pre the request body contains the id of an existing SourceProviderInstance and a `config` (TBD)
     * @post the `config` of the SourceProviderInstance is replaced
     */
    fastify.route({
        method: "POST",
        url: "/setSourceConfig",

        handler: () => void 0 // TODO
    })
}
