import { parseArgs, styleText } from 'node:util'
import { pathToFileURL } from 'node:url'
import fs from 'fs'
import path from 'path'
import { Config, configFromEnv, declareConfig } from './core/config'
import z from 'zod'
import { AutoTrack } from './core'
import * as ServerApi from './index'
import { exposeServerModule } from './plugins/plugin-manager'

type Issue = z.core.$ZodIssue
type Style = Parameters<typeof styleText>[0]

/** A single human-readable config problem */
interface Problem {
    path: PropertyKey[]
    text: string
}

const { configPath } = parseArgs({
    options: {
        configPath: { type: "string", short: "c", default: "config.json" }
    }
}).values

/** Config written as a template when there is none, and used as the base when the environment configures the app */
const DEFAULT_CONFIG = declareConfig({
    listenAddress: "0.0.0.0",
    port: 80,
    logLevel: "info",
    database: "postgresql://username:password@localhost:5432/mydatabase",
    pluginBaseDir: "./plugins",
    frontEndBaseDir: "./static",
    fastifyExtraConfig: {},
    pinoExtraConfig: {}
})

/** Reads the unvalidated content of a config file of any supported type */
async function readConfigAnyType(cfg: string): Promise<object> {
    const type = path.extname(cfg)
    if (type.includes("json")) {
        return JSON.parse(fs.readFileSync(cfg, "utf8"))
    } else if (type.includes("js")) {
        const mod = await import(pathToFileURL(path.resolve(cfg)).href)
        return mod.default ?? mod
    }

    throw new Error(`Unknown config type "${type}", expected .json, .js, .mjs or .cjs`)
}

/**
 * Load the config: the config file, with the fields set through the environment
 * (see `CONFIG_ENV`) on top.
 *
 * Without a config file, the app runs on `DEFAULT_CONFIG` if the environment names the
 * database; otherwise a template is written to `cfg` for the user to fill in.
 */
async function loadConfig(cfg: string): Promise<Config> {
    const overrides = configFromEnv(process.env)
    let base: object = DEFAULT_CONFIG

    if (fs.existsSync(cfg)) {
        base = await readConfigAnyType(cfg)
    } else if (!("database" in overrides)) {
        fs.writeFileSync(cfg, JSON.stringify(DEFAULT_CONFIG, null, 4))

        console.log(paint("cyan", `Config is missing. Generated a template at ${paint("bold", cfg, process.stdout)}`, process.stdout))
    }

    // reportInput keeps the offending value on each issue, so we can tell the user what we received
    return Config.parse({ ...base, ...overrides }, { reportInput: true })
}

/** Colors text only when the target stream supports it (respects NO_COLOR / FORCE_COLOR) */
function paint(style: Style, text: string, stream: NodeJS.WriteStream = process.stderr): string {
    return styleText(style, text, { stream })
}

/** `["database", "port"]` -> `database.port`, `["plugins", 0, "name"]` -> `plugins[0].name` */
function formatPath(segments: PropertyKey[]): string {
    if (segments.length === 0) {
        return "(root)"
    }

    return segments
        .map((seg, i) => typeof seg === "number" ? `[${seg}]` : `${i === 0 ? "" : "."}${String(seg)}`)
        .join("")
}

function typeOf(value: unknown): string {
    if (value === null) {
        return "null"
    }
    if (Array.isArray(value)) {
        return "array"
    }

    return typeof value
}

/** Describes a received value, e.g. `string "80"`, `number -1`, `object` */
function describeReceived(value: unknown): string {
    const type = typeOf(value)
    if (value == null || type === "object" || type === "array" || type === "function") {
        return type
    }

    const text = typeof value === "string" ? JSON.stringify(value) : String(value)
    return `${type} ${text.length > 40 ? `${text.slice(0, 37)}...` : text}`
}

function expected(text: string): string {
    return paint("green", text)
}

function received(value: unknown): string {
    return paint("red", describeReceived(value))
}

/** Short description of what a schema wanted, used to merge union alternatives */
function describeExpected(issue: Issue): string | undefined {
    switch (issue.code) {
        case "invalid_type":
            return issue.expected
        case "invalid_format":
            return issue.format
        case "invalid_value":
            return issue.values.map(it => JSON.stringify(it)).join(" | ")
        default:
            return undefined
    }
}

function describeBound(origin: string, op: string, bound: number | bigint): string {
    switch (origin) {
        case "string":
            return `string with length ${op} ${bound}`
        case "array":
        case "set":
        case "file":
            return `${origin} with size ${op} ${bound}`
        default:
            return `${origin} ${op} ${bound}`
    }
}

