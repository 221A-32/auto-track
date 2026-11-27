import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'
import { RUNTIME_KEY, SHARED_MODULES, type SharedModule } from './src/plugins/shared-modules'

/** Browser build of each shared module inside the solid-js package, read only for its export names */
const BROWSER_BUILDS: Record<SharedModule, string> = {
    "solid-js": "dist/solid.js",
    "solid-js/web": "web/dist/web.js"
}

/**
 * Source of the module served for a shared specifier: every export of the real module,
 * taken from the instance the application put on `globalThis`.
 *
 * ES modules need their export names spelled out, so the names are read from the real module.
 */
async function shimSource(specifier: SharedModule, solidRoot: string): Promise<string> {
    const real = await import(pathToFileURL(path.join(solidRoot, BROWSER_BUILDS[specifier])).href) as object
    const names = Object.keys(real).filter(it => it !== "default")

    return [
        `const m = globalThis[Symbol.for(${JSON.stringify(RUNTIME_KEY)})][${JSON.stringify(specifier)}];`,
        ...names.map(it => `export const ${it} = m.${it};`)
    ].join("\n") + "\n"
}

/**
 * Vite plugin that serves the modules of `SHARED_MODULES`, in the dev server and in the build
 * output alike, so plugin views load the same URLs in both.
 */
export function sharedRuntime(): Plugin {
    const solidRoot = path.dirname(createRequire(import.meta.url).resolve("solid-js/package.json"))
    /** URL -> module source */
    let shims: Promise<Map<string, string>> | undefined

    const load = () => shims ??= (async () => {
        const entries = Object.entries(SHARED_MODULES) as [SharedModule, string][]
        return new Map(await Promise.all(entries.map(async ([ specifier, url ]) => [ url, await shimSource(specifier, solidRoot) ] as const)))
    })()

    return {
        name: "auto-track:shared-runtime",

        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                void load().then((map) => {
                    const source = map.get((req.url ?? "").split("?")[0] ?? "")
                    if (source === undefined) {
                        next()
                        return
                    }

                    res.setHeader("Content-Type", "text/javascript")
                    res.end(source)
                }, next)
            })
        },

        async generateBundle() {
            for (const [ url, source ] of await load()) {
                this.emitFile({ type: "asset", fileName: url.slice(1), source })
            }
        }
    }
}
