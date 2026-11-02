import type { Plugin } from '../plugins/plugin'

/**
 * Job body invoked by the Scheduler on every trigger.
 *
 * @post the job for this trigger is finished once the returned value (or Promise) settles
 */
export type ScheduledTaskCallback = () => (Promise<void> | void)

// Stub Type
// TODO Complete this class/interface/type
/**
 * Runs periodic jobs registered by plugins and persists them as ScheduledTask
 * so that schedules survive restarts.
 */
export interface Scheduler {
    /**
     * Load persisted ScheduledTask records and begin triggering jobs.
     *
     * @pre PrismaClient is connected
     * @pre called at most once
     * @post every persisted ScheduledTask whose callback is registered is triggered at its `nextTriggerAt`
     */
    start(): Promise<void>

    /**
     * Register a periodic job for a plugin.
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

    /**
     * Remove a periodic job of a plugin.
     *
     * @param plugin plugin that owns the job
     * @param label name of the job
     * @pre a job identified by (`plugin`, `label`) was registered via `schedule`
     * @post the ScheduledTask identified by (`plugin`, `label`) is deleted and its callback is no longer invoked
     */
    remove(plugin: Plugin, label: string): Promise<void>
}
