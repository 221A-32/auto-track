import z from 'zod'
import pg from 'pg'

const Port = z.number().positive().lte(65535)

/**
 * Database connection, either a connection URL or its separate parts.
 */
export const DatabaseConnectionInfo = z.object({
    /** Host of the database server */
    url: z.string(),
    /** Port of the database server */
    port: Port,
    /** User to connect as */
    username: z.string(),
    /** Password of `username` */
    password: z.string(),
    /** Name of the database */
    database: z.string(),
    /** Extra connection parameters */
    extraConfig: z.object().optional()
}).or(z.url())

export type DatabaseConnectionInfo = z.infer<typeof DatabaseConnectionInfo>

/**
 * Configuration of the application, passed to `AutoTrack.runApp`.
 */
export const Config = z.object({
    /** Address the HTTP server listens on */
    listenAddress: z.string(),
    /** Port the HTTP server listens on */
    port: Port,
    pluginBaseDir: z.string(),
    frontEndBaseDir: z.string(),
    logLevel: z.enum([ "trace", "debug", "info", "warn", "error", "fatal" ]),
    fastifyExtraConfig: z.object().optional(),
    pinoExtraConfig: z.object().optional(),
    /** Database to connect to */
    database: DatabaseConnectionInfo
})

export type Config = z.infer<typeof Config>

/**
 * Declares a config via code for type checking and completion
 *
 * @param obj config object
 * @returns obj
 */
export function declareConfig(obj: Config) {
    return obj
}

/**
 * Environment variables that override a field of `Config`, so that a deployment
 * (e.g. a container) can be configured without a config file.
 */
export const CONFIG_ENV = {
    DATABASE_URL: "database",
    AUTO_TRACK_LISTEN_ADDRESS: "listenAddress",
    AUTO_TRACK_PORT: "port",
    AUTO_TRACK_LOG_LEVEL: "logLevel",
    AUTO_TRACK_PLUGIN_DIR: "pluginBaseDir",
    AUTO_TRACK_FRONTEND_DIR: "frontEndBaseDir"
} as const satisfies Record<string, keyof Config>

/**
 * Read the fields of `Config` that are set through the environment.
 *
 * @param env environment to read, usually `process.env`
 * @returns the unvalidated value of every field whose variable in `CONFIG_ENV` is set and
 *          not empty; meant to be spread over the content of the config file before parsing
 * @post `env` is unchanged
 */
export function configFromEnv(env: Record<string, string | undefined>): Partial<Record<keyof Config, unknown>> {
    const overrides: Partial<Record<keyof Config, unknown>> = {}

    for (const [ name, field ] of Object.entries(CONFIG_ENV)) {
        const value = env[name]
        if (value === undefined || value === "") {
            continue
        }

        // Not validated here: an invalid number becomes NaN, which `Config` rejects
        overrides[field] = field === "port" ? Number(value) : value
    }

    return overrides
}

export function unifyDatabaseConfig(conf: DatabaseConnectionInfo): pg.PoolConfig {
    if (typeof (conf) == "string") {
        return {
            connectionString: conf
        }
    } else {
        return {
            host: conf.url,
            port: conf.port,
            user: conf.username,
            password: conf.password,
            database: conf.database
        }
    }
}
