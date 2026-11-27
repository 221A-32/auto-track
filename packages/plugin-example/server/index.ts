import { Events, type AutoTrack, type Plugin } from '@auto-track/server'
import { TargetConfig } from './config'
import { Context } from './context'
import { registerRoutes } from './routes'
import { sourceFactory } from './source'
import { targetFactory } from './target'

const HEARTBEAT = "Heartbeat"

/** Runs after every other handler, to count how often each event fired */
const LAST = 1000

/** (Re-)schedule the heartbeat job with the current config */
async function scheduleHeartbeat(ctx: Context): Promise<void> {
    await ctx.app.getScheduler().schedule(ctx.plugin, HEARTBEAT, ctx.config.heartbeatMs, () => {
        ctx.heartbeats++
        ctx.lastHeartbeatAt = new Date()
        ctx.log.info({
            heartbeats: ctx.heartbeats,
            sources: ctx.app.getActiveSources().length,
            targets: ctx.app.getActiveTargets().length
        }, "Example heartbeat")
    })
}

/**
 * Entry point. Only registers handlers and factories; everything that needs the
 * database or the Scheduler happens on `evEventServerReady`.
 */
export function onLoad(this: Plugin, app: AutoTrack): void {
    const ctx = new Context(app, this)

    // Assets under "at:web:baseDir", served at /plugin/assets/<url-encoded plugin name>/<file>
    app.getAssetRouter().registerPlugin(this)

    // Factories can only be registered before instances are instantiated
    app.registerSourceFactory(this, sourceFactory(ctx))
    app.registerTargetFactory(this, targetFactory(ctx))

    // Count every event, on every bus
    for (const bus of Object.values(Events)) {
        if (typeof bus === "object" && "register" in bus) {
            (bus as { register(fn: (ev: { name: string }) => void, priority?: number): number }).register((ev) => {
                ctx.seen[ev.name] = (ctx.seen[ev.name] ?? 0) + 1
            }, LAST)
        }
    }

    // Fastify exists and is not listening yet: the place to add routes
    Events.evFastifyPostInit.register(({ fastify }) => {
        registerRoutes(fastify, ctx)
    })

    Events.evEventServerReady.register(async () => {
        await ctx.loadConfig()
        await scheduleHeartbeat(ctx)
        ctx.log.info({ config: ctx.config }, "Example plugin ready")
    })

    Events.evPluginConfigUpdate.register(async ({ plugin }) => {
        if (plugin.name !== this.name) {
            return
        }

        const before = ctx.config.heartbeatMs
        await ctx.loadConfig()
        if (ctx.config.heartbeatMs !== before) {
            await scheduleHeartbeat(ctx)
        }
    })

    // Runs before the default priority, so other plugins see the changed title
    Events.evTaskCreate.register((ev) => {
        if (ev.stuTask.title.includes("[cancel]")) {
            ev.cancel()
            return
        }

        if (ctx.config.titleSuffix !== "") {
            ev.dbTask.data.title += ctx.config.titleSuffix
        }
    }, 10)

    Events.evTaskDelete.register((ev) => {
        if (ev.dbTask.title.includes("[keep]")) {
            ev.cancel()
        }
    })

    // A rule for every target: asked once per Task before a run publishes, and whenever Tasks are listed
    Events.evTaskFilter.register((ev) => {
        const title = ev.task.title.toLowerCase()
        for (const part of ctx.config.excludeTitles) {
            if (title.includes(part.toLowerCase())) {
                ev.exclude(`Example rule: title contains "${part}"`)
            }
        }
    })

    // A rule for one target only: an example target never receives the types in its `excludeTypes`
    Events.evTaskPush.register((ev) => {
        if (ev.target.instance.pluginId !== this.name) {
            return
        }

        const config = TargetConfig.safeParse(ev.target.instance.config)
        if (config.success && config.data.excludeTypes.includes(ev.task.type)) {
            ev.cancel()
        }
    })

    Events.evServerShutdown.register(() => {
        ctx.log.info({ heartbeats: ctx.heartbeats }, "Example plugin shutting down")
    })
}
