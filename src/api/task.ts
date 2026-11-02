import type { FastifyPluginAsync } from 'fastify'

/**
 * Routes for reading and writing Tasks, mounted at `/api/v1/task`.
 */
export const taskRoutes: FastifyPluginAsync = async (fastify) => {
    /**
     * List Tasks.
     *
     * @pre the request body contains the filter (TBD)
     * @post responds with the matching Tasks; persisted Tasks are unchanged
     */
    fastify.route({
        method: "POST",
        url: "/list",

        handler: () => void 0 // TODO
    })

    /**
     * Get a Task.
     *
     * @pre the request body contains the id of an existing Task (TBD)
     * @post responds with the Task; persisted Tasks are unchanged
     */
    fastify.route({
        method: "POST",
        url: "/get",

        handler: () => void 0 // TODO
    })

    /**
     * Update a Task.
     *
     * @pre the request body contains the id of an existing Task and the fields to update (TBD)
     * @post the Task is updated
     */
    fastify.route({
        method: "POST",
        url: "/set",

        handler: () => void 0 // TODO
    })

    /**
     * Add a Task.
     *
     * @pre the request body contains the fields of the Task (TBD)
     * @post a Task is persisted
     */
    fastify.route({
        method: "POST",
        url: "/add",

        handler: () => void 0 // TODO
    })
}
