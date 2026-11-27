import type { StudentTask, TaskType } from '@auto-track/server'
import type { PlannerItem } from './client'

/** A Canvas course or group, as a Course of the core */
export interface CourseRef {
    /** Identifier of the Course on the source, e.g. `course:12345` */
    identifier: string
    name: string
    /** Id of the Canvas course, by which its term is looked up; null for a group or for items outside any course */
    canvasCourseId: string | null
}

/** A planner item as a Task, with the Course it belongs to still to be looked up */
export interface MappedItem {
    task: Omit<StudentTask, "course" | "source">
    course: CourseRef
}

const TYPES: Record<string, TaskType> = {
    assignment: "ASSIGNMENT",
    sub_assignment: "ASSIGNMENT",
    quiz: "QUIZ",
    announcement: "ANNOUNCEMENT"
}

/** Types whose planner date is only where the planner files them, e.g. when an announcement was posted */
const NO_DEADLINE = new Set([ "announcement", "calendar_event" ])

/** Types that are due on the date they were put on the to-do list for */
const TODO_DATE = new Set([ "planner_note", "wiki_page" ])

function timestamp(iso: string | null | undefined): number | null {
    const at = iso ? Date.parse(iso) : NaN
    return Number.isNaN(at) ? null : at
}

/**
 * The deadline of a planner item for this user.
 *
 * For assignments and quizzes it is `plannable_date`, not `plannable.due_at`: the former
 * is the due date for this user, including an extension or a date set for their section,
 * while the latter is the date of the assignment itself and is empty when only sections have one.
 *
 * @returns the deadline as a timestamp in milliseconds, or null if the item has none
 */
export function dueOf(item: PlannerItem): number | null {
    if (NO_DEADLINE.has(item.plannable_type)) {
        return null
    }
    if (TODO_DATE.has(item.plannable_type)) {
        return timestamp(item.plannable.todo_date)
    }
    if (item.plannable_type === "discussion_topic") {
        // A graded discussion is due like an assignment; any other only has a to-do date, if that
        return item.plannable.due_at ? timestamp(item.plannable_date) : timestamp(item.plannable.todo_date)
    }

    return timestamp(item.plannable_date) ?? timestamp(item.plannable.due_at)
}

/**
 * Whether the planner of Canvas shows the item as completed: the user's own tick decides
 * once they set one; otherwise a submission that needs nothing more from them does.
 */
export function isDone(item: PlannerItem): boolean {
    const ticked = item.planner_override?.marked_complete
    if (typeof ticked === "boolean") {
        return ticked
    }

    const submission = item.submissions
    if (!submission || submission === true) {
        return false
    }

    return (submission.submitted === true || submission.excused === true || submission.graded === true) && submission.redo_request !== true
}

/** The course, group or user an item belongs to; items outside any course share one Course */
function courseOf(item: PlannerItem): CourseRef {
    const name = item.context_name?.trim()

    if (item.course_id) {
        return { identifier: `course:${item.course_id}`, name: name || `Course ${item.course_id}`, canvasCourseId: item.course_id }
    }
    if (item.group_id) {
        return { identifier: `group:${item.group_id}`, name: name || `Group ${item.group_id}`, canvasCourseId: null }
    }

    return { identifier: "personal", name: "Personal", canvasCourseId: null }
}

/**
 * Convert a planner item to a Task.
 *
 * @param item the planner item
 * @param origin origin of the Canvas instance, which relative links are resolved against
 * @returns the fields of the Task and the Course it belongs to
 */
export function toTask(item: PlannerItem, origin: string): MappedItem {
    let link = origin
    try {
        link = new URL(item.html_url ?? "", origin).href
    } catch {
        // Keep the instance itself as the link
    }

    return {
        task: {
            title: item.plannable.title?.trim() || "(untitled)",
            brief: item.plannable.details?.trim() ?? "",
            link,
            due: dueOf(item),
            done: isDone(item),
            type: TYPES[item.plannable_type] ?? "OTHER",
            // The core only knows a few kinds; what Canvas calls it is kept for rules to tell the rest apart
            sourceType: item.plannable_type,
            // Ids are only unique per type: an assignment and a quiz can share one
            identifier: `${item.plannable_type}:${item.plannable_id}`
        },
        course: courseOf(item)
    }
}
