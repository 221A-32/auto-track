import { createHash } from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import type { Course, PrismaClient, SourceCourse, SourceProviderInstance, Task } from '../generated/prisma/client'
import { Events } from '../plugins/events'
import { courseName } from './courses'
import type { ActiveTarget } from './providers'
import { PushError, TargetAuthExpiredError, type PushedTask, type RemoteTask } from './target-provider'

/*
 * How Tasks get from the database into targets.
 *
 * A Task is first asked to be excluded (`evTaskFilter`); an excluded one is published
 * nowhere. For each target, the core then looks at its record of the Task there, a
 * TaskTarget, and only calls the target when there is something to do: create the Task,
 * update it because its content changed, try again what failed, or ask again about a copy
 * the user held. What the target answers is written back to the record, so the next run,
 * also after a restart, starts from there.
 *
 * The record tells what was last written and how that went. Which remote task is the copy
 * of a Task is not the record's to say: the target tells by the anchor it wrote into it,
 * and the remote id in the record only saves it the search.
 */

/** A Task as stored, with the course of its source and the course of the user that one is part of */
export type StoredTask = Task & { sourceCourse: SourceCourse & { course: Course } }

/** Include that loads a Task as a `StoredTask` */
export const withCourse = { sourceCourse: { include: { course: true } } } as const

/** Shown for a failure whose cause may quote the config, so the cause is only logged */
const PUSH_FAILED = "Publishing failed. See the server log for the cause."

/**
 * @returns the Task as a target and the handlers of events receive it: with the names of its
 *          course as the user set them, or else as its source gives them
 */
export function toPushedTask({ sourceCourse, ...task }: StoredTask): PushedTask {
    return {
        ...task,
        course: {
            id: sourceCourse.course.id,
            shortName: sourceCourse.course.shortName,
            name: courseName(sourceCourse.course, sourceCourse),
            term: sourceCourse.term
        }
    }
}

/**
 * Ask the plugins whether a Task is excluded from every target.
 *
 * @returns what excludes it, e.g. the names of rules; empty if the Task is eligible
 * @post nothing persisted has changed
 */
export async function exclusionsOf(task: PushedTask): Promise<string[]> {
    // A copy, so a handler cannot change what is published or shown
    const ev = await Events.evTaskFilter.invoke(new Events.EventTaskFilter(structuredClone(task)))
    return ev.excludedBy
}

/** Whether a Task is still on its source, as far as the last pulls tell */
export type Availability = "PRESENT" | "MISSING" | "UNCONFIRMED"

/** What `availabilityOf` needs to know of the source of a Task */
export type PullState = Pick<SourceProviderInstance, "status" | "lastSuccessStartedAt" | "lastWindowFrom" | "lastWindowTo">

/**
 * Tell whether a Task is still on its source.
 *
 * - `PRESENT`: the last pull read the whole source and the Task was in it.
 * - `MISSING`: that pull should have yielded the Task and did not.
 * - `UNCONFIRMED`: it cannot be told: the source was removed or its last pull failed, or the
 *   Task is due outside the time span the source reads.
 *
 * @param task the Task
 * @param source the source of the Task, or null once it is removed
 */
export function availabilityOf(task: Pick<Task, "lastSyncedAt" | "due">, source: PullState | null): Availability {
    if (!source || source.status !== "OK" || source.lastSuccessStartedAt === null) {
        return "UNCONFIRMED"
    }
    if (task.lastSyncedAt >= source.lastSuccessStartedAt) {
        return "PRESENT"
    }

    const { lastWindowFrom: from, lastWindowTo: to } = source
    if (from !== null && to !== null && (task.due === null || task.due < from || task.due > to)) {
        return "UNCONFIRMED"
    }

    return "MISSING"
}

/**
 * Fingerprint of what a target is given to write. Two Tasks with the same one would be
 * written the same way, so a Task whose fingerprint did not change is not published again.
 *
 * @param task the Task as it would be handed to the target
 * @param providerFingerprint what the provider says about how it writes Tasks
 */
export function contentHash(task: PushedTask, providerFingerprint: string): string {
    const content = [
        providerFingerprint,
        task.title, task.brief, task.link, task.due?.toISOString() ?? null, task.done, task.type, task.sourceType,
        task.course.shortName, task.course.name, task.course.term
    ]

    return createHash("sha256").update(JSON.stringify(content)).digest("hex")
}

/** What a run did with the Tasks it was given, for one target */
export interface PublishCounts {
    /** Tasks written to the target for the first time */
    created: number
    /** Tasks whose copy in the target was brought up to date */
    updated: number
    /** Tasks whose copy already held the current content */
    unchanged: number
    /** Tasks a handler of `evTaskPush` kept from this target */
    excluded: number
    /** Tasks whose copy the user marked in the target as not to be updated; nothing was written */
    held: number
    failed: number
}

