// Stub Type
// TODO Complete this class/interface/type

/**
 * Config of one calendar TargetProviderInstance, stored in `TargetProviderInstance.config`.
 */
export interface CalendarConfig {
    /** URL of the CalDAV server */
    serverUrl: string
    /** User to authenticate as */
    username: string
    /** Password or app password of `username` */
    password: string
    /** URL of the calendar Tasks are published to, chosen from `CalDAVClient.listCalendars` */
    calendarUrl: string
}
