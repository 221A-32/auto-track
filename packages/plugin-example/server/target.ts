import { randomUUID } from 'node:crypto'
import {
    anchorOf, PushError, TargetAuthExpiredError,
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
    /** The anchor of the Task it is the copy of; null once the user removed it, as through the debug route */
    anchor: string | null
    /** Whether the user marked it as not to be updated any more; a real list might use a category for that */
    held: boolean
}

/**
 * A task list in memory. It shows what a real target does with a Task: lay it out its own way,
 * here with the short name of the course as a category or, with `prefixCourse`, in front of
 * the title; write the anchor of the Task into the task it makes, and only update a task
 * that still carries it; leave a task the user holds as it is; and return an id and a
 * version for the core to hand back.
 *
 * The list is lost with a restart, which a real one would not be. A Task that changes
 * afterwards is then created again, like one the user deleted.
 */
export class ExampleTarget implements TargetProvider {
    readonly instanceId: string
    readonly config: TargetConfig
    /** Remote id -> task */
    readonly received = new Map<string, ReceivedTask>()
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

        // The task the core points to is only the copy of this Task while it carries its anchor
        const anchor = anchorOf(task)
        const found = existing ? this.received.get(existing.remoteId) : undefined
        const copy = existing && found?.anchor === anchor ? { remoteId: existing.remoteId, task: found } : null
        if (copy?.task.held) {
            return { held: true }
        }

        const remoteId = copy?.remoteId ?? `example-${randomUUID()}`
        const version = (copy?.task.version ?? 0) + 1
        const label = task.course.shortName ?? task.course.name

        this.pushes++
        this.received.set(remoteId, {
            ...(this.config.prefixCourse
                ? { title: `[${label}] ${task.title}`, category: null }
                : { title: task.title, category: label }),
            version,
            anchor,
            held: false
        })

        return { remoteId, version: String(version), created: copy === null }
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
