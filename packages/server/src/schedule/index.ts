import type { AutoTrack } from '../core'
import type { Plugin } from '../plugins/plugin'
import type { MaybeAsync } from '../utils'

/**
 * Job body invoked by the Scheduler on every trigger.
 *
 * @post the job for this trigger is finished once the returned value (or Promise) settles
 */
export type ScheduledTaskCallback = MaybeAsync<() => void>

/** Largest period, and largest single setTimeout delay: the range of `ScheduledTask.periodMs` (Int4) */
const MAX_PERIOD = 2 ** 31 - 1

/** In-memory state of one ScheduledTask */
interface TaskState {
    createdBy: string
    label: string
    periodMs: number
    /** Timestamp in ms of the first trigger */
    startedAt: number
    /** Timestamp in ms of the next trigger */
    nextTriggerAt: number
    /** Timestamp in ms after which the task is no longer triggered, or null if it never expires */
    expireAt: number | null
    /** Job body; undefined while the owning plugin has not (re-)registered it, e.g. it is not loaded */
    callback?: ScheduledTaskCallback
    /** Job of the current trigger, if it has not settled yet */
    running: Promise<void> | null
}

function keyOf(createdBy: string, label: string): string {
    return `${createdBy}\0${label}`
}

/**
 * Runs periodic jobs registered by plugins and persists them as ScheduledTask
 * so that schedules survive restarts.
 *
 * Triggers missed while the app was down are skipped: on restore, `nextTriggerAt` is advanced
 * by `periodMs` until it is in the future, without invoking anything.
 */
export class Scheduler {
    private readonly app: AutoTrack
    private readonly tasks = new Map<string, TaskState>()
    /** Jobs that have not settled yet, awaited on shutdown */
    private readonly jobs = new Set<Promise<void>>()
    /** Database writes that have not settled yet, awaited on shutdown */
    private readonly writes = new Set<Promise<unknown>>()

    private dispatcher: Promise<void> | null = null
    private stopping = false
    /** Interrupts the dispatcher's current sleep */
    private wake: (() => void) | null = null

    /**
     * @param app application whose PrismaClient stores ScheduledTask
     */
    constructor(app: AutoTrack) {
        this.app = app
    }

    /**
     * Load persisted ScheduledTask records.
     *
     * Restored tasks have no callback until their plugin calls `schedule` again with the same label;
     * until then they keep their timing but nothing is invoked. Nothing is triggered before `start`.
     *
     * @pre PrismaClient is connected
     * @pre called at most once
     * @post every persisted ScheduledTask whose callback is registered is triggered at its `nextTriggerAt`
     */
    async restoreState(): Promise<void> {
        const prisma = this.app.getPrisma()
        const rows = await prisma.scheduledTask.findMany()
        const now = Date.now()

        for (const row of rows) {
            const key = keyOf(row.createdBy, row.label)
            const where = { createdBy: row.createdBy, label: row.label }

            // A schedule() that already ran is newer than the stored row
            if (this.tasks.has(key)) {
                continue
            }

            // Skip triggers missed while the app was down: step nextTriggerAt until it is in the future
            const stored = row.nextTriggerAt.getTime()
            const next = stored > now ? stored : stored + (Math.floor((now - stored) / row.periodMs) + 1) * row.periodMs
            const expireAt = row.expireAt?.getTime() ?? null

            if (expireAt !== null && next > expireAt) {
                this.persist(prisma.scheduledTask.deleteMany({ where }))
                continue
            }
            if (next !== stored) {
                this.persist(prisma.scheduledTask.updateMany({ where, data: { nextTriggerAt: new Date(next) } }))
            }

            this.tasks.set(key, {
                createdBy: row.createdBy,
                label: row.label,
                periodMs: row.periodMs,
                startedAt: row.startedAt.getTime(),
                nextTriggerAt: next,
                expireAt,
                running: null
            })
        }

        this.wake?.()
    }

    /**
     * Begin triggering jobs.
     *
     * @returns the dispatcher, which only settles after `stop` is called and every running job has settled
     * @pre called at most once
     */
    start(): Promise<void> {
        if (this.dispatcher) {
            throw new Error("Scheduler is already started")
        }

        this.dispatcher = this.dispatch()
        return this.dispatcher
    }

    /**
     * Stop triggering jobs and wait for running jobs and pending database writes to settle.
     *
     * @post no callback is invoked anymore
     * @post the Promise returned by `start` is resolved
     */
    async stop(): Promise<void> {
        this.stopping = true
        this.wake?.()

        await this.dispatcher
        await this.drain()
    }

