import type { AutoTrack, Plugin } from '@auto-track/server'
import { PluginConfig } from './config'

type Logger = ReturnType<AutoTrack["getFastify"]>["log"]

/** State shared by every part of the plugin, exposed by `GET /state` */
export class Context {
    readonly app: AutoTrack
    readonly plugin: Plugin
    /** Current config of the plugin; refreshed on `evPluginConfigUpdate` */
    config: PluginConfig = PluginConfig.parse({})
    /** Number of times each event was fired */
    readonly seen: Record<string, number> = {}
    heartbeats = 0
    lastHeartbeatAt: Date | null = null

    constructor(app: AutoTrack, plugin: Plugin) {
        this.app = app
        this.plugin = plugin
    }

    /** Logger of the plugin; available once Fastify is created */
    get log(): Logger {
        return this.app.getFastify().log.child({ plugin: this.plugin.name })
    }

    /** Reload the config from the database, filling defaults */
    async loadConfig(): Promise<PluginConfig> {
        this.config = PluginConfig.parse(await this.app.getConfig(this.plugin))
        return this.config
    }

    /** Persist `config` as the plugin config; fires `evPluginConfigUpdate` */
    async saveConfig(config: PluginConfig): Promise<void> {
        const { demoCourseId, ...rest } = config
        await this.app.saveConfig(this.plugin, demoCourseId === undefined ? rest : { ...rest, demoCourseId })
    }

    /**
     * Id of the demo Course, creating it on first use and remembering
     * it in the plugin config.
     *
     * @throws Error if a handler cancels creating the Course
     */
    async demoCourse(): Promise<string> {
        const known = this.config.demoCourseId
        if (known && await this.app.getSourceCourse(known)) {
            return known
        }

        const course = await this.app.addCourse({ name: "Example Course", shortName: "Example", term: "Example Term", active: true })
        if (course === null) {
            throw new Error("Creating the demo Course was canceled")
        }

        await this.saveConfig({ ...this.config, demoCourseId: course })
        return course
    }
}
