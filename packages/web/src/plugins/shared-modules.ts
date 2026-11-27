/*
 * The modules the application shares with plugin views, so that a plugin view runs on the
 * Solid runtime of the application instead of bundling a second one. Two runtimes would not
 * share reactivity or context, and every plugin would ship its own copy.
 *
 * How it works: the application puts its own module instances on `globalThis` under
 * `RUNTIME_KEY`, and serves, at the URLs below, small modules that re-export them. A plugin
 * builds its web entry point with these specifiers external and rewritten to those URLs, e.g.
 * with Rollup `external: Object.keys(SHARED_MODULES)` and `output.paths: SHARED_MODULES`.
 *
 * This file is also imported by vite.config.ts, so it must not touch the DOM.
 */

/** Key, for `Symbol.for`, under which the shared module instances are kept on `globalThis` */
export const RUNTIME_KEY = "auto-track.web"

/** Import specifier -> URL of the module that re-exports the application's instance of it */
export const SHARED_MODULES = {
    "solid-js": "/shared/solid-js.js",
    "solid-js/web": "/shared/solid-js-web.js"
} as const

/** A specifier that plugin views share with the application */
export type SharedModule = keyof typeof SHARED_MODULES
