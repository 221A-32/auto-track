import type { CalendarConfig } from './config'

// Stub Type
// TODO Complete this class/interface/type

/**
 * A calendar available on the CalDAV server.
 */
export interface CalendarInfo {
    /** URL of the calendar */
    url: string
    /** Name shown to the user */
    displayName: string
}

/**
 * A calendar entry managed by auto-track.
 */
export interface CalendarEntry {
    /** UID of the entry, equal to the id of the Task it represents */
    uid: string
    /** Title of the entry */
    summary: string
    /** Description of the entry */
    description: string
    /** Link to the Task on its source platform */
    url: string
    /** Due time of the Task */
    due: Date
    /** Whether the entry is marked as completed */
    completed: boolean
}

/**
 * Talks to a CalDAV server on behalf of one calendar TargetProviderInstance.
 */
export interface CalDAVClient {
    /**
     * Check that the server is reachable and the credentials are accepted.
     *
     * @param config server and credentials to check
     * @returns true if the server accepted the credentials
     * @post nothing on the server is changed
     */
    validate(config: CalendarConfig): Promise<boolean>

    /**
     * List the calendars the user can publish to.
     *
     * @param config server and credentials of the user
     * @returns every calendar of the user that supports the entry type used by this plugin
     * @pre `validate(config)` resolves to true
     * @post nothing on the server is changed
     */
    listCalendars(config: CalendarConfig): Promise<CalendarInfo[]>

    /**
     * Find the entry of a Task in the configured calendar.
     *
     * @param config server, credentials and calendar to search
     * @param uid id of the Task
     * @returns the entry whose UID is `uid`, or null if there is none
     * @pre `validate(config)` resolves to true
     * @post nothing on the server is changed
     */
    findEntry(config: CalendarConfig, uid: string): Promise<CalendarEntry | null>

    /**
     * Create or replace an entry in the configured calendar.
     *
     * @param config server, credentials and calendar to write to
     * @param entry entry to write
     * @pre `validate(config)` resolves to true
     * @post the calendar contains exactly one entry whose UID is `entry.uid`, with the fields of `entry`
     */
    putEntry(config: CalendarConfig, entry: CalendarEntry): Promise<void>
}
