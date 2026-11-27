import type { FastifyPluginAsync } from 'fastify'
import { getAppInstance } from '../main'
import { errorSchema } from './schemas'
import { ApiError, Errors } from './shared'

/**
 * Route for liveness checks of a deployment: `/health`.
 */
export function healthRoutes(): FastifyPluginAsync {
    return async (fastify) => {
        fastify.get("/health", {
            // Polled every few seconds by the container runtime; not worth a log line each
            logLevel: "warn",
            schema: {
                operationId: "getHealth",
                tags: [ "System" ],
                summary: "Check that the server is up and can reach its database.",
                description: "Meant for container health checks and monitoring. Answers 503 while the database is unreachable.",
                response: {
                    200: {
                        type: "object",
                        additionalProperties: false,
                        required: [ "status" ],
                        properties: {
                            status: { type: "string", enum: [ "ok" ] }
                        }
                    },
                    503: errorSchema
                }
            }
        }, async (req) => {
            try {
                await getAppInstance().getPrisma().$queryRaw`SELECT 1`
            } catch (err: unknown) {
                // The cause may quote the connection string, so it is only logged
                req.log.warn({ err }, "Health check could not reach the database")
                throw new ApiError(503, Errors.INTERNAL, "The database is not reachable.")
            }

            return { status: "ok" as const }
        })
    }
}
