import type { FastifyPluginAsync } from 'fastify'
import type { RunScope } from '../core/builtin/sync'
import type { Prisma, SourceProviderInstance, TargetProviderInstance } from '../generated/prisma/client'
import { getAppInstance } from '../main'
import {
    errorSchema, idParamsSchema, listOf, providerInstanceCreateSchema,
    providerInstanceUpdateSchema, runSchema, sourceInstanceSchema, targetInstanceSchema
} from './schemas'
import { startRun } from './runs'
import { ApiError } from './shared'

/** Which kind of provider instance a set of routes manages */
export type ProviderKind = "source" | "target"

interface IdParams {
    id: string
}

interface CreateBody {
    pluginId: string
    label: string
    /** Filled in by the schema default when omitted */
    enabled: boolean
    config: Prisma.InputJsonObject
}

interface UpdateBody {
    label?: string
    enabled?: boolean
    config?: Prisma.InputJsonObject
}

/** Fields shared by SourceProviderInstance and TargetProviderInstance rows */
interface InstanceRow {
    id: string
    pluginId: string
    label: string
    enabled: boolean
    createdAt: Date
    updatedAt: Date
}

/**
 * Routes for sources or targets: `/sources` and `/targets`.
 * Both kinds have the same routes, so one implementation serves either.
 *
 * @param kind which kind these routes manage
 */
