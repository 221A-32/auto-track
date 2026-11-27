import { randomUUID } from 'node:crypto'
import z from 'zod'
import type { AutoTrack } from '..'
import { getPluginConfig, savePluginConfig } from '../../plugins/configure'
import { Events } from '../../plugins/events'
import { defineBuiltinPlugin, type Plugin } from '../../plugins/plugin'
import { getAppInstance } from '../../main'
import type { ActiveSource } from '../providers'
import { SourceAuthExpiredError } from '../source-provider'
import type { PushedTask } from '../target-provider'
import { exclusionsOf, publishToTarget, toPushedTask, withCourse, type PublishCounts } from '../publish'
import type { StudentTask } from '../task'

let pluginInstance!: Plugin

/** Label of the job that starts scheduled runs */
const JOB = "Sync Tasks to Platforms"

/** Shortest interval between scheduled runs, in milliseconds; short enough to watch the sync work while developing */
export const MIN_PERIOD = 1000

/** Longest interval between scheduled runs, in milliseconds: what the Scheduler can hold */
export const MAX_PERIOD = 2 ** 31 - 1

const SyncConfig = z.object({
    /** Interval between scheduled runs in milliseconds; one hour unless configured */
    period: z.number().int().min(MIN_PERIOD).max(MAX_PERIOD).default(60 * 60 * 1000),
    /** Whether runs are started on a schedule at all; manual runs always work */
    enabled: z.boolean().default(true)
})

type SyncConfig = z.infer<typeof SyncConfig>

/** When runs are started automatically */
export interface SyncSchedule {
    /** Whether runs are started on a schedule */
    enabled: boolean
    /** Interval between scheduled runs in milliseconds */
    periodMs: number
    /** When the next scheduled run starts, or null if there is none */
    nextRunAt: Date | null
}

/** The settings the schedule currently follows; the saved ones can differ if they are not valid */
let applied: SyncConfig = SyncConfig.parse({})

/**
 * (Re-)register or remove the job that starts scheduled runs, according to `cfg`.
 *
 * @param firstAt timestamp in ms of the first trigger
 */
async function applySchedule(app: AutoTrack, cfg: SyncConfig, firstAt: number): Promise<void> {
    applied = cfg

    if (!cfg.enabled) {
        await app.getScheduler().remove(pluginInstance, JOB)
        return
    }

    // A trigger that falls into another run is skipped; the Scheduler waits for the one it started
    await app.getScheduler().schedule(pluginInstance, JOB, cfg.period, firstAt, async () => {
        await startSync("scheduled")?.done
    })
}

/**
 * @returns when runs are started automatically
 * @pre `runApp` has resolved
 * @post the schedule is unchanged
 */
export function getSyncSchedule(): SyncSchedule {
    return {
        enabled: applied.enabled,
        periodMs: applied.period,
        nextRunAt: getAppInstance().getScheduler().nextTrigger(pluginInstance, JOB)
    }
}

/**
 * Change when runs are started automatically. It takes effect at once: the next
 * scheduled run starts one interval from now, or never if the schedule is turned off.
 *
 * @param schedule whether runs are scheduled, and their interval in milliseconds
 * @returns the schedule now in effect
 * @throws RangeError if the interval is not an integer between `MIN_PERIOD` and `MAX_PERIOD`
 * @pre `runApp` has resolved
 * @post the schedule is persisted and survives a restart
 */
export async function setSyncSchedule(schedule: Pick<SyncSchedule, "enabled" | "periodMs">): Promise<SyncSchedule> {
    const cfg = SyncConfig.safeParse({ period: schedule.periodMs, enabled: schedule.enabled })
    if (!cfg.success) {
        throw new RangeError(`The interval must be a whole number of milliseconds between ${MIN_PERIOD} and ${MAX_PERIOD}`)
    }

    // Saving fires `evPluginConfigUpdate`, whose handler below applies the schedule
    await savePluginConfig(pluginInstance, cfg.data)

    return getSyncSchedule()
}

