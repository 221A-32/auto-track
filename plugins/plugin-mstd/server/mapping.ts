import { metadataTag, type PushedTask } from '@auto-track/server'
import type { ToDoSettings } from './config'

/**
 * Category the user gives a task in Microsoft To Do to keep AutoTrack from updating it any
 * more. Compared ignoring case.
 */
export const HOLD_CATEGORY = "AutoTrack: hold"

/** Shown in Microsoft To Do as the app a task is linked to */
export const APPLICATION_NAME = "AutoTrack"

/** Changes whenever `toToDoTask` would lay a Task out differently, so that every Task is written again */
export const LAYOUT_VERSION = 1

/** The link of a task to the Task it is the copy of; a `linkedResource` in Graph */
export interface ToDoLink {
    /** The tag of the Task */
    externalId: string
    /** Address of the Task on its source platform */
    webUrl: string
    /** What the link is called in the task details */
    displayName: string
    applicationName: string
}

/**
 * A Task as it is written to Microsoft To Do.
 */
export interface ToDoTask {
    title: string
    /** Plain text: course, type, due time, brief and link of the Task */
    body: string
    /**
     * The day the task is due on, as midnight in the time zone of the user; null if the
     * Task has no deadline. Microsoft To Do shows the date only.
     */
    due: { dateTime: string; timeZone: string } | null
    /** Written when the task is created; carries the tag that tells it is the copy of its Task */
    link: ToDoLink
}

const TYPE_NAMES: Record<PushedTask["type"], string> = {
    ASSIGNMENT: "Assignment",
    QUIZ: "Quiz",
    EXAM: "Exam",
    LECTURE: "Lecture",
    LAB: "Lab",
    TUTORIAL: "Tutorial",
    ANNOUNCEMENT: "Announcement",
    OTHER: "Other"
}

/**
 * Tell the day a Task is due on, as the user counts days.
 *
 * @param due when the Task is due
 * @param settings the time zone of the user, and the time of day before which something
 *        counts as due the day before
 * @returns the day as `YYYY-MM-DD`: the calendar date of `due` in the time zone, or the one
 *          before it if `due` is earlier in the day than `settings.dayStartsAt`
 */
export function dueDay(due: Date, settings: ToDoSettings): string {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: settings.timeZone,
        hourCycle: "h23",
        year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric"
    }).formatToParts(due)
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(it => it.type === type)?.value)

    const [ startHour, startMinute ] = settings.dayStartsAt.split(":").map(Number) as [ number, number ]
    const early = part("hour") * 60 + part("minute") < startHour * 60 + startMinute

    // Date arithmetic on a UTC date, which has no daylight saving time to trip over
    const day = new Date(Date.UTC(part("year"), part("month") - 1, part("day") - (early ? 1 : 0)))
    return day.toISOString().slice(0, 10)
}

/** @returns the due time as the user reads it, e.g. `Oct 20, 2026, 23:59 (America/Vancouver)` */
function dueText(due: Date, timeZone: string): string {
    const text = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", dateStyle: "medium", timeStyle: "short" }).format(due)
    return `${text} (${timeZone})`
}

/**
 * Convert a Task to a Microsoft To Do task.
 *
 * The title is the title of the Task. Everything else goes into the body, one line each: the
 * course, the type, the exact due time (the due date of a task has no time), the brief, and
 * the link. The link is also the linked resource of the task, which carries the tag.
 *
 * @param task the Task with its course
 * @param settings time zone and start of the day of the target
 * @returns the task representing `task`
 */
export function toToDoTask(task: PushedTask, settings: ToDoSettings): ToDoTask {
    const { shortName, name } = task.course
    const course = shortName !== null && shortName !== name ? `${shortName} · ${name}` : name

    const lines = [
        course,
        TYPE_NAMES[task.type],
        ...task.due ? [ `Due ${dueText(task.due, settings.timeZone)}` ] : [],
        ...task.brief.trim() !== "" ? [ "", task.brief.trim() ] : [],
        ...task.link !== "" ? [ "", task.link ] : []
    ]

    return {
        title: task.title,
        body: lines.join("\n"),
        due: task.due ? { dateTime: `${dueDay(task.due, settings)}T00:00:00`, timeZone: settings.timeZone } : null,
        link: {
            externalId: metadataTag(task),
            webUrl: task.link,
            displayName: `Open in ${task.course.shortName ?? APPLICATION_NAME}`,
            applicationName: APPLICATION_NAME
        }
    }
}
