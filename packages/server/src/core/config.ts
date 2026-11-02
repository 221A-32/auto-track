// Stub Type
// TODO Complete this class/interface/type
/**
 * Configuration of the application, passed to `AutoTrack.runApp`.
 */
export type Config = Partial<{
    /** Address the HTTP server listens on */
    listenAddress: string
    /** Port the HTTP server listens on */
    port: number
    /** Database to connect to */
    database: DatabaseConnectionInfo
}>

/**
 * Database connection, either a connection URL or its separate parts.
 */
type DatabaseConnectionInfo = Partial<{
    /** Host of the database server */
    url: string
    /** Port of the database server */
    port: number
    /** User to connect as */
    username: string
    /** Password of `username` */
    password: string
    /** Name of the database */
    database: string
    /** Extra connection parameters */
    extraConfig: Record<string, string>
}> | string
