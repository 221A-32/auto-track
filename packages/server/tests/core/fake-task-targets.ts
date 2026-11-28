import type { PrismaClient } from '../../src/generated/prisma/client'

/** A record of a Task in a target, as far as the core reads and writes it */
export interface TaskTargetRow {
    taskId: string
    targetId: string
    remoteId: string | null
    version: string | null
    state: "SYNCED" | "FAILED" | "HELD"
    contentHash: string | null
    lastError: string | null
    lastPushedAt: Date | null
}

/**
 * The TaskTarget table and the status of targets in memory, answering what the core asks of
 * them the way the database does.
 */
export function fakeTaskTargets() {
    const rows = new Map<string, TaskTargetRow>()
    /** Target id -> what was last recorded as its status */
    const statuses = new Map<string, { status: string; lastError: string | null }>()
    const keyOf = (taskId: string, targetId: string) => `${taskId} ${targetId}`

    const prisma = {
        taskTarget: {
            // Copies, as from a database: what was read does not change with a later write
            findMany: async ({ where }: { where: { targetId: string } }) => {
                return [ ...rows.values() ].filter(it => it.targetId === where.targetId).map(it => ({ ...it }))
            },
            upsert: async ({ where, create, update }: {
                where: { taskId_targetId: { taskId: string; targetId: string } }
                create: Partial<TaskTargetRow> & Pick<TaskTargetRow, "taskId" | "targetId" | "state">
                update: Partial<TaskTargetRow>
            }) => {
                const key = keyOf(where.taskId_targetId.taskId, where.taskId_targetId.targetId)
                const existing = rows.get(key)
                const row = existing
                    ? { ...existing, ...update }
                    : { remoteId: null, version: null, contentHash: null, lastError: null, lastPushedAt: null, ...create }
                rows.set(key, row)
                return row
            },
            update: async ({ where, data }: { where: { taskId_targetId: { taskId: string; targetId: string } }; data: Partial<TaskTargetRow> }) => {
                const key = keyOf(where.taskId_targetId.taskId, where.taskId_targetId.targetId)
                const row = { ...rows.get(key)!, ...data }
                rows.set(key, row)
                return row
            }
        },
        targetProviderInstance: {
            updateMany: async ({ where, data }: { where: { id: string }; data: { status: string; lastError: string | null } }) => {
                statuses.set(where.id, data)
            }
        }
    }

    return {
        prisma: prisma as unknown as Pick<PrismaClient, "taskTarget" | "targetProviderInstance">,
        /** The record of a Task in a target, or undefined if there is none */
        record: (taskId: string, targetId: string) => rows.get(keyOf(taskId, targetId)),
        /** Puts a record in place, as an earlier run or the user deleting a task would have left it */
        put: (row: Partial<TaskTargetRow> & Pick<TaskTargetRow, "taskId" | "targetId" | "state">) => {
            rows.set(keyOf(row.taskId, row.targetId), { remoteId: null, version: null, contentHash: null, lastError: null, lastPushedAt: null, ...row })
        },
        statuses,
        size: () => rows.size
    }
}
