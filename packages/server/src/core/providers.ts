import type { Logger } from 'pino'
import type { Prisma, PrismaClient, SourceProviderInstance, TargetProviderInstance } from '../generated/prisma/client'
import type { Plugin } from '../plugins/plugin'
import { uuidv7 } from '../utils'
import type { SourceProvider, SourceProviderFactory } from './source-provider'
import type { TargetProvider, TargetProviderFactory } from './target-provider'

/** A provider built from an enabled provider instance */
export interface ActiveProvider<Row, Provider> {
    instance: Row
    provider: Provider
}

/** A SourceProvider built from an enabled SourceProviderInstance */
export type ActiveSource = ActiveProvider<SourceProviderInstance, SourceProvider>

/** A TargetProvider built from an enabled TargetProviderInstance */
export type ActiveTarget = ActiveProvider<TargetProviderInstance, TargetProvider>

/** Fields of a new provider instance */
export interface ProviderInstanceFields {
    /** Name of the plugin whose factory builds the instance */
    pluginId: string
    label: string
    enabled: boolean
    /** Passed to the factory */
    config: Prisma.InputJsonObject
}

/** Fields of a provider instance that can be changed; omitted fields are kept */
export type ProviderInstancePatch = Partial<Omit<ProviderInstanceFields, "pluginId">>

/**
 * Why a provider instance operation failed:
 * - `not_found`: no instance with the given id
 * - `no_factory`: the instance's plugin registered no factory of this kind
 * - `invalid_config`: the config is not a JSON object
 * - `rejected`: the factory's `validate` threw, e.g. the credentials were not accepted;
 *   if it threw a `ProviderRejection`, that is the `cause` and its message is meant for the user
 * - `factory_threw`: the factory's `create` threw
 */
export type ProviderInstanceErrorReason = "not_found" | "no_factory" | "invalid_config" | "rejected" | "factory_threw"

/**
 * Thrown when a provider instance cannot be found or built. Nothing is persisted
 * and the active providers are unchanged when it is thrown.
 */
export class ProviderInstanceError extends Error {
    readonly reason: ProviderInstanceErrorReason

    constructor(reason: ProviderInstanceErrorReason, message: string, options?: ErrorOptions) {
        super(message, options)

        this.name = "ProviderInstanceError"
        this.reason = reason
    }
}

/**
 * Thrown by a factory's `validate` or `create` to reject an instance with a reason for the
 * user, e.g. "Canvas did not accept these cookies." Unlike any other error a factory throws,
 * whose message may quote the config and is therefore only logged, the message of this one
 * is shown to the user as it is.
 */
export class ProviderRejection extends Error {
    /**
     * @param message one line that can be shown to the user; must not contain credentials
     */
    constructor(message: string, options?: ErrorOptions) {
        super(message, options)

        this.name = "ProviderRejection"
    }
}

/**
 * What a config the plugin accepted does to the outcome of the last run: whatever that run
 * reported, e.g. that a sign-in ran out, was about the config that is now replaced.
 */
const RENEWED = { status: "OK", lastError: null } as const

/** Shape shared by SourceProviderInstance and TargetProviderInstance */
interface InstanceRow {
    id: string
    createdAt: Date
    updatedAt: Date
    pluginId: string
    label: string
    enabled: boolean
    config: Prisma.JsonValue
}

/** Database access for one kind of provider instance */
interface InstanceTable<Row extends InstanceRow> {
    find(id: string): Promise<Row | null>
    /** Every instance, oldest first */
    findAll(): Promise<Row[]>
    findEnabled(): Promise<Row[]>
    create(fields: ProviderInstanceFields & { id: string }): Promise<Row>
    update(id: string, patch: ProviderInstancePatch & Partial<typeof RENEWED>): Promise<Row>
    delete(id: string): Promise<void>
}

interface Factory<Row, Provider> {
    create(instance: Row): Provider
    validate?(instance: Row): Promise<void> | void
}

interface Closable {
    close?(): Promise<void> | void
}

/**
 * The factories and active providers of one kind (sources or targets), and the
 * operations to add, change, reload and remove instances of that kind at runtime.
 *
 * Operations on instances run one at a time, in call order. An operation validates and builds
 * the new provider before it writes anything, so a failing factory leaves both the database
 * and the active providers unchanged; to make that possible, a new instance's id is generated
 * here rather than by the database. A replaced or removed provider is closed after it stops
 * being active; a sync run that already took it keeps using it until the run finishes.
 */
