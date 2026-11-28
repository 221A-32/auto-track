import { ProviderInstanceError, type AutoTrack } from '@auto-track/server'
import z from 'zod'
import { BuiltinSyncBody, CourseBody, InstanceBody, PluginConfig, TaskBody } from './config'
import type { Context } from './context'
import { ExampleSource } from './source'
import { ExampleTarget } from './target'

type Fastify = ReturnType<AutoTrack["getFastify"]>
type Providers = ReturnType<AutoTrack["getProviders"]>
type Slot = Providers["sources"] | Providers["targets"]

const IdParams = z.object({ id: z.string() })

/** Turns the errors this plugin expects into 4xx responses */
function errorStatus(err: unknown): number | null {
    if (err instanceof ProviderInstanceError) {
        return err.reason === "not_found" ? 404 : 400
    }

    const it = err as { name?: unknown; code?: unknown }
    if (it.name === "ZodError") {
        return 400
    }
    // Prisma: record to update or delete not found / foreign key violated
    if (it.code === "P2025") {
        return 404
    }
    if (it.code === "P2003") {
        return 409
    }

    return null
}

/** Routes to add, change, reload, remove and list instances of one provider kind */
function instanceRoutes(fastify: Fastify, ctx: Context, prefix: string, slot: () => Slot) {
    fastify.get(prefix, async () => slot().list().map(it => it.instance))

    fastify.post(prefix, async (req, rep) => {
        const body = InstanceBody.parse(req.body ?? {})
        const row = await slot().add({
            pluginId: ctx.plugin.name,
            label: body.label ?? "example",
            enabled: body.enabled ?? true,
            config: body.config ?? {}
        })

        return rep.code(201).send(row)
    })

    fastify.patch(`${prefix}/:id`, async (req) => {
        const { id } = IdParams.parse(req.params)
        const body = InstanceBody.parse(req.body ?? {})

        return slot().update(id, {
            ...body.label === undefined ? {} : { label: body.label },
            ...body.enabled === undefined ? {} : { enabled: body.enabled },
            ...body.config === undefined ? {} : { config: body.config }
        })
    })

    fastify.post(`${prefix}/:id/reload`, async (req) => {
        const { id } = IdParams.parse(req.params)
        return slot().reload(id)
    })

    fastify.delete(`${prefix}/:id`, async (req, rep) => {
        const { id } = IdParams.parse(req.params)
        await slot().remove(id)
        return rep.code(204).send()
    })
}

/**
 * Debug routes driving every core feature, mounted at `/api/v1/plugin/example`.
 *
 * @pre called from an `evFastifyPostInit` handler, before Fastify listens
 */
export function registerRoutes(fastify: Fastify, ctx: Context): void {
    const app = ctx.app

    void fastify.register(async (f) => {
        f.setErrorHandler((err, _req, rep) => {
            const status = errorStatus(err)
            if (status === null) {
                return rep.send(err)
            }

            return rep.code(status).send({ error: (err as Error).name, message: (err as Error).message, data: err })
        })

        // Everything this plugin knows, to check the effect of the other routes
        f.get("/state", async () => ({
            config: ctx.config,
            seenEvents: ctx.seen,
            heartbeats: ctx.heartbeats,
            lastHeartbeatAt: ctx.lastHeartbeatAt,
            sources: app.getActiveSources().map(({ instance, provider }) => ({
                instance,
                pulls: provider instanceof ExampleSource ? provider.pulls : null
            })),
            targets: app.getActiveTargets().map(({ instance, provider }) => ({
                instance,
                pushes: provider instanceof ExampleTarget ? provider.pushes : null,
                received: provider instanceof ExampleTarget
                    ? [ ...provider.received ].map(([ remoteId, it ]) => ({ remoteId, ...it }))
                    : null
            })),
            plugins: app.getPluginManager().listPlugins().map(it => ({ name: it.name, version: it.version, path: it.path }))
        }))

        /** The task `remoteId` in the list of the example target `id`, or undefined if there is none */
        const receivedTask = (params: unknown) => {
            const { id, remoteId } = z.object({ id: z.string(), remoteId: z.string() }).parse(params)
            const provider = app.getActiveTargets().find(it => it.instance.id === id)?.provider
            return provider instanceof ExampleTarget ? { list: provider.received, remoteId, task: provider.received.get(remoteId) } : undefined
        }
        const noSuchTask = { error: "NotFound", message: "No such task in an example target", data: null }

        // Delete a task in the list of an example target, as its user would; once its Task
        // changes, the next run finds it gone and creates it again
        f.delete("/targets/:id/received/:remoteId", async (req, rep) => {
            const found = receivedTask(req.params)
            if (!found?.task) {
                return rep.code(404).send(noSuchTask)
            }

            found.list.delete(found.remoteId)
            return { deleted: true }
        })

        // Change a task in the list as its user would: `held` marks it as not to be updated
        // any more, and `anchor: false` removes its anchor, after which it is no longer the
        // copy of its Task and a new one is made next to it
        f.patch("/targets/:id/received/:remoteId", async (req, rep) => {
            const found = receivedTask(req.params)
            if (!found?.task) {
                return rep.code(404).send(noSuchTask)
            }

            const change = z.object({ held: z.boolean().optional(), anchor: z.literal(false).optional() }).parse(req.body)
            found.task.held = change.held ?? found.task.held
            if (change.anchor === false) {
                found.task.anchor = null
            }

            return { remoteId: found.remoteId, ...found.task }
        })

        // Plugin config: getConfig / saveConfig, which fires evPluginConfigUpdate
        f.get("/config", async () => app.getConfig(ctx.plugin))
        f.put("/config", async (req) => {
            const config = PluginConfig.parse(req.body ?? {})
            await ctx.saveConfig(config)
            return ctx.config
        })

        // The builtin Sync plugin applies its config as soon as it is saved
        f.put("/builtin-sync/config", async (req, rep) => {
            const sync = app.getPluginManager().getPlugin("builtin:Sync")
            if (!sync) {
                return rep.code(404).send({ error: "NotFound", message: "builtin:Sync is not loaded", data: null })
            }

            await app.saveConfig(sync, BuiltinSyncBody.parse(req.body))
            return { saved: true }
        })

        instanceRoutes(f, ctx, "/sources", () => app.getProviders().sources)
        instanceRoutes(f, ctx, "/targets", () => app.getProviders().targets)

        // Courses as a source reports them, and Tasks: add returns the id, or null if a handler canceled it
        f.post("/courses", async (req) => {
            const { shortName, ...course } = CourseBody.parse(req.body)
            return { id: await app.addCourse({ ...course, ...shortName === undefined ? {} : { shortName } }) }
        })
        f.get("/courses/:id", async req => app.getSourceCourse(IdParams.parse(req.params).id))
        f.delete("/courses/:id", async req => ({ deleted: await app.deleteSourceCourse(IdParams.parse(req.params).id) }))

        f.post("/tasks", async req => ({ id: await app.addTask(ctx.plugin, TaskBody.parse(req.body)) }))
        f.get("/tasks/resolve", async (req) => {
            const query = z.object({ source: z.string(), identifier: z.string() }).parse(req.query)
            return { id: await app.resolveTaskId(query.source, query.identifier) }
        })
        f.get("/tasks/:id", async req => app.getTask(IdParams.parse(req.params).id))
        f.delete("/tasks/:id", async req => ({ deleted: await app.deleteTask(IdParams.parse(req.params).id) }))
    }, { prefix: "/api/v1/plugin/example" })
}