/** Where `publishToTarget` reports what it does not throw */
type Log = Pick<FastifyBaseLogger, "warn" | "error">

/** The part of the database `publishToTarget` uses */
type PublishStore = Pick<PrismaClient, "taskTarget" | "targetProviderInstance">

/**
 * Publish Tasks to one target and record what became of each.
 *
 * Each Task first goes through `evTaskPush`; a canceled one is not written to this target.
 * A Task that fails is recorded as failed, with a reason if the provider gave one, and the
 * rest are still published. If the target turns out not to accept its credentials any more,
 * the remaining Tasks are not attempted and count as failed.
 *
 * Afterwards the target is OK, in error, or in need of a sign-in, with one line on why.
 *
 * @param tasks the Tasks to publish; already without the ones excluded from every target
 * @returns what was done, counted per Task
 * @post every Task that was attempted has a TaskTarget telling how it went
 */
export async function publishToTarget(prisma: PublishStore, log: Log, target: ActiveTarget, tasks: PushedTask[]): Promise<PublishCounts> {
    const { instance, provider } = target
    const counts: PublishCounts = { created: 0, updated: 0, unchanged: 0, excluded: 0, held: 0, failed: 0 }

    const records = new Map((await prisma.taskTarget.findMany({ where: { targetId: instance.id } })).map(it => [ it.taskId, it ]))
    const key = (taskId: string) => ({ taskId_targetId: { taskId, targetId: instance.id } })

    let fingerprint = ""
    try {
        fingerprint = provider.fingerprint?.() ?? ""
    } catch (err) {
        log.warn({ err }, "The target could not tell how it writes tasks; assuming nothing changed")
    }

    /** Set once the target rejected its credentials; nothing more is attempted then */
    let signInRequired: string | null = null

    for (const task of tasks) {
        const record = records.get(task.id)

        // A copy, so a handler's changes reach neither other targets nor the database
        const ev = await Events.evTaskPush.invoke(new Events.EventTaskPush(structuredClone(task), target))
        if (ev.isCanceled()) {
            counts.excluded++
            continue
        }

        const hash = contentHash(ev.task, fingerprint)
        if (record?.state === "SYNCED" && record.contentHash === hash) {
            counts.unchanged++
            continue
        }
        if (signInRequired !== null) {
            counts.failed++
            continue
        }

        const existing: RemoteTask | null = record?.remoteId ? { remoteId: record.remoteId, version: record.version } : null

        try {
            const result = await provider.push(ev.task, existing)

            if ("held" in result) {
                if (!existing) {
                    throw new Error("The target held a task it has no copy of")
                }

                // What was last written stays on record. The target is asked again on every
                // run, so the Task is updated once the user takes the mark away
                await prisma.taskTarget.update({ where: key(task.id), data: { state: "HELD", lastError: null } })
                counts.held++
                continue
            }

            const written = {
                state: "SYNCED" as const,
                remoteId: result.remoteId,
                version: result.version ?? null,
                contentHash: hash,
                lastError: null,
                lastPushedAt: new Date()
            }
            await prisma.taskTarget.upsert({
                where: key(task.id),
                create: { taskId: task.id, targetId: instance.id, ...written },
                update: written
            })
            counts[(result.created ?? existing === null) ? "created" : "updated"]++
        } catch (err) {
            counts.failed++
            log.error({ err, task: task.id }, "Failed to push task")

            if (err instanceof TargetAuthExpiredError) {
                signInRequired = err.message
            }

            const reason = err instanceof PushError || err instanceof TargetAuthExpiredError ? err.message : PUSH_FAILED
            try {
                // Where the copy was stays on record, so the next attempt updates it instead of creating another
                await prisma.taskTarget.upsert({
                    where: key(task.id),
                    create: { taskId: task.id, targetId: instance.id, state: "FAILED", lastError: reason },
                    update: { state: "FAILED", lastError: reason }
                })
            } catch (recordErr) {
                log.error({ err: recordErr, task: task.id }, "Failed to record that a task could not be pushed")
            }
        }
    }

    const status = signInRequired !== null
        ? { status: "SIGN_IN_REQUIRED" as const, lastError: signInRequired }
        : counts.failed > 0
            ? { status: "ERROR" as const, lastError: `The last run could not publish ${counts.failed} ${counts.failed === 1 ? "item" : "items"}.` }
            : { status: "OK" as const, lastError: null }
    try {
        // A target that was removed meanwhile is left alone
        await prisma.targetProviderInstance.updateMany({ where: { id: instance.id }, data: status })
    } catch (err) {
        log.error({ err }, "Failed to record the outcome of publishing")
    }

    return counts
}
