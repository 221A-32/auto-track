import type { PushedTask, TargetProvider, TargetProviderFactory, TargetProviderInstance } from '@auto-track/server'
import { TargetConfig } from './config'
import type { Context } from './context'

/** Keeps every Task pushed to it in memory, with its course, keyed by Task id, so repeated pushes replace */
export class ExampleTarget implements TargetProvider {
    readonly instanceId: string
    readonly config: TargetConfig
    readonly received = new Map<string, PushedTask>()
    pushes = 0
    private readonly ctx: Context

    constructor(ctx: Context, instance: TargetProviderInstance) {
        this.ctx = ctx
        this.instanceId = instance.id
        this.config = TargetConfig.parse(instance.config)
    }

    async push(task: PushedTask): Promise<void> {
        if (this.config.failOnTitle !== undefined && task.title.includes(this.config.failOnTitle)) {
            throw new Error(`Configured to fail on titles containing "${this.config.failOnTitle}"`)
        }

        this.pushes++
        this.received.set(task.id, task)
    }

    close(): void {
        this.ctx.log.info({ instance: this.instanceId, received: this.received.size }, "Example target closed")
    }
}

export function targetFactory(ctx: Context): TargetProviderFactory {
    return {
        validate: (instance) => {
            TargetConfig.parse(instance.config)
        },
        create: instance => new ExampleTarget(ctx, instance)
    }
}
