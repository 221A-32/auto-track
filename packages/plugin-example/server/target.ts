import {
    PushError, TargetAuthExpiredError,
    type PushedTask, type PushResult, type RemoteTask, type TargetProvider, type TargetProviderFactory, type TargetProviderInstance
} from '@auto-track/server'
import { TargetConfig } from './config'
import type { Context } from './context'

/** One task in the list the example target stands for */
export interface ReceivedTask {
    /** Title as a list with categories would show it */
    title: string
    /** The short name of the course, as a list with categories would file it; null if the course has none */
    category: string | null
    /** Counts how often the task was written */
    version: number
}

/**
 * A task list in memory. It shows what a real target does with a Task: lay it out its own way,
 * here with the short name of the course as a category or, with `prefixCourse`, in front of
 * the title; return an id and a version for the core to hand back; and report a task the
 * user deleted instead of creating it again.
 *
 * The list is lost with a restart, which a real one would not be. A Task the core knows
 * and the list does not is therefore written again under the id it had.
 */
export class ExampleTarget implements TargetProvider {
    readonly instanceId: string
    readonly config: TargetConfig
    /** Remote id -> task; the remote id is the id of the Task with a prefix */
    readonly received = new Map<string, ReceivedTask>()
    /** Remote ids deleted through the debug route, as a user deleting them in the list would */
    readonly deleted = new Set<string>()
    pushes = 0
    private readonly ctx: Context

    constructor(ctx: Context, instance: TargetProviderInstance) {
        this.ctx = ctx
        this.instanceId = instance.id
        this.config = TargetConfig.parse(instance.config)
    }

    async push(task: PushedTask, existing: RemoteTask | null): Promise<PushResult> {
        if (this.config.failOnTitle !== undefined && task.title.includes(this.config.failOnTitle)) {
            // Shown to the user as the reason, next to the Task in the Items page
            throw new PushError(`Configured to fail on titles containing "${this.config.failOnTitle}".`)
        }
        if (this.config.signedOut) {
            throw new TargetAuthExpiredError("The example target is configured as signed out. Edit it to sign in again.")
        }
        if (existing && this.deleted.has(existing.remoteId)) {
            return { removed: true }
        }

        const remoteId = existing?.remoteId ?? `example-${task.id}`
        const version = Number(existing?.version ?? 0) + 1
        const label = task.course.shortName ?? task.course.name

        this.pushes++
        this.received.set(remoteId, this.config.prefixCourse
            ? { title: `[${label}] ${task.title}`, category: null, version }
            : { title: task.title, category: label, version })

        return { remoteId, version: String(version) }
    }

    /** Changes with the one setting that decides how a Task is laid out, so that every Task is written again */
    fingerprint(): string {
        return this.config.prefixCourse ? "prefix" : "category"
    }

    /** @returns one line for the card of the target */
    describe(): string {
        return `In memory · course as ${this.config.prefixCourse ? "a prefix of the title" : "a category"}`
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
