import { createRequire, registerHooks } from 'module'
import fs from 'fs'
import path from 'path'
import z from 'zod'
import type { AutoTrack } from '../core'
import type { Plugin } from './plugin'

/** Specifier plugins import the server with */
const SERVER_SPECIFIER = "@auto-track/server"
/** URL of the virtual module that `SERVER_SPECIFIER` resolves to */
const SERVER_URL = "auto-track:server"
/** Where the virtual module finds the exports of the running server */
const SERVER_GLOBAL = Symbol.for("auto-track.server")

let serverExposed = false

/**
 * Make `import` / `require` of `@auto-track/server` in plugins return `api`, the exports
 * of the running server, instead of loading a separate copy of the server.
 *
 * @param api exports of the server's public entry (`src/index.ts`)
 * @pre called at most once, before any plugin is loaded
 * @post every plugin loaded afterwards that imports `@auto-track/server` gets the values of `api`
 */
export function exposeServerModule(api: object): void {
    if (serverExposed) {
        throw new Error("The server module is already exposed")
    }
    serverExposed = true

    ;(globalThis as Record<symbol, unknown>)[SERVER_GLOBAL] = api

    // One `exports.<name> =` per export, so ESM plugins can use named imports too
    const source = [
        `const api = globalThis[Symbol.for(${JSON.stringify(SERVER_GLOBAL.description)})];`,
        ...Object.keys(api).map(it => `exports[${JSON.stringify(it)}] = api[${JSON.stringify(it)}];`)
    ].join("\n")

    registerHooks({
        resolve(specifier, context, next) {
            if (specifier === SERVER_SPECIFIER) {
                return { url: SERVER_URL, format: "commonjs", shortCircuit: true }
            }

            return next(specifier, context)
        },
        load(url, context, next) {
            if (url === SERVER_URL) {
                return { format: "commonjs", source, shortCircuit: true }
            }

            return next(url, context)
        }
    })
}

/**
 * Fields a plugin's package.json must have. Unknown fields are allowed.
 */
const PluginManifest = z.object({
    name: z.string(),
    version: z.string(),
    author: z.string().or(z.array(z.string())),
    /** Server entry point, relative to the package directory */
    "at:server:entryPoint": z.string(),
    /** Frontend base dir, relative to the package directory; empty or omitted means no web config page */
    "at:web:baseDir": z.string().optional()
})

type PluginManifest = z.infer<typeof PluginManifest>

/**
 * Thrown when a plugin package is rejected or fails to load.
 */
export class PluginLoadError extends Error {
    /** Resolved path of the plugin package directory */
    readonly pluginPath: string

    constructor(pluginPath: string, reason: string, options?: ErrorOptions) {
        super(`Failed to load plugin at ${pluginPath}: ${reason}`, options)

        this.name = "PluginLoadError"
        this.pluginPath = pluginPath
    }
}

/**
 * Loads plugin packages and keeps the registry of loaded plugins.
 */
export class PluginManager {
    private readonly basePath: string
    private readonly app: AutoTrack
    private readonly require: NodeJS.Require
    private readonly plugins = new Map<string, Plugin>()

    /**
     * @param basePath directory relative plugin paths are resolved against
     * @param app application passed to each plugin's `onLoad`, with `this` bound to the plugin
     */
    constructor(basePath: string, app: AutoTrack) {
        this.basePath = path.resolve(basePath)

        if (!fs.existsSync(basePath)) {
            fs.mkdirSync(basePath, { recursive: true })
        }

        this.app = app
        // createRequire takes a file path; the trailing separator makes basePath itself the resolution root
        this.require = createRequire(this.basePath + path.sep)
    }

