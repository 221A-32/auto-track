import swagger from '@fastify/swagger'
import type { FastifyError, FastifyInstance, FastifyPluginAsync } from 'fastify'
import { ProviderInstanceError, ProviderRejection, type ProviderInstanceErrorReason } from '../core/providers'
import { healthRoutes } from './health'
import { pluginRoutes } from './plugins'
import { providerRoutes } from './providers'
import { runRoutes } from './runs'
import { ApiError, Errors, mkAPIError } from './shared'
import { taskRoutes } from './tasks'

/** Prefix of every API route */
export const API_PREFIX = "/api/v1"

/** Path, below `API_PREFIX`, of the OpenAPI document generated from the route schemas */
export const OPENAPI_PATH = "/openapi.json"

/**
 * Fastify options the API relies on. By default Fastify silently drops properties a schema
 * does not allow; the API rejects such a request instead.
 */
export const API_SERVER_OPTIONS = {
    ajv: {
        customOptions: { removeAdditional: false }
    }
} as const

/** HTTP status and error kind for each reason a provider instance operation fails */
const providerErrors: Record<ProviderInstanceErrorReason, { status: number; code: string }> = {
    not_found: { status: 404, code: Errors.NOT_FOUND },
    no_factory: { status: 400, code: Errors.ILLEGAL_REQUEST },
    invalid_config: { status: 400, code: Errors.ILLEGAL_REQUEST },
    rejected: { status: 422, code: Errors.CONFIG_REJECTED },
    factory_threw: { status: 422, code: Errors.CONFIG_REJECTED }
}

/** Conventions shared by every route, shown at the top of the OpenAPI document */
const API_DESCRIPTION = [
    "The API between the AutoTrack server and its web interface. "
    + "This document is generated from the schemas of the routes in `packages/server/src/api/`.",
    "- Every body is JSON. Timestamps are ISO 8601 strings in UTC.",
    "- The app has no user accounts; access control is left to the deployment.",
    "- Credentials are write-only. The `config` of a source or target is accepted by `POST` and `PATCH` "
    + "and is never part of a response.",
    "- A plugin is identified by its package name. In a path the name is URL-encoded, e.g. `@auto-track%2Fplugin-canvas`.",
    "- Every non-2xx response has the error body `{ error, message, data }`, where `error` is one of "
    + `\`${Object.values(Errors).join("`, `")}\`.`,
    "- Plugins may add routes of their own, which are not part of this document."
].join("\n")

/**
 * The HTTP API, as one Fastify plugin so that its error handling does not leak into the
 * static file and plugin asset routes. The routes act on `getAppInstance()`.
 *
 * Its OpenAPI document is generated from the route schemas by `@fastify/swagger` and
 * served at `OPENAPI_PATH`.
 */
export const apiRoutes: FastifyPluginAsync = async (fastify) => {
    // Registered first, so that it sees every route below
    await fastify.register(swagger, {
        openapi: {
            openapi: "3.1.0",
            info: {
                title: "AutoTrack HTTP API",
                version: "1.0.0",
                description: API_DESCRIPTION
            },
            tags: [
                { name: "Plugins", description: "Loaded plugins and their settings." },
                { name: "Sources", description: "Connected platform accounts (SourceProviderInstance)." },
                { name: "Targets", description: "Connected task lists (TargetProviderInstance)." },
                { name: "Tasks", description: "Items fetched from sources. Read-only; sync is one way." },
                { name: "Courses", description: "The courses items belong to, and what the user decides about them." },
                { name: "Runs", description: "Refresh runs." },
                { name: "System", description: "State of the server itself." }
            ]
        }
    })

    // Every failure answers with the same error body
    fastify.setErrorHandler((err: FastifyError | Error, req, rep) => {
        if (err instanceof ApiError) {
            return rep.code(err.statusCode).send(mkAPIError(err.code, err.message, null))
        }

        if (err instanceof ProviderInstanceError) {
            const { status, code } = providerErrors[err.reason]
            if (err.reason === "rejected" || err.reason === "factory_threw") {
                req.log.warn({ err }, "Plugin rejected a provider instance")
                // The cause comes from plugin code and may quote the config, so it is only passed on
                // when the plugin wrote it for the user
                const reason = err.cause instanceof ProviderRejection ? err.cause.message : "The plugin did not accept these settings."
                return rep.code(status).send(mkAPIError(code, reason, null))
            }

            return rep.code(status).send(mkAPIError(code, err.message, null))
        }

        // Schema validation, malformed JSON, unsupported media type and the like
        const status = "statusCode" in err ? err.statusCode : undefined
        if (status !== undefined && status >= 400 && status < 500) {
            return rep.code(status).send(mkAPIError(Errors.ILLEGAL_REQUEST, err.message, null))
        }

        req.log.error({ err }, "Request failed")
        return rep.code(500).send(mkAPIError(Errors.INTERNAL, "Something went wrong on the server.", null))
    })

    await fastify.register(pluginRoutes())
    await fastify.register(providerRoutes("source"))
    await fastify.register(providerRoutes("target"))
    await fastify.register(taskRoutes())
    await fastify.register(runRoutes())
    await fastify.register(healthRoutes())

    fastify.get(OPENAPI_PATH, { schema: { hide: true } }, () => fastify.swagger())

    // Catches every other API path. A not-found handler would not do: the static file
    // route of the application matches these paths first and answers in its own format.
    fastify.all("/*", { schema: { hide: true } }, (req) => {
        throw ApiError.notFound(`No route ${req.method} ${req.url}.`)
    })
}

/**
 * Register all HTTP API routes on the Fastify instance.
 *
 * @param fastify Fastify instance of the application
 * @pre `fastify` was created with `API_SERVER_OPTIONS`
 * @pre `fastify` is not listening yet
 * @post the API routes are mounted at `/api/v1`, with their OpenAPI document at `/api/v1/openapi.json`
 */
export function registerRoutes(fastify: FastifyInstance) {
    fastify.register(apiRoutes, { prefix: API_PREFIX })
}