/** Counts of one source's pull */
interface PullResult {
    /** Tasks created or replaced */
    saved: number
    /** Tasks a handler of `evTaskCreate` canceled */
    canceled: number
    failed: number
    /** Whether the pull itself failed, so the source may not have been read completely */
    broken: boolean
}

/** Shown for a failed pull whose cause may quote the config, so the cause is only logged */
const PULL_FAILED = "The last fetch failed. See the server log for the cause."

/** When a pull started and, for a source that only reads a window of time, which one */
interface PullSpan {
    startedAt: Date
    window: { from: Date; to: Date } | null
}

/**
 * Record the outcome of a pull on the source: OK, or stale or expired with one line on why.
 * A successful pull also records when it started and what it covered, which tells afterwards
 * which Tasks it should have yielded. A source that was removed meanwhile is left alone; a
 * failure to record is only logged.
 */
async function recordPull(app: AutoTrack, sourceId: string, error: unknown, span: PullSpan): Promise<void> {
    const data = error === null
        ? {
                status: "OK" as const,
                lastSuccessAt: new Date(),
                lastError: null,
                lastSuccessStartedAt: span.startedAt,
                lastWindowFrom: span.window?.from ?? null,
                lastWindowTo: span.window?.to ?? null
            }
        : error instanceof SourceAuthExpiredError
            ? { status: "EXPIRED" as const, lastError: error.message }
            : { status: "STALE" as const, lastError: PULL_FAILED }

    try {
        await app.getPrisma().sourceProviderInstance.updateMany({ where: { id: sourceId }, data })
    } catch (err) {
        app.getFastify().log.error({ err, source: sourceId }, "Failed to record the outcome of a pull")
    }
}

/**
 * Pull every Task of one source into the database through `addTask`, which replaces the
 * Task already known by (source, identifier). Tasks are attributed to the source's plugin.
 *
 * A Task that fails is logged and skipped; if the pull itself fails, the Tasks
 * pulled so far are kept and the rest of the source is skipped. The outcome is recorded
 * on the source as its status.
 */
async function pullSource(app: AutoTrack, { instance, provider }: ActiveSource): Promise<PullResult> {
    const log = app.getFastify().log.child({ source: instance.id, plugin: instance.pluginId })
    const owner = app.getPluginManager().getPlugin(instance.pluginId) ?? pluginInstance
    const result: PullResult = { saved: 0, canceled: 0, failed: 0, broken: false }
    let error: unknown = null
    const span: PullSpan = { startedAt: new Date(), window: null }

    try {
        span.window = provider.pullWindow?.() ?? null

        for await (const pulled of provider.pullStreaming()) {
            // The provider does not know which instance it was built for
            const task: StudentTask = { ...pulled, source: instance.id }

            try {
                if (await app.addTask(owner, task) === null) {
                    result.canceled++
                } else {
                    result.saved++
                }
            } catch (err) {
                result.failed++
                log.error({ err, identifier: task.identifier }, "Failed to save pulled task")
            }
        }
    } catch (err) {
        // `null` means success below, so a provider throwing a nullish value still counts as failed
        error = err ?? new Error("The provider threw nothing")
        result.broken = true
        log.error({ err }, "Pull failed; keeping the tasks pulled before the failure")
    }

    await recordPull(app, instance.id, error, span)

    return result
}

/** What started a run */
export type RunTrigger = "manual" | "scheduled"

/** Limits a run to one source or one target; both null for a full run */
export interface RunScope {
    /** The only source to pull, or null to pull every active source */
    sourceId: string | null
    /** The only target to push to, or null to push to every active target; if set, no source is pulled */
    targetId: string | null
}

/** What one run did with one source */
export interface SourceRunResult {
    sourceId: string
    /** Label of the source when the run started; kept so the result still reads well once the source is removed */
    label: string
    /** Tasks created or replaced */
    saved: number
    /** Pulled Tasks a handler of `evTaskCreate` canceled */
    canceled: number
    /** Pulled Tasks that could not be saved */
    failed: number
    /** False if the pull itself failed, so the source may not have been read completely */
    ok: boolean
}

