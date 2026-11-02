import type { AutoTrack } from '@auto-track/server'
import type { CalendarConfig } from './config'
import type { CalendarEntry } from './caldav'

// TODO Replace with the type exported by @auto-track/server once available
type RawTask = Awaited<ReturnType<AutoTrack["getTask"]>>

// Stub Type
// TODO Complete this class/interface/type

/**
 * Result of publishing Tasks to one calendar.
 */
export interface PublishResult {
    /** Number of entries created */
    created: number
    /** Number of entries updated */
    updated: number
    /** Ids of the Tasks that failed to publish */
    failed: string[]
}

/**
 * Publishes Tasks to the calendar of one TargetProviderInstance.
 */
export interface CalendarTarget {
    /**
     * Publish Tasks to the configured calendar.
     *
     * @param config config of the TargetProviderInstance
     * @param tasks Tasks to publish, keyed by Task id
     * @returns how many entries were created and updated, and which Tasks failed
     * @pre `config` passed `CalDAVClient.validate`
     * @post every Task in `tasks` that is not in `failed` has exactly one entry in the calendar whose UID is its id
     * @post entries not created by this plugin are unchanged
     */
    publish(config: CalendarConfig, tasks: Map<string, RawTask>): Promise<PublishResult>

    /**
     * Convert a Task to a calendar entry.
     *
     * @param id id of the Task
     * @param task fields of the Task
     * @returns the entry representing `task`, with `uid` equal to `id`
     */
    toEntry(id: string, task: RawTask): CalendarEntry
}