export class ProviderSlot<Row extends InstanceRow, Provider extends Closable> {
    private readonly kind: string
    private readonly table: InstanceTable<Row>
    private readonly logger: () => Logger
    private readonly factories = new Map<string, Factory<Row, Provider>>()
    private readonly active = new Map<string, ActiveProvider<Row, Provider>>()
    private queue: Promise<unknown> = Promise.resolve()
    private instantiated = false

    /**
     * @param kind name used in messages, e.g. "SourceProviderInstance"
     * @param table database access for this kind
     * @param logger receives failures that are not thrown to a caller
     */
    constructor(kind: string, table: InstanceTable<Row>, logger: () => Logger) {
        this.kind = kind
        this.table = table
        this.logger = logger
    }

    /**
     * Register the factory of a plugin for this kind.
     *
     * @throws Error if `plugin` already registered one, or instances are already instantiated
     * @pre called from the `onLoad` of `plugin` or from an `evEventServerReady` handler
     * @post every enabled instance with `pluginId` `plugin.name` is built with `factory`
     */
    registerFactory(plugin: Plugin, factory: Factory<Row, Provider>): void {
        if (this.instantiated) {
            throw new Error(`Plugin "${plugin.name}" registered a ${this.kind} factory after instances were instantiated; register it in onLoad or on evEventServerReady`)
        }
        if (this.factories.has(plugin.name)) {
            throw new Error(`Plugin "${plugin.name}" already registered a ${this.kind} factory`)
        }

        this.factories.set(plugin.name, factory)
    }

    /** @returns whether the plugin named `pluginId` registered a factory of this kind */
    hasFactory(pluginId: string): boolean {
        return this.factories.has(pluginId)
    }

    /**
     * @returns every persisted instance of this kind, oldest first, including disabled ones
     * @post persisted instances and active providers are unchanged
     */
    listInstances(): Promise<Row[]> {
        return this.table.findAll()
    }

    /**
     * @returns the persisted instance with `id`, or null if there is none
     * @post persisted instances and active providers are unchanged
     */
    findInstance(id: string): Promise<Row | null> {
        return this.table.find(id)
    }

    /** @returns a snapshot of the active providers of this kind */
    list(): ActiveProvider<Row, Provider>[] {
        return [ ...this.active.values() ]
    }

    /** @returns the active provider of the instance with `id`, or null if it is not active */
    get(id: string): ActiveProvider<Row, Provider> | null {
        return this.active.get(id) ?? null
    }

    /**
     * Build a provider for every enabled instance in the database. An instance that
     * cannot be built is logged and skipped.
     *
     * @pre called at most once, after `evEventServerReady` has been handled
     * @post no more factories can be registered
     */
    async instantiate(): Promise<void> {
        this.instantiated = true

        await this.serial(async () => {
            for (const row of await this.table.findEnabled()) {
                try {
                    this.active.set(row.id, { instance: row, provider: this.build(row) })
                } catch (e) {
                    this.logger().error({ err: e, instance: row.id, plugin: row.pluginId }, `${this.kind} skipped`)
                }
            }
        })
    }

    /**
     * Validate and persist a new instance and, if it is enabled, make its provider active.
     *
     * @returns the persisted instance
     * @throws ProviderInstanceError if the factory rejects the instance or cannot build it
     * @post the instance is persisted; it is active iff `fields.enabled`
     */
    add(fields: ProviderInstanceFields): Promise<Row> {
        return this.serial(async () => {
            const now = new Date()
            const draft = { ...fields, id: uuidv7(), createdAt: now, updatedAt: now } as InstanceRow as Row

            await this.validate(draft)
            const provider = draft.enabled ? this.build(draft) : null

            const row = await this.table.create({ ...fields, id: draft.id })
            await this.swap(row, provider)

            return row
        })
    }

