import type { PushedTask } from '@auto-track/server'
import { ACCOUNT, tokenCache } from './fake-msal'

export const PLUGIN = "@auto-track/plugin-mstd"

export const VANCOUVER = { timeZone: "America/Vancouver", dayStartsAt: "12:00" }

/** The config of a target of `ACCOUNT` publishing to the list `list-1` */
export function config(fields: Record<string, unknown> = {}) {
    return {
        clientId: "client-1",
        tenant: "common",
        tokenCache: tokenCache(),
        account: { id: ACCOUNT.homeAccountId, username: ACCOUNT.username },
        list: { id: "list-1", name: "School" },
        ...VANCOUVER,
        ...fields
    }
}

/** A Task due at 23:59 on Oct 20, 2026 in Vancouver */
export function pushed(fields: Partial<PushedTask> = {}): PushedTask {
    return {
        id: "0193-task",
        title: "Lab 3: Scheduling",
        brief: "",
        link: "https://canvas.example.edu/courses/1/assignments/3",
        due: new Date("2026-10-21T06:59:00Z"),
        done: false,
        type: "ASSIGNMENT",
        sourceType: "assignment",
        course: { id: "course-1", shortName: "CPEN 221", name: "Software Construction", term: "2026W1" },
        ...fields
    } as PushedTask
}
