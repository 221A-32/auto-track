import esbuild from 'esbuild'

// The bundle is an ES module (the generated Prisma client needs `import.meta.url`), while
// most dependencies are CommonJS and expect `require`, `__filename` and `__dirname` to exist
const cjsShim = [
    "import { createRequire as __createRequire } from 'node:module';",
    "import { fileURLToPath as __fileURLToPath } from 'node:url';",
    "import { dirname as __pathDirname } from 'node:path';",
    "const require = __createRequire(import.meta.url);",
    "const __filename = __fileURLToPath(import.meta.url);",
    "const __dirname = __pathDirname(__filename);"
].join("\n")

esbuild.buildSync({
    entryPoints: [ "./src/main.ts" ],
    outfile: "./dist/server.bundle.mjs",
    bundle: true,
    sourcemap: true,
    minify: true,
    platform: "node",
    format: "esm",
    packages: "bundle",
    target: "es2025",
    banner: {
        "js": `/* auto-track © 2026 All-Right-Reserved */\n${cjsShim}`
    },
    legalComments: "eof"
})
