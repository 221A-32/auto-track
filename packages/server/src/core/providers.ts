import type { Logger } from 'pino'
import type { PrismaClient, SourceProviderInstance, TargetProviderInstance } from '../generated/prisma/client'
import type { Plugin } from '../plugins/plugin'
import type { SourceProvider, SourceProviderFactory } from './source-provider'
import type { TargetProvider, TargetProviderFactory } from './target-provider'

/** A SourceProvider built from an enabled SourceProviderInstance */
export interface ActiveSource {
    instance: SourceProviderInstance
    provider: SourceProvider
}

/** A TargetProvider built from an enabled TargetProviderInstance */
export interface ActiveTarget {
    instance: TargetProviderInstance
    provider: TargetProvider
}

/**
 * Keeps the provider factories registered by plugins and the providers built from them.
 *
 * A plugin registers at most one SourceProviderFactory and one TargetProviderFactory;
 * provider instances refer to it by `pluginId`, the plugin name.
 */
export class ProviderRegistry {
    private readonly sourceFactories = new Map<string, SourceProviderFactory>()
    private readonly targetFactories = new Map<string, TargetProviderFactory>()
    private sources: ActiveSource[] = []
    private targets: ActiveTarget[] = []
    private instantiated = false

    /**
     * Register the SourceProviderFactory of a plugin.
     *
     * @param plugin the plugin providing `factory`
     * @param factory builds a SourceProvider from the config of a SourceProviderInstance
     * @throws Error if `plugin` already registered one, or providers are already instantiated
     * @pre called from the `onLoad` of `plugin` or from an `evEventServerReady` handler
     * @post every enabled SourceProviderInstance with `pluginId` `plugin.name` is built with `factory`
     */
    registerSourceFactory(plugin: Plugin, factory: SourceProviderFactory): void {
        this.checkRegistration(plugin, this.sourceFactories, "SourceProviderFactory")
        this.sourceFactories.set(plugin.name, factory)
    }

    /**
     * Register the TargetProviderFactory of a plugin.
     *
     * @param plugin the plugin providing `factory`
     * @param factory builds a TargetProvider from the config of a TargetProviderInstance
     * @throws Error if `plugin` already registered one, or providers are already instantiated
     * @pre called from the `onLoad` of `plugin` or from an `evEventServerReady` handler
     * @post every enabled TargetProviderInstance with `pluginId` `plugin.name` is built with `factory`
     */
    registerTargetFactory(plugin: Plugin, factory: TargetProviderFactory): void {
        this.checkRegistration(plugin, this.targetFactories, "TargetProviderFactory")
        this.targetFactories.set(plugin.name, factory)
    }

    /**
     * Build a provider for every enabled provider instance in the database.
     *
     * An instance whose plugin registered no factory, whose config is not a JSON object,
     * or whose factory throws is logged and skipped.
     *
     * @param prisma connected PrismaClient
     * @param logger receives the skipped instances
     * @pre called at most once, after `evEventServerReady` has been handled
     * @post `getSources` and `getTargets` return the built providers
     */
    async instantiate(prisma: PrismaClient, logger: Logger): Promise<void> {
        if (this.instantiated) {
            throw new Error("Providers are already instantiated")
        }
        this.instantiated = true

        const [ sourceRows, targetRows ] = await Promise.all([
            prisma.sourceProviderInstance.findMany({ where: { enabled: true } }),
            prisma.targetProviderInstance.findMany({ where: { enabled: true } })
        ])

        this.sources = build(sourceRows, this.sourceFactories, "SourceProviderInstance", logger)
            .map(([ instance, provider ]) => ({ instance, provider }))
        this.targets = build(targetRows, this.targetFactories, "TargetProviderInstance", logger)
            .map(([ instance, provider ]) => ({ instance, provider }))

        logger.info(`Instantiated ${this.sources.length} source(s) and ${this.targets.length} target(s)`)
    }

    /** @returns the providers built from enabled SourceProviderInstances */
    getSources(): readonly ActiveSource[] {
        return this.sources
    }

    /** @returns the providers built from enabled TargetProviderInstances */
    getTargets(): readonly ActiveTarget[] {
        return this.targets
    }

    /**
     * Close every built provider that has a `close`, logging failures.
     *
     * @post every built provider's `close` has settled
     * @post `getSources` and `getTargets` return nothing
     */
    async close(logger: Logger): Promise<void> {
        const all = [ ...this.sources, ...this.targets ]
        this.sources = []
        this.targets = []

        const results = await Promise.allSettled(all.map(async it => it.provider.close?.()))
        results.forEach((it, i) => {
            if (it.status === "rejected") {
                logger.error({ err: it.reason, instance: all[i]!.instance.id }, "Failed to close provider")
            }
        })
    }

    private checkRegistration(plugin: Plugin, factories: Map<string, unknown>, what: string): void {
        if (this.instantiated) {
            throw new Error(`Plugin "${plugin.name}" registered a ${what} after providers were instantiated; register it in onLoad or on evEventServerReady`)
        }
        if (factories.has(plugin.name)) {
            throw new Error(`Plugin "${plugin.name}" already registered a ${what}`)
        }
    }
}

function build<Row extends { id: string; pluginId: string; config: unknown }, Provider>(
    rows: Row[],
    factories: Map<string, { create(config: Record<string, unknown>): Provider }>,
    what: string,
    logger: Logger
): [Row, Provider][] {
    const built: [Row, Provider][] = []

    for (const row of rows) {
        const factory = factories.get(row.pluginId)
        if (!factory) {
            logger.warn({ instance: row.id, plugin: row.pluginId }, `${what} skipped: its plugin registered no factory`)
            continue
        }

        const config = row.config
        if (typeof config !== "object" || config === null || Array.isArray(config)) {
            logger.error({ instance: row.id, plugin: row.pluginId }, `${what} skipped: its config is not a JSON object`)
            continue
        }

        try {
            built.push([ row, factory.create(config as Record<string, unknown>) ])
        } catch (e) {
            logger.error({ err: e, instance: row.id, plugin: row.pluginId }, `${what} skipped: its factory threw`)
        }
    }

    return built
}
