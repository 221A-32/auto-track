import type { FastifyInstance } from 'fastify'
import { manageRouets } from './manage'
import { taskRoutes } from './task'

/**
 * Register all HTTP API routes on the Fastify instance.
 *
 * @param fastify Fastify instance of the application
 * @pre PrismaClient is attached to `fastify`
 * @pre `fastify` is not listening yet
 * @post manage routes are mounted at `/api/v1/manage` and task routes at `/api/v1/task`
 */
export function registerRoutes(fastify: FastifyInstance) {
    fastify.register(manageRouets, { prefix: "/api/v1/manage" })
    fastify.register(taskRoutes, { prefix: "/api/v1/task" })
}
