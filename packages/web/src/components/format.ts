const dateTime = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
})

const time = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit"
})

/**
 * @param iso an ISO 8601 timestamp from the server
 * @returns the date and time in the user's locale and timezone, e.g. "Oct 20, 23:59"
 */
export function formatDateTime(iso: string): string {
    return dateTime.format(new Date(iso))
}

/**
 * @param iso an ISO 8601 timestamp from the server
 * @returns the time of day in the user's locale and timezone, e.g. "14:02"
 */
export function formatTime(iso: string): string {
    return time.format(new Date(iso))
}

/**
 * @param count how many there are
 * @param one the noun for exactly one, e.g. "item"
 * @returns the count with the noun in singular or plural, e.g. "1 item" or "3 items"
 */
export function plural(count: number, one: string): string {
    return `${count} ${one}${count === 1 ? "" : "s"}`
}
