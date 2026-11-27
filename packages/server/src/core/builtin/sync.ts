import z from 'zod'
import type { AutoTrack } from '..'
import { getPluginConfig } from '../../plugins/configure'
import { Events } from '../../plugins/events'
import { defineBuiltinPlugin, type Plugin } from '../../plugins/plugin'
import { getAppInstance } from '../../main'
import type { Task } from '../../generated/prisma/client'
import type { ActiveSource, ActiveTarget } from '../providers'
import type { StudentTask } from '../task'

let pluginInstance!: Plugin

const SyncConfig = z.object({
    period: z.number()
})

type SyncConfig = z.infer<typeof SyncConfig>

/** Counts of one source's pull */
interface PullResult {
    created: number
    updated: number
    failed: number
}

/**
 * Pull every Task of one source into the database.
 *
 * A Task already known by (source, identifier) gets its source-owned fields updated;
 * an unknown one is created through `addTask`, attributed to the source's plugin.
 * A Task that fails is logged and skipped; if the pull itself fails, the Tasks
 * pulled so far are kept and the rest of the source is skipped.
 */
async function pullSource(app: AutoTrack, { instance, provider }: ActiveSource): Promise<PullResult> {
    const log = app.getFastify().log.child({ source: instance.id, plugin: instance.pluginId })
    const owner = app.getPluginManager().getPlugin(instance.pluginId) ?? pluginInstance
    const result: PullResult = { created: 0, updated: 0, failed: 0 }

    try {
        for await (const pulled of provider.pullStreaming()) {
            // The provider does not know which instance it was built for
            const task: StudentTask = { ...pulled, source: instance.id }

            try {
                const id = await app.resolveTaskId(task.source, task.identifier)

                if (id === null) {
                    if (await app.addTask(owner, task) !== null) {
                        result.created++
                    }
                } else {
                    await app.getPrisma().task.update({
                        where: { id },
                        data: {
                            lastSyncedAt: new Date(),
                            title: task.title,
                            brief: task.brief,
                            link: task.link,
                            due: new Date(task.due),
                            done: task.done,
                            type: task.type,
                            courseId: task.course
                        }
                    })
                    result.updated++
                }
            } catch (err) {
                result.failed++
                log.error({ err, identifier: task.identifier }, "Failed to save pulled task")
            }
        }
    } catch (err) {
        log.error({ err }, "Pull failed; keeping the tasks pulled before the failure")
    }

    return result
}

/** Counts of one target's push */
interface PushResult {
    pushed: number
    excluded: number
    failed: number
}

/**
 * Push every Task to one target. Each Task first goes through `evTaskPush`; a canceled one
 * is not pushed to this target. A Task that fails is logged and the rest are still pushed.
 */
async function pushTarget(app: AutoTrack, target: ActiveTarget, tasks: Task[]): Promise<PushResult> {
    const { instance, provider } = target
    const log = app.getFastify().log.child({ target: instance.id, plugin: instance.pluginId })
    const result: PushResult = { pushed: 0, excluded: 0, failed: 0 }

    for (const task of tasks) {
        // A copy, so a handler's changes reach neither other targets nor the database
        const ev = await Events.evTaskPush.invoke(new Events.EventTaskPush(structuredClone(task), target))
        if (ev.isCanceled()) {
            result.excluded++
            continue
        }

        try {
            await provider.push(ev.task)
            result.pushed++
        } catch (err) {
            result.failed++
            log.error({ err, task: task.id }, "Failed to push task")
        }
    }

    return result
}

/**
 * One sync run: pull every active source into the database, then push every Task
 * to every active target.
 *
 * Before each push `evTaskPush` is fired, so plugins can exclude a Task from a target.
 *
 * Sources run one after another; targets run concurrently and independently, so a failing
 * target never affects another. Every target receives the same collection, so a target
 * must recognise Tasks it already pushed (e.g. by `Task.id`) and update them instead of
 * creating duplicates. Overlapping runs are prevented by the Scheduler.
 */
async function onSync(): Promise<void> {
    const app = getAppInstance()
    const log = app.getFastify().log.child({ plugin: pluginInstance.name })
    const startedAt = Date.now()

    const pulled: PullResult = { created: 0, updated: 0, failed: 0 }
    for (const source of app.getActiveSources()) {
        const result = await pullSource(app, source)
        pulled.created += result.created
        pulled.updated += result.updated
        pulled.failed += result.failed
    }

    const tasks = await app.getPrisma().task.findMany()
    const targets = app.getActiveTargets()
    const pushes = await Promise.all(targets.map(it => pushTarget(app, it, tasks)))
    const sum = (key: keyof PushResult) => pushes.reduce((acc, it) => acc + it[key], 0)

    log.info({
        sources: app.getActiveSources().length,
        targets: targets.length,
        ...pulled,
        tasks: tasks.length,
        pushed: sum("pushed"),
        pushExcluded: sum("excluded"),
        pushFailed: sum("failed"),
        tookMs: Date.now() - startedAt
    }, "Sync finished")
}

function onLoad(this: Plugin) {
    pluginInstance = this

    Events.evEventServerReady.register(async ({ app }) => {
        const cfg = SyncConfig.parse(await getPluginConfig(this))
        await app.getScheduler().schedule(this, "Sync Tasks to Platforms", cfg.period, onSync)
    })
}

export const builtinSyncPlugin: Plugin = defineBuiltinPlugin({
    name: "builtin:Sync",
    version: "1.0",
    author: [ "lamadaemon" ],
    onLoad
})
