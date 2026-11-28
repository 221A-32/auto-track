import { Events, type AutoTrack, type Plugin } from '@auto-track/server'
import { createMsalApp, SignIns } from './auth'
import { registerRoutes } from './routes'
import { targetFactory } from './target'

/**
 * Entry point called by PluginManager after the plugin is loaded.
 *
 * @param app the application
 * @post Microsoft To Do can be chosen as the plugin of a TargetProviderInstance, and the view
 *       of this plugin and the routes it signs in through are served
 */
export function onLoad(this: Plugin, app: AutoTrack): void {
    const log = () => app.getLogger().child({ plugin: this.name })
    const signIns = new SignIns(createMsalApp, err => log().warn({ err }, "Sign-in to Microsoft failed"))

    app.getAssetRouter().registerPlugin(this)
    app.registerTargetFactory(this, targetFactory({ app, plugin: this }))

    Events.evFastifyPostInit.register(({ fastify }) => {
        registerRoutes(fastify, { app, plugin: this, signIns, createMsalApp })
    })

    Events.evServerShutdown.register(() => {
        signIns.close()
    })
}