export function providerRoutes(kind: ProviderKind): FastifyPluginAsync {
    const app = getAppInstance()
    const base = kind === "source" ? "/sources" : "/targets"
    const name = kind
    const Name = kind === "source" ? "Source" : "Target"
    const tags = [ kind === "source" ? "Sources" : "Targets" ]
    const slot = () => kind === "source" ? app.getProviders().sources : app.getProviders().targets
    const instanceSchema = kind === "source" ? sourceInstanceSchema : targetInstanceSchema

    /** The response body of an instance. `config` holds credentials and is deliberately left out. */
    function toInstance(row: InstanceRow) {
        return {
            id: row.id,
            pluginId: row.pluginId,
            label: row.label,
            enabled: row.enabled,
            active: slot().get(row.id) !== null,
            summary: summaryOf(row.id),
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            ...kind === "source" ? pullState(row as SourceProviderInstance) : pushState(row as TargetProviderInstance)
        }
    }

    /** What the provider of an instance tells about its connection; null if it is not active or tells nothing */
    function summaryOf(id: string): string | null {
        try {
            return slot().get(id)?.provider.describe?.() ?? null
        } catch (err) {
            // Plugin code: a failure here must not take the whole list down
            app.getFastify().log.warn({ err, instance: id }, `Failed to describe a ${name}`)
            return null
        }
    }

    /** The outcome of the last pull, which only a source has */
    function pullState(row: SourceProviderInstance) {
        return {
            status: row.status,
            lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
            lastError: row.lastError
        }
    }

    /** The outcome of the last run that published to it, which only a target has */
    function pushState(row: TargetProviderInstance) {
        return {
            status: row.status,
            lastError: row.lastError
        }
    }

    async function existing(id: string): Promise<InstanceRow> {
        const row = await slot().findInstance(id)
        if (!row) {
            throw ApiError.notFound(`No ${name} with id "${id}".`)
        }

        return row
    }

    return async (fastify) => {
        fastify.get(base, {
            schema: {
                operationId: `list${Name}s`,
                tags,
                summary: `List every ${name}, oldest first, including disabled ones.`,
                response: { 200: listOf(instanceSchema) }
            }
        }, async () => (await slot().listInstances()).map(toInstance))

        fastify.post<{ Body: CreateBody }>(base, {
            schema: {
                operationId: `add${Name}`,
                tags,
                summary: `Add a ${name}.`,
                description: "Answers 422 and saves nothing if the plugin does not accept the config; the message then tells why, if the plugin does.",
                body: providerInstanceCreateSchema,
                response: { 201: instanceSchema, 400: errorSchema, 422: errorSchema }
            }
        }, async (req, rep) => {
            const row = await slot().add(req.body)
            return rep.code(201).send(toInstance(row))
        })

        fastify.get<{ Params: IdParams }>(`${base}/:id`, {
            schema: {
                operationId: `get${Name}`,
                tags,
                summary: `Get a ${name}.`,
                params: idParamsSchema,
                response: { 200: instanceSchema, 404: errorSchema }
            }
        }, async req => toInstance(await existing(req.params.id)))

        fastify.patch<{ Params: IdParams; Body: UpdateBody }>(`${base}/:id`, {
            schema: {
                operationId: `update${Name}`,
                tags,
                summary: `Change the label, enabled state or config of a ${name}.`,
                description: "Omitted fields are kept. The provider is rebuilt with the changed fields. "
                    + "A disabled instance is skipped by runs."
                    + " A new `config` that the plugin accepts sets the status back to `OK`.",
                params: idParamsSchema,
                body: providerInstanceUpdateSchema,
                response: { 200: instanceSchema, 400: errorSchema, 404: errorSchema, 422: errorSchema }
            }
        }, async (req) => {
            const row = await slot().update(req.params.id, req.body)
            if (req.body.config === undefined) {
                return toInstance(row)
            }

            // The plugin accepted new credentials, so what the last run reported no longer holds
            const renewed = { where: { id: row.id }, data: { status: "OK", lastError: null } } as const
            return toInstance(kind === "source"
                ? await app.getPrisma().sourceProviderInstance.update(renewed)
                : await app.getPrisma().targetProviderInstance.update(renewed))
        })

        fastify.delete<{ Params: IdParams }>(`${base}/:id`, {
            schema: {
                operationId: `remove${Name}`,
                tags,
                summary: `Remove a ${name}.`,
                description: kind === "source"
                    ? "Its Tasks are kept, with `sourceId` set to null. Nothing in a target is changed."
                    : "Tasks already created in the target are kept and no longer updated.",
                params: idParamsSchema,
                response: { 204: { type: "null", description: "Removed." }, 404: errorSchema }
            }
        }, async (req, rep) => {
            await slot().remove(req.params.id)
            return rep.code(204).send()
        })

        if (kind === "target") {
            fastify.post<{ Params: IdParams }>(`${base}/:id/forget`, {
                schema: {
                    operationId: "forgetTargetTasks",
                    tags,
                    summary: "Make a target forget which Tasks it has published.",
                    description: "For a target that was pointed to another list. The tasks already in the target stay "
                        + "but are no longer updated, and the next run creates every eligible Task again.",
                    params: idParamsSchema,
                    response: {
                        200: {
                            type: "object",
                            additionalProperties: false,
                            required: [ "forgotten" ],
                            properties: { forgotten: { type: "integer", description: "How many Tasks it had a record of." } }
                        },
                        404: errorSchema
                    }
                }
            }, async (req) => {
                const row = await existing(req.params.id)
                return { forgotten: await app.forgetTargetTasks(row.id) }
            })
        }

        // A source is refreshed, a target is retried; both start a run limited to that instance
        fastify.post<{ Params: IdParams }>(`${base}/:id/${kind === "source" ? "refresh" : "retry"}`, {
            schema: {
                operationId: kind === "source" ? "refreshSource" : "retryTarget",
                tags: [ ...tags, "Runs" ],
                summary: kind === "source"
                    ? "Start a run that fetches this source only, then publishes to every enabled target."
                    : "Start a run that publishes to this target only, without fetching any source.",
                description: "Answers 409 while a run is in progress, and for an instance that is disabled "
                    + "or whose provider could not be built.",
                params: idParamsSchema,
                response: { 202: runSchema, 404: errorSchema, 409: errorSchema }
            }
        }, async (req, rep) => {
            const row = await existing(req.params.id)
            if (slot().get(row.id) === null) {
                throw ApiError.conflict(row.enabled
                    ? `This ${name} could not be set up from its saved settings. Update them and try again.`
                    : `This ${name} is disabled.`)
            }

            const scope: RunScope = kind === "source"
                ? { sourceId: row.id, targetId: null }
                : { sourceId: null, targetId: row.id }

            return rep.code(202).send(startRun(scope))
        })
    }
}
