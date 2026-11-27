import esbuild from 'esbuild'

// PluginManager loads the entry point with require(), so emit one CommonJS file.
// `@auto-track/server` is only imported for types and must never be bundled:
// the running server hands every runtime value to the plugin through `AutoTrack`.
esbuild.buildSync({
    entryPoints: [ "./server/index.ts" ],
    outfile: "./dist/server.cjs",
    bundle: true,
    sourcemap: true,
    platform: "node",
    format: "cjs",
    target: "es2025",
    external: [ "@auto-track/server" ]
})
