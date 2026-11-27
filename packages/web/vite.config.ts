import legacy from '@vitejs/plugin-legacy'
import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'
import { sharedRuntime } from './shared-runtime'

/**
 * Oldest browsers the app supports. Plugin views are fetched from the server as native ES modules
 * at runtime, so there is no point in going below browsers with ESM and dynamic import support.
 */
const browsers = [ "chrome>=109", "edge>=109", "firefox>=115", "safari>=15.6", "ios>=15.6" ]

/** Address of the auto-track server that the dev server forwards API and plugin asset requests to */
const serverUrl = process.env["AUTO_TRACK_SERVER"] ?? "http://localhost:8080"

export default defineConfig({
    plugins: [
        solid(),
        // Lets plugin views use the Solid runtime of the application
        sharedRuntime(),
        // Modern polyfills only: legacy (SystemJS) chunks could not load plugin views anyway
        legacy({
            modernPolyfills: true,
            modernTargets: browsers,
            renderLegacyChunks: false
        })
    ],

    server: {
        // Listen on every interface so the dev server is reachable from outside the dev container
        host: true,
        port: 5173,
        proxy: {
            "/api": serverUrl,
            "/plugin": serverUrl
        }
    },

    build: {
        outDir: "dist",
        sourcemap: true
    }
})
