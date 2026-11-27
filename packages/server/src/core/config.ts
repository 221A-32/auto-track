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
