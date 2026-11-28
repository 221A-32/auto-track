import type { Plugin, UserConfig } from 'vite'
import solid from 'vite-plugin-solid'
import { SHARED_MODULES } from './src/plugins/shared-modules.ts'

/** Module a plugin with a web base dir must serve as the entry point of its views; see `GET /plugins` */
const WEB_ENTRY_FILE = "index.js"

/** What `pluginViewConfig` needs to know of a plugin */
export interface PluginViewBuild {
    /** The module whose default export is the view, relative to the plugin package, e.g. `web/index.tsx` */
    entry: string
    /** Where the built view goes, relative to the plugin package; the `at:web:baseDir` of the plugin */
    outDir: string
}

/**
 * Puts the styles of a view into its module, which then adds them to the page when it is
 * loaded. The application imports one module per plugin and nothing else, so a stylesheet
 * next to it would never be fetched.
 */
function inlineStyles(): Plugin {
    return {
        name: "auto-track:inline-styles",
        enforce: "post",

        generateBundle(_options, bundle) {
            let css = ""
            for (const [ name, file ] of Object.entries(bundle)) {
                if (file.type === "asset" && name.endsWith(".css")) {
                    css += typeof file.source === "string" ? file.source : new TextDecoder().decode(file.source)
                    delete bundle[name]
                }
            }

            const entry = Object.values(bundle).find(it => it.type === "chunk" && it.isEntry)
            if (css === "" || entry?.type !== "chunk") {
                return
            }

            entry.code = `{const s=document.createElement("style");s.textContent=${JSON.stringify(css)};document.head.append(s)}\n${entry.code}`
        }
    }
}

/**
 * Vite config that builds the web entry point of a plugin: one ES module, `index.js`, whose
 * default export is a Solid component taking `PluginViewProps` (see `src/plugins/host.ts`).
 *
 * The view runs on the Solid runtime of the application: the specifiers of `SHARED_MODULES`
 * are left out of the bundle and rewritten to the URLs the application serves them at.
 * Everything else the view imports, including CSS and CSS modules, ends up in the module.
 *
 * Used as the whole `vite.config.ts` of a plugin:
 *
 * ```ts
 * import { pluginViewConfig } from '@auto-track/web/plugin-build'
 * export default pluginViewConfig({ entry: "web/index.tsx", outDir: "dist/web" })
 * ```
 *
 * @returns the config; run `vite build` in the plugin package with it
 * @post `vite build` writes `<outDir>/index.js` and nothing the view needs besides it
 */
export function pluginViewConfig(build: PluginViewBuild): UserConfig {
    return {
        plugins: [ solid(), inlineStyles() ],
        // Nothing of a plugin is served as it is
        publicDir: false,

        build: {
            outDir: build.outDir,
            emptyOutDir: true,
            sourcemap: true,
            cssCodeSplit: false,
            lib: {
                entry: build.entry,
                formats: [ "es" ],
                fileName: () => WEB_ENTRY_FILE
            },
            rollupOptions: {
                external: Object.keys(SHARED_MODULES),
                output: { paths: SHARED_MODULES }
            }
        }
    }
}