    /**
     * Register a periodic job for a plugin.
     *
     * (`plugin.name`, `label`) identifies the task: an existing task with the same identity,
     * including one restored from the database, is replaced entirely.
     *
     * @param plugin plugin that owns the job, stored as `createdBy`
     * @param label name of the job, unique per plugin
     * @param period interval between triggers in milliseconds
     * @param startAt timestamp in milliseconds of the first trigger
     * @param expire time after which the job is no longer triggered
     * @param callback job body invoked on every trigger
     * @pre `plugin` is loaded by PluginManager
     * @pre 0 < `period` <= 2^31 - 1, the range of `ScheduledTask.periodMs`
     * @post a ScheduledTask identified by (`plugin`, `label`) is persisted
     * @post `callback` is invoked at `startAt` and then every `period` ms until `expire`
     */
    schedule(plugin: Plugin, label: string, period: number, startAt: number, expire: Date, callback: ScheduledTaskCallback): Promise<void>

    /**
     * Register a periodic job for a plugin that never expires.
     *
     * Replaces an existing task with the same (`plugin.name`, `label`), including a restored one.
     *
     * @param plugin plugin that owns the job, stored as `createdBy`
     * @param label name of the job, unique per plugin
     * @param period interval between triggers in milliseconds
     * @param startAt timestamp in milliseconds of the first trigger
     * @param callback job body invoked on every trigger
     * @pre `plugin` is loaded by PluginManager
     * @pre 0 < `period` <= 2^31 - 1, the range of `ScheduledTask.periodMs`
     * @post a ScheduledTask identified by (`plugin`, `label`) is persisted with no `expireAt`
     * @post `callback` is invoked at `startAt` and then every `period` ms
     */
    schedule(plugin: Plugin, label: string, period: number, startAt: number, callback: ScheduledTaskCallback): Promise<void>

    /**
     * Register a periodic job for a plugin that starts now and never expires.
     *
     * Replaces an existing task with the same (`plugin.name`, `label`), including a restored one.
     *
     * @param plugin plugin that owns the job, stored as `createdBy`
     * @param label name of the job, unique per plugin
     * @param period interval between triggers in milliseconds
     * @param callback job body invoked on every trigger
     * @pre `plugin` is loaded by PluginManager
     * @pre 0 < `period` <= 2^31 - 1, the range of `ScheduledTask.periodMs`
     * @post a ScheduledTask identified by (`plugin`, `label`) is persisted with no `expireAt`
     * @post `callback` is invoked now and then every `period` ms
     */
    schedule(plugin: Plugin, label: string, period: number, callback: ScheduledTaskCallback): Promise<void>

    async schedule(
        plugin: Plugin,
        label: string,
        period: number,
        ...rest: [ScheduledTaskCallback] | [number, ScheduledTaskCallback] | [number, Date, ScheduledTaskCallback]
    ): Promise<void> {
        const [ startAt, expire, callback ] = rest.length === 1
            ? [ undefined, undefined, rest[0] ]
            : rest.length === 2
                ? [ rest[0], undefined, rest[1] ]
                : rest

        if (!Number.isInteger(period) || period <= 0 || period > MAX_PERIOD) {
            throw new RangeError(`period must be an integer in (0, ${MAX_PERIOD}], got ${period}`)
        }
        if (startAt !== undefined && !Number.isFinite(startAt)) {
            throw new RangeError(`startAt must be a finite timestamp, got ${startAt}`)
        }

        const key = keyOf(plugin.name, label)
        const first = startAt ?? Date.now()
        const task: TaskState = {
            createdBy: plugin.name,
            label,
            periodMs: period,
            startedAt: first,
            nextTriggerAt: first,
            expireAt: expire?.getTime() ?? null,
            callback,
            // A trigger of the replaced task may still be running; keep it so triggers don't overlap
            running: this.tasks.get(key)?.running ?? null
        }

        this.tasks.set(key, task)

        const data = {
            periodMs: task.periodMs,
            startedAt: new Date(task.startedAt),
            nextTriggerAt: new Date(task.nextTriggerAt),
            expireAt: task.expireAt === null ? null : new Date(task.expireAt)
        }

        await this.track(this.app.getPrisma().scheduledTask.upsert({
            where: { createdBy_label: { createdBy: task.createdBy, label } },
            create: { createdBy: task.createdBy, label, ...data },
            update: data
        }))

        this.wake?.()
    }