function explainUnion(issue: z.core.$ZodIssueInvalidUnion, where: PropertyKey[]): Problem[] {
    const branches = issue.errors
    if (branches.length === 0) {
        return [ { path: where, text: issue.message } ]
    }

    // Every alternative rejected the value itself: list them all, e.g. "expected object or url"
    const rejectedAtRoot = branches.every(it => it.length === 1 && it[0]!.path.length === 0 && describeExpected(it[0]!))
    if (rejectedAtRoot) {
        const alternatives = [ ...new Set(branches.map(it => describeExpected(it[0]!)!)) ]
        return [ { path: where, text: `expected ${expected(alternatives.join(" or "))}, received ${received(issue.input)}` } ]
    }

    // Otherwise the value matched some alternative's shape; report the one that got furthest
    const depth = (issues: Issue[]) => Math.max(...issues.map(it => it.path.length))
    const best = branches.reduce((a, b) => depth(b) > depth(a) ? b : a)
    return best.flatMap(it => explainIssue(it, where))
}

function explainIssue(issue: Issue, base: PropertyKey[] = []): Problem[] {
    const where = [ ...base, ...issue.path ]
    const problem = (text: string): Problem[] => [ { path: where, text } ]

    switch (issue.code) {
        case "invalid_type":
            return issue.input === undefined
                ? problem(`missing required field, expected ${expected(issue.expected)}`)
                : problem(`expected ${expected(issue.expected)}, received ${received(issue.input)}`)
        case "invalid_value":
            return problem(`expected one of ${expected(describeExpected(issue)!)}, received ${received(issue.input)}`)
        case "invalid_format":
            return problem(`expected a valid ${expected(issue.format)}, received ${received(issue.input)}`)
        case "too_small":
            return problem(`expected ${expected(describeBound(issue.origin, issue.inclusive ? ">=" : ">", issue.minimum))}, received ${received(issue.input)}`)
        case "too_big":
            return problem(`expected ${expected(describeBound(issue.origin, issue.inclusive ? "<=" : "<", issue.maximum))}, received ${received(issue.input)}`)
        case "unrecognized_keys":
            return problem(`unknown field(s) ${paint("red", issue.keys.join(", "))}`)
        case "invalid_union":
            return explainUnion(issue, where)
        default:
            return problem(issue.message)
    }
}

function printConfigError(error: z.ZodError, file: string) {
    const seen = new Set<string>()
    const problems = error.issues
        .flatMap(it => explainIssue(it))
        .filter((it) => {
            const key = `${formatPath(it.path)}\0${it.text}`
            return !seen.has(key) && !!seen.add(key)
        })
    const width = Math.max(...problems.map(it => formatPath(it.path).length))

    console.error(`${paint([ "bold", "red" ], "✖ Failed to start auto-track:")} invalid config in ${paint("bold", file)} or the environment`)
    console.error()
    for (const { path, text } of problems) {
        console.error(`  ${paint("yellow", formatPath(path).padEnd(width))}  ${text}`)
    }
    console.error()
    console.error(paint("dim", `${problems.length} problem${problems.length === 1 ? "" : "s"} found. Fix the field${problems.length === 1 ? "" : "s"} above and restart.`))
}

const app = new AutoTrack()

export function getAppInstance() {
    return app
}

;(async () => {
    const config = await loadConfig(configPath)

    // Plugins import `@auto-track/server`; hand them this running instance of it
    exposeServerModule(ServerApi)

    await app.runApp(config)

    for (const signal of [ "SIGINT", "SIGTERM" ] as const) {
        process.once(signal, () => {
            console.error(paint("dim", `Received ${signal}, shutting down. Send it again to force quit.`))
            // A second signal skips the graceful shutdown
            process.once(signal, () => process.exit(130))

            app.shutdown().catch((it: unknown) => {
                console.error(`${paint([ "bold", "red" ], "✖ Failed to gracefully shut down auto-track:")} ${it instanceof Error ? it.message : String(it)}`)
                process.exitCode = 1
            })
        })
    }
})().catch((it: unknown) => {
    if (it instanceof z.ZodError) {
        printConfigError(it, configPath)
    } else {
        console.error(`${paint([ "bold", "red" ], "✖ Failed to start auto-track:")} ${it instanceof Error ? it.message : String(it)}`)
    }

    process.exitCode = 1
})