    /**
     * Change an instance and rebuild its provider with the changed fields. If the instance
     * stays or becomes enabled, the factory validates it first.
     *
     * A new `config` sets the status of the instance back to `OK` and clears its last error,
     * whoever changes it: the HTTP API or a plugin renewing credentials on its own routes.
     *
     * @returns the persisted instance
     * @throws ProviderInstanceError if there is no such instance, or the factory rejects
     *         the changed instance or cannot build it
     * @post the instance holds `patch`; it is active iff it is enabled
     * @post if `patch.config` is given, the status of the instance is `OK` and its last error null
     */
    update(id: string, patch: ProviderInstancePatch): Promise<Row> {
        return this.serial(async () => {
            const draft = { ...await this.find(id), ...patch, updatedAt: new Date() } as InstanceRow as Row

            let provider: Provider | null = null
            if (draft.enabled) {
                await this.validate(draft)
                provider = this.build(draft)
            }

            const row = await this.table.update(id, patch.config === undefined ? patch : { ...patch, ...RENEWED })
            await this.swap(row, provider)

            return row
        })
    }

    /**
     * Replace the config of an instance without rebuilding its provider, e.g. for a provider
     * to persist credentials it refreshed. The active provider keeps running and its
     * `instance` is replaced with the persisted one.
     *
     * Unlike the other operations it does not wait for them, so a provider can call it while
     * one of them is running; it races with `update` changing the same config.
     *
     * @param id id of the instance, as its provider received it from `create`
     * @param config the new config
     * @returns the persisted instance
     * @throws ProviderInstanceError if there is no such instance
     * @pre the instance is persisted, i.e. `create` of an added instance has returned and `add` has resolved
     * @post the instance holds `config`; the active providers are unchanged
     */
    async saveConfig(id: string, config: Prisma.InputJsonObject): Promise<Row> {
        await this.find(id)
        const row = await this.table.update(id, { config })

        const current = this.active.get(id)
        if (current) {
            this.active.set(id, { instance: row, provider: current.provider })
        }

        return row
    }

    /**
     * Rebuild the provider of an instance from what is persisted, e.g. after the
     * database was changed directly.
     *
     * @returns the persisted instance
     * @throws ProviderInstanceError if there is no such instance, or the provider cannot be built
     * @post the instance is active iff it is enabled, with a newly built provider
     */
    reload(id: string): Promise<Row> {
        return this.serial(async () => {
            const row = await this.find(id)
            const provider = row.enabled ? this.build(row) : null

            await this.swap(row, provider)

            return row
        })
    }

    /**
     * Delete an instance and close its provider. Its Tasks are kept, with no source.
     *
     * @throws ProviderInstanceError if there is no such instance
     * @post the instance is neither persisted nor active
     */
    remove(id: string): Promise<void> {
        return this.serial(async () => {
            await this.find(id)
            await this.table.delete(id)

            const old = this.active.get(id)
            this.active.delete(id)
            await this.closeProvider(old)
        })
    }

    /**
     * Close every active provider, logging failures.
     *
     * @post no provider of this kind is active, and every closed provider's `close` has settled
     */
    close(): Promise<void> {
        return this.serial(async () => {
            const all = this.list()
            this.active.clear()

            await Promise.all(all.map(it => this.closeProvider(it)))
        })
    }

    private async find(id: string): Promise<Row> {
        const row = await this.table.find(id)
        if (!row) {
            throw new ProviderInstanceError("not_found", `No ${this.kind} with id "${id}"`)
        }

        return row
    }

    private factoryOf(pluginId: string): Factory<Row, Provider> {
        const factory = this.factories.get(pluginId)
        if (!factory) {
            throw new ProviderInstanceError("no_factory", `Plugin "${pluginId}" registered no ${this.kind} factory`)
        }

        return factory
    }

    /** Checks the plugin has a factory and the config is a JSON object; then runs the factory's `validate` */
    private async validate(instance: Row): Promise<void> {
        const factory = this.checked(instance)

        try {
            await factory.validate?.(instance)
        } catch (e) {
            throw new ProviderInstanceError("rejected", `Plugin "${instance.pluginId}" rejected the ${this.kind}`, { cause: e })
        }
    }

    private build(instance: Row): Provider {
        const factory = this.checked(instance)

        try {
            return factory.create(instance)
        } catch (e) {
            throw new ProviderInstanceError("factory_threw", `Factory of plugin "${instance.pluginId}" failed to build a ${this.kind}`, { cause: e })
        }
    }

