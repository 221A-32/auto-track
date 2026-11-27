import type { SourceProvider, SourceProviderFactory, SourceProviderInstance, StudentTask } from '@auto-track/server'
import { SourceConfig } from './config'
import type { Context } from './context'

/**
 * Yields `count` made-up Tasks on every pull, one per day starting tomorrow, alternating
 * between ASSIGNMENT and LECTURE. Identifiers are stable, so pulls replace the same Tasks.
 *
 * After every pull it writes `lastPulledAt` back into its instance config, the way a real
 * source would persist a refreshed cookie or token, without being rebuilt.
 */
export class ExampleSource implements SourceProvider {
    readonly instanceId: string
    readonly config: SourceConfig
    pulls = 0
    private readonly ctx: Context

    constructor(ctx: Context, instance: SourceProviderInstance) {
        this.ctx = ctx
        this.instanceId = instance.id
        this.config = SourceConfig.parse(instance.config)
    }

    async* pullStreaming(): AsyncGenerator<StudentTask> {
        this.pulls++
        const course = this.config.courseId ?? await this.ctx.demoCourse()
        const now = Date.now()

        for (let i = 0; i < this.config.count; i++) {
            yield {
                title: `${this.config.prefix} task ${i}`,
                brief: `Pulled ${this.pulls} time(s)`,
                link: `https://example.com/tasks/${i}`,
                due: now + (i + 1) * 86_400_000,
                done: false,
                // Overwritten by the core with the id of the instance
                source: "",
                course,
                type: i % 2 === 0 ? "ASSIGNMENT" : "LECTURE",
                identifier: `example-${i}`
            }

            if (this.config.failAfter === i) {
                throw new Error(`Configured to fail after task ${i}`)
            }
        }

        // Write-back: persists without rebuilding this provider, so `pulls` keeps counting
        const { courseId, failAfter, ...rest } = this.config
        await this.ctx.app.getProviders().sources.saveConfig(this.instanceId, {
            ...rest,
            ...courseId === undefined ? {} : { courseId },
            ...failAfter === undefined ? {} : { failAfter },
            lastPulledAt: new Date().toISOString()
        })
    }

    close(): void {
        this.ctx.log.info({ instance: this.instanceId, pulls: this.pulls }, "Example source closed")
    }
}

export function sourceFactory(ctx: Context): SourceProviderFactory {
    return {
        // Runs before the instance is persisted: reject a bad config or an unknown Course
        async validate(instance) {
            const config = SourceConfig.parse(instance.config)
            if (config.courseId !== undefined && !await ctx.app.getSourceCourse(config.courseId)) {
                throw new Error(`Course "${config.courseId}" does not exist`)
            }
        },
        create: instance => new ExampleSource(ctx, instance)
    }
}