    /**
     * Remove a periodic job of a plugin. A trigger of it that is already running is not interrupted.
     *
     * @param plugin plugin that owns the job
     * @param label name of the job
     * @pre a job identified by (`plugin`, `label`) was registered via `schedule`
     * @post the ScheduledTask identified by (`plugin`, `label`) is deleted and its callback is no longer invoked
     */
    async remove(plugin: Plugin, label: string): Promise<void> {
        this.tasks.delete(keyOf(plugin.name, label))
        this.wake?.()

        await this.track(this.app.getPrisma().scheduledTask.deleteMany({
            where: { createdBy: plugin.name, label }
        }))
    }

    /**
     * @param plugin plugin that owns the job
     * @param label name of the job
     * @returns when the job is triggered next, or null if there is no such job
     * @post the schedule is unchanged
     */
    nextTrigger(plugin: Plugin, label: string): Date | null {
        const task = this.tasks.get(keyOf(plugin.name, label))
        return task ? new Date(task.nextTriggerAt) : null
    }

    private async dispatch(): Promise<void> {
        while (!this.stopping) {
            const now = Date.now()
            let next = Infinity

            for (const task of [ ...this.tasks.values() ]) {
                if (task.nextTriggerAt <= now) {
                    this.trigger(task, now)
                }

                // trigger() may have expired and removed the task
                if (this.tasks.has(keyOf(task.createdBy, task.label))) {
                    next = Math.min(next, task.nextTriggerAt)
                }
            }

            await this.sleep(next - Date.now())
        }

        await this.drain()
    }

    /** Fires one due trigger of `task` and advances it to its next slot after `now` */
    private trigger(task: TaskState, now: number): void {
        const key = keyOf(task.createdBy, task.label)
        const due = task.nextTriggerAt

        if (task.expireAt !== null && due > task.expireAt) {
            this.tasks.delete(key)
            this.persist(this.app.getPrisma().scheduledTask.deleteMany({
                where: { createdBy: task.createdBy, label: task.label }
            }))
            return
        }

        // Skip every slot missed while the app was down or the event loop was busy
        const missed = Math.floor((now - due) / task.periodMs)
        task.nextTriggerAt = due + (missed + 1) * task.periodMs

        this.persist(this.app.getPrisma().scheduledTask.updateMany({
            where: { createdBy: task.createdBy, label: task.label },
            data: { nextTriggerAt: new Date(task.nextTriggerAt) }
        }))

        this.run(task)
    }

    private run(task: TaskState): void {
        const callback = task.callback
        if (!callback) {
            return
        }

        if (task.running) {
            this.log.warn({ plugin: task.createdBy, label: task.label }, "Scheduled task is still running, skipping this trigger")
            return
        }

        const job = (async () => {
            try {
                await callback()
            } catch (e) {
                this.log.error({ err: e, plugin: task.createdBy, label: task.label }, "Scheduled task failed")
            }
        })()

        task.running = job
        this.jobs.add(job)
        void job.finally(() => {
            // schedule() may have replaced the task meanwhile and handed the running job to the new one
            for (const it of [ task, this.tasks.get(keyOf(task.createdBy, task.label)) ]) {
                if (it?.running === job) {
                    it.running = null
                }
            }
            this.jobs.delete(job)
        })
    }

    /** Sleeps up to `ms` (Infinity = until woken), or until `wake` is called */
    private sleep(ms: number): Promise<void> {
        if (this.stopping) {
            return Promise.resolve()
        }

        return new Promise((resolve) => {
            const timer = Number.isFinite(ms)
                ? setTimeout(() => done(), Math.max(0, Math.min(ms, MAX_PERIOD)))
                : null

            const done = () => {
                if (timer) {
                    clearTimeout(timer)
                }
                this.wake = null
                resolve()
            }

            this.wake = done
        })
    }

    /** Runs a database write in the background, logging failures */
    private persist(write: Promise<unknown>): void {
        this.track(write).catch((e: unknown) => {
            this.log.error({ err: e }, "Failed to persist scheduled task state")
        })
    }

    /** Remembers a database write until it settles, so `stop` can wait for it */
    private track<T>(write: Promise<T>): Promise<T> {
        this.writes.add(write)
        // The caller handles the rejection; this branch only must not raise an unhandled one
        write.finally(() => this.writes.delete(write)).catch(() => undefined)
        return write
    }

    private async drain(): Promise<void> {
        while (this.jobs.size > 0 || this.writes.size > 0) {
            await Promise.allSettled([ ...this.jobs, ...this.writes ])
        }
    }

    private get log() {
        return this.app.getFastify().log
    }
}