    private checked(instance: Row): Factory<Row, Provider> {
        const factory = this.factoryOf(instance.pluginId)
        const config = instance.config

        if (typeof config !== "object" || config === null || Array.isArray(config)) {
            throw new ProviderInstanceError("invalid_config", `Config of a ${this.kind} must be a JSON object`)
        }

        return factory
    }

    /** Makes `provider` (or nothing, if null) the active provider of `row`, then closes the old one */
    private async swap(row: Row, provider: Provider | null): Promise<void> {
        const old = this.active.get(row.id)

        if (provider) {
            this.active.set(row.id, { instance: row, provider })
        } else {
            this.active.delete(row.id)
        }

        await this.closeProvider(old)
    }

    private async closeProvider(it: ActiveProvider<Row, Provider> | undefined): Promise<void> {
        try {
            await it?.provider.close?.()
        } catch (e) {
            this.logger().error({ err: e, instance: it?.instance.id }, `Failed to close ${this.kind}`)
        }
    }

    /** Runs `fn` after every operation called before it has settled */
    private serial<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.queue.then(fn, fn)
        this.queue = run.catch(() => undefined)

        return run
    }
}

/**
 * The source and target provider slots of the application.
 *
 * A plugin registers at most one SourceProviderFactory and one TargetProviderFactory;
 * provider instances refer to it by `pluginId`, the plugin name.
 */
export class ProviderRegistry {
    readonly sources: ProviderSlot<SourceProviderInstance, SourceProvider>
    readonly targets: ProviderSlot<TargetProviderInstance, TargetProvider>

    /**
     * @param prisma returns the connected PrismaClient; only called once instances are used
     * @param logger returns the application logger
     */
    constructor(prisma: () => PrismaClient, logger: () => Logger) {
        this.sources = new ProviderSlot("SourceProviderInstance", {
            find: id => prisma().sourceProviderInstance.findUnique({ where: { id } }),
            findAll: () => prisma().sourceProviderInstance.findMany({ orderBy: { id: "asc" } }),
            findEnabled: () => prisma().sourceProviderInstance.findMany({ where: { enabled: true } }),
            create: ({ pluginId, ...data }) => prisma().sourceProviderInstance.create({
                data: { ...data, plugin: connectPlugin(pluginId) }
            }),
            update: (id, data) => prisma().sourceProviderInstance.update({ where: { id }, data }),
            delete: async (id) => {
                await prisma().sourceProviderInstance.delete({ where: { id } })
            }
        }, logger)

        this.targets = new ProviderSlot("TargetProviderInstance", {
            find: id => prisma().targetProviderInstance.findUnique({ where: { id } }),
            findAll: () => prisma().targetProviderInstance.findMany({ orderBy: { id: "asc" } }),
            findEnabled: () => prisma().targetProviderInstance.findMany({ where: { enabled: true } }),
            create: ({ pluginId, ...data }) => prisma().targetProviderInstance.create({
                data: { ...data, plugin: connectPlugin(pluginId) }
            }),
            update: (id, data) => prisma().targetProviderInstance.update({ where: { id }, data }),
            delete: async (id) => {
                await prisma().targetProviderInstance.delete({ where: { id } })
            }
        }, logger)
    }

    /** Register the SourceProviderFactory of a plugin; see `ProviderSlot.registerFactory` */
    registerSourceFactory(plugin: Plugin, factory: SourceProviderFactory): void {
        this.sources.registerFactory(plugin, factory)
    }

    /** Register the TargetProviderFactory of a plugin; see `ProviderSlot.registerFactory` */
    registerTargetFactory(plugin: Plugin, factory: TargetProviderFactory): void {
        this.targets.registerFactory(plugin, factory)
    }

    /**
     * Build a provider for every enabled instance of both kinds.
     *
     * @pre called at most once, after `evEventServerReady` has been handled
     */
    async instantiate(): Promise<void> {
        await Promise.all([ this.sources.instantiate(), this.targets.instantiate() ])
    }

    /** Close every active provider of both kinds */
    async close(): Promise<void> {
        await Promise.all([ this.sources.close(), this.targets.close() ])
    }
}

/** Relation input linking an instance to the PluginInstance row of its plugin, creating that row if needed */
function connectPlugin(pluginId: string) {
    return {
        connectOrCreate: {
            where: { id: pluginId },
            create: { id: pluginId, config: {} }
        }
    }
}