    /**
     * Load a plugin package, add it to the registry and run its `onLoad`.
     *
     * @param pluginPath path of the plugin package directory, relative to `basePath` or absolute
     * @returns the loaded plugin
     * @throws PluginLoadError if the package is invalid, its entry point cannot be required,
     *         a plugin with the same name is loaded, or `onLoad` throws
     * @pre `pluginPath` points to an npm package directory
     * @pre no plugin with the same package name is loaded
     * @post the returned plugin is available via `getPlugin` and `listPlugins`
     * @post the plugin's `onLoad` has resolved
     */
    async loadPlugin(pluginPath: string): Promise<Plugin> {
        const dir = path.resolve(this.basePath, pluginPath)
        const manifest = await readManifest(dir)

        if (this.plugins.has(manifest.name)) {
            throw new PluginLoadError(dir, `a plugin named "${manifest.name}" is already loaded`)
        }

        const entryPoint = path.resolve(dir, manifest["at:server:entryPoint"])
        let exports: unknown
        try {
            exports = this.require(entryPoint)
        } catch (e) {
            throw new PluginLoadError(dir, `cannot require "at:server:entryPoint" (${entryPoint})`, { cause: e })
        }

        const instance = findInstance(exports)
        if (!instance) {
            throw new PluginLoadError(dir, `"at:server:entryPoint" (${entryPoint}) does not export an onLoad function`)
        }

        return this.loadPluginInstance({
            name: manifest.name,
            version: manifest.version,
            author: typeof manifest.author === "string" ? [ manifest.author ] : manifest.author,
            path: dir,
            webBase: manifest["at:web:baseDir"] ? path.resolve(dir, manifest["at:web:baseDir"]) : null,
            instance
        })
    }

    /**
     * Add an already constructed plugin to the registry and run its `onLoad`.
     * Used for builtin plugins that are not loaded from a package directory.
     *
     * @param plugin the plugin to load
     * @returns `plugin`
     * @throws PluginLoadError if a plugin with the same name is loaded, or `onLoad` throws
     * @pre no plugin named `plugin.name` is loaded
     * @post `plugin` is available via `getPlugin` and `listPlugins`
     * @post the plugin's `onLoad` has resolved
     */
    async loadPluginInstance(plugin: Plugin): Promise<Plugin> {
        if (this.plugins.has(plugin.name)) {
            throw new PluginLoadError(plugin.path, `a plugin named "${plugin.name}" is already loaded`)
        }

        // Register before onLoad so the plugin can already see itself, and so a concurrent
        // load of the same name is rejected; roll back if onLoad fails
        this.plugins.set(plugin.name, plugin)
        try {
            await plugin.instance.onLoad.call(plugin, this.app)
        } catch (e) {
            this.plugins.delete(plugin.name)
            throw new PluginLoadError(plugin.path, `onLoad of "${plugin.name}" threw`, { cause: e })
        }

        return plugin
    }

    /**
     * Look up a loaded plugin by name.
     *
     * @param name package name of the plugin
     * @returns the loaded plugin, or null if no plugin with `name` is loaded
     * @post the registry is unchanged
     */
    getPlugin(name: string): Plugin | null {
        return this.plugins.get(name) ?? null
    }

    /**
     * List all loaded plugins.
     *
     * @returns every loaded plugin, in load order
     * @post the registry is unchanged
     */
    listPlugins(): Plugin[] {
        return [ ...this.plugins.values() ]
    }
}

/**
 * Reads and validates `<dir>/package.json`.
 *
 * @throws PluginLoadError if `dir` is not a directory, has no readable package.json,
 *         or package.json lacks a required field
 */
async function readManifest(dir: string): Promise<PluginManifest> {
    const stat = fs.statSync(dir, { throwIfNoEntry: false })
    if (!stat) {
        throw new PluginLoadError(dir, "path does not exist")
    }
    if (!stat.isDirectory()) {
        throw new PluginLoadError(dir, "not a directory")
    }

    const manifestPath = path.join(dir, "package.json")
    let raw: unknown
    try {
        raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    } catch (e) {
        const reason = (e as NodeJS.ErrnoException).code === "ENOENT" ? "no package.json" : "package.json is not valid JSON"
        throw new PluginLoadError(dir, reason, { cause: e })
    }

    const result = PluginManifest.safeParse(raw)
    if (!result.success) {
        throw new PluginLoadError(dir, `invalid package.json\n${z.prettifyError(result.error)}`)
    }

    return result.data
}

/**
 * Finds the object exporting `onLoad`, either the module itself or its default export
 * (bundlers often wrap everything in `default`).
 */
function findInstance(exports: unknown): Plugin["instance"] | null {
    const candidates = [ exports, (exports as { default?: unknown } | null)?.default ]

    for (const it of candidates) {
        if (typeof it === "object" && it !== null && typeof (it as { onLoad?: unknown }).onLoad === "function") {
            return it as Plugin["instance"]
        }
    }

    return null
}
