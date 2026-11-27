import { describe, expect, it } from 'vitest'
import { Config, configFromEnv } from '../../src/core/config'

describe("configFromEnv", () => {
    it("maps each variable to its config field", () => {
        expect(configFromEnv({
            DATABASE_URL: "postgresql://u:p@db:5432/app",
            AUTO_TRACK_LISTEN_ADDRESS: "127.0.0.1",
            AUTO_TRACK_PORT: "8080",
            AUTO_TRACK_LOG_LEVEL: "debug",
            AUTO_TRACK_PLUGIN_DIR: "/app/plugins",
            AUTO_TRACK_FRONTEND_DIR: "/app/static"
        })).toEqual({
            database: "postgresql://u:p@db:5432/app",
            listenAddress: "127.0.0.1",
            port: 8080,
            logLevel: "debug",
            pluginBaseDir: "/app/plugins",
            frontEndBaseDir: "/app/static"
        })
    })

    it("ignores unset, empty and unrelated variables", () => {
        expect(configFromEnv({ DATABASE_URL: "", AUTO_TRACK_PORT: undefined, PORT: "1", HOME: "/root" })).toEqual({})
    })

    it("leaves an invalid port for Config to reject", () => {
        const overrides = configFromEnv({ AUTO_TRACK_PORT: "http" })
        const result = Config.safeParse({
            listenAddress: "0.0.0.0",
            port: 80,
            logLevel: "info",
            database: "postgresql://u:p@db:5432/app",
            pluginBaseDir: "./plugins",
            frontEndBaseDir: "./static",
            ...overrides
        })

        expect(result.success).toBe(false)
        expect(result.error?.issues.map(it => it.path)).toEqual([ [ "port" ] ])
    })
})