/** What one run did with one target, counted per Task */
export interface TargetRunResult extends PublishCounts {
    targetId: string
    /** Label of the target when the run started */
    label: string
}

/** Counts of one sync run */
export interface RunResult {
    /** Number of sources pulled */
    sources: number
    /** Sources whose pull failed, so they may not have been read completely */
    sourcesFailed: number
    /** Number of targets pushed to */
    targets: number
    /** Tasks created or replaced */
    saved: number
    /** Pulled Tasks a handler of `evTaskCreate` canceled */
    canceled: number
    /** Pulled Tasks that could not be saved */
    pullFailed: number
    /** Number of Tasks considered for publishing: every Task of a source that still exists */
    tasks: number
    /** Of those, the ones excluded from every target, e.g. by a rule */
    excluded: number
    /** Counted per (Task, target): written for the first time */
    created: number
    /** Counted per (Task, target): brought up to date */
    updated: number
    /** Counted per (Task, target): already up to date, so nothing was written */
    unchanged: number
    /** Counted per (Task, target) */
    pushFailed: number
    /** The same counts for each source pulled, in the order they were pulled */
    sourceResults: SourceRunResult[]
    /** The same counts for each target pushed to */
    targetResults: TargetRunResult[]
}

/** One sync run, in progress or over */
export interface SyncRun {
    id: string
    trigger: RunTrigger
    scope: RunScope
    /** `finished`: went through every step, see `result`; `failed`: the run itself threw */
    status: "running" | "finished" | "failed"
    startedAt: Date
    /** Null while the run is in progress */
    finishedAt: Date | null
    /** Null unless `status` is `finished` */
    result: RunResult | null
}

/** A run that was just started */
export interface StartedRun {
    run: SyncRun
    /** Settles, never rejecting, once the run is over */
    done: Promise<void>
}

/** Number of runs `listSyncRuns` remembers */
const MAX_HISTORY = 10

const FULL_RUN: RunScope = { sourceId: null, targetId: null }

/** Newest first; kept in memory only */
const history: SyncRun[] = []
let current: StartedRun | null = null

/**
 * One sync run: pull the active sources in `scope` into the database, then push every Task
 * to the active targets in `scope`.
 *
 * Between the two, `evTaskFilter` is fired for every Task, so plugins can exclude one from
 * every target; before each push `evTaskPush` is fired, so they can keep one from a single target.
 *
 * Sources run one after another; targets run concurrently and independently, so a failing
 * target never affects another. Every target receives the same collection. The core keeps
 * a record of each Task in each target, so a target is only called for what is new, changed
 * or failed, and is handed the copy it made earlier; see `publish.ts`. Overlapping runs are
 * prevented by `startSync`.
 */
async function onSync(scope: RunScope): Promise<RunResult> {
    const app = getAppInstance()
    const log = app.getFastify().log.child({ plugin: pluginInstance.name })
    const startedAt = Date.now()

    const sources = scope.targetId !== null
        ? []
        : app.getActiveSources().filter(it => scope.sourceId === null || it.instance.id === scope.sourceId)
    const targets = app.getActiveTargets().filter(it => scope.targetId === null || it.instance.id === scope.targetId)

    const pulled = { saved: 0, canceled: 0, failed: 0, broken: 0 }
    const sourceResults: SourceRunResult[] = []
    for (const source of sources) {
        const result = await pullSource(app, source)
        sourceResults.push({
            sourceId: source.instance.id,
            label: source.instance.label,
            saved: result.saved,
            canceled: result.canceled,
            failed: result.failed,
            ok: !result.broken
        })
        pulled.broken += result.broken ? 1 : 0
        pulled.saved += result.saved
        pulled.canceled += result.canceled
        pulled.failed += result.failed
    }

    // A Task whose source was removed is kept as it is: there is nothing left to update it from
    const stored = await app.getPrisma().task.findMany({ where: { sourceId: { not: null } }, include: withCourse })
    const tasks = stored.map(toPushedTask)

    // Asked once per Task, so that every target publishes the same collection
    const eligible: PushedTask[] = []
    for (const task of tasks) {
        if ((await exclusionsOf(task)).length === 0) {
            eligible.push(task)
        }
    }

    const published = await Promise.all(targets.map((it) => {
        const targetLog = app.getFastify().log.child({ target: it.instance.id, plugin: it.instance.pluginId })
        return publishToTarget(app.getPrisma(), targetLog, it, eligible)
    }))
    const sum = (key: keyof PublishCounts) => published.reduce((acc, it) => acc + it[key], 0)

    const result: RunResult = {
        sources: sources.length,
        sourcesFailed: pulled.broken,
        targets: targets.length,
        saved: pulled.saved,
        canceled: pulled.canceled,
        pullFailed: pulled.failed,
        tasks: tasks.length,
        excluded: tasks.length - eligible.length,
        created: sum("created"),
        updated: sum("updated"),
        unchanged: sum("unchanged"),
        pushFailed: sum("failed"),
        sourceResults,
        targetResults: targets.map((it, i) => ({ targetId: it.instance.id, label: it.instance.label, ...published[i]! }))
    }

    log.info({ ...scope, ...result, tookMs: Date.now() - startedAt }, "Sync finished")

    return result
}

/**
 * Start a sync run unless one is in progress.
 *
 * @param trigger what started the run
 * @param scope limits the run to one source or one target; a full run by default
 * @returns the started run, or null if a run is already in progress
 * @pre `runApp` has resolved
 * @post if the result is not null, the run is first in `listSyncRuns` and no other run
 *       can start until its `done` settles
 */
export function startSync(trigger: RunTrigger, scope: RunScope = FULL_RUN): StartedRun | null {
    if (current) {
        return null
    }

    const run: SyncRun = {
        id: randomUUID(),
        trigger,
        scope,
        status: "running",
        startedAt: new Date(),
        finishedAt: null,
        result: null
    }

    history.unshift(run)
    history.length = Math.min(history.length, MAX_HISTORY)

    const done = onSync(scope)
        .then((result) => {
            run.result = result
            run.status = "finished"
        }, (err: unknown) => {
            run.status = "failed"
            getAppInstance().getFastify().log.error({ err, run: run.id }, "Sync failed")
        })
        .finally(() => {
            run.finishedAt = new Date()
            current = null
        })

    current = { run, done }
    return current
}

/**
 * @param limit largest number of runs to return
 * @returns the most recent runs, newest first; at most the last 10, and none from before a restart
 */
export function listSyncRuns(limit: number = MAX_HISTORY): SyncRun[] {
    return history.slice(0, limit)
}

function onLoad(this: Plugin) {
    pluginInstance = this

    Events.evEventServerReady.register(async ({ app }) => {
        const cfg = SyncConfig.safeParse(await getPluginConfig(this))
        if (!cfg.success) {
            // Better to sync on the default schedule than not at all
            app.getFastify().log.warn({ plugin: this.name }, "The saved sync settings are not valid; using the defaults")
        }

        await applySchedule(app, cfg.data ?? SyncConfig.parse({}), Date.now())
    })

    // Settings changed, here or through the plugin config of the API: apply them without a restart
    Events.evPluginConfigUpdate.register(async ({ plugin, config }) => {
        if (plugin.name !== this.name) {
            return
        }

        const cfg = SyncConfig.safeParse(config)
        if (!cfg.success) {
            getAppInstance().getFastify().log.warn({ plugin: this.name }, "Ignoring sync settings that are not valid; the schedule is unchanged")
            return
        }

        // Not at once: changing the interval is no request for a run
        await applySchedule(getAppInstance(), cfg.data, Date.now() + cfg.data.period)
    })

    // Lets a manually started run finish before providers and the database are closed
    Events.evServerShutdown.register(async () => {
        await current?.done
    })
}

export const builtinSyncPlugin: Plugin = defineBuiltinPlugin({
    name: "builtin:Sync",
    version: "1.0",
    author: [ "lamadaemon" ],
    onLoad
})
