import { describe, expect, it } from 'vitest'
import { PlannerItem } from '../server/client'
import { dueOf, isDone, toTask } from '../server/mapping'

const ORIGIN = "https://canvas.example.edu"

/** A planner item as Canvas returns it, with the given fields changed */
function item(fields: Record<string, unknown> = {}): PlannerItem {
    return PlannerItem.parse({
        context_type: "Course",
        course_id: "101",
        context_name: "Algorithms",
        plannable_id: "42",
        plannable_type: "assignment",
        plannable_date: "2026-12-01T07:59:59Z",
        plannable: { id: "42", title: "Lab 3", due_at: "2026-12-01T07:59:59Z" },
        html_url: "/courses/101/assignments/42",
        submissions: { submitted: false, excused: false, graded: false, redo_request: false },
        planner_override: null,
        ...fields
    })
}

describe("toTask", () => {
    it("maps an assignment", () => {
        expect(toTask(item(), ORIGIN)).toEqual({
            task: {
                title: "Lab 3",
                brief: "",
                link: "https://canvas.example.edu/courses/101/assignments/42",
                due: Date.parse("2026-12-01T07:59:59Z"),
                done: false,
                type: "ASSIGNMENT",
                sourceType: "assignment",
                identifier: "assignment:42"
            },
            course: { identifier: "course:101", name: "Algorithms", canvasCourseId: "101" }
        })
    })

    it("maps the types the core knows and files the rest under OTHER", () => {
        const type = (plannable_type: string) => toTask(item({ plannable_type }), ORIGIN).task.type

        expect([ "assignment", "sub_assignment", "quiz", "announcement", "discussion_topic", "wiki_page", "something_new" ].map(type))
            .toEqual([ "ASSIGNMENT", "ASSIGNMENT", "QUIZ", "ANNOUNCEMENT", "OTHER", "OTHER", "OTHER" ])
        // What Canvas calls it is kept, so the ones filed under OTHER can still be told apart
        expect(toTask(item({ plannable_type: "discussion_topic" }), ORIGIN).task.sourceType).toBe("discussion_topic")
    })

    it("keeps an assignment and a quiz with the same id apart", () => {
        expect(toTask(item({ plannable_type: "quiz" }), ORIGIN).task.identifier).toBe("quiz:42")
    })

    it("accepts ids as numbers, as Canvas sends them unless asked for strings", () => {
        const mapped = toTask(item({ course_id: 101, plannable_id: 42 }), ORIGIN)

        expect(mapped.task.identifier).toBe("assignment:42")
        expect(mapped.course.identifier).toBe("course:101")
    })

    it("files an item of a group or of no course under a Course of its own", () => {
        expect(toTask(item({ context_type: "Group", course_id: null, group_id: "7", context_name: "Team 7" }), ORIGIN).course)
            .toEqual({ identifier: "group:7", name: "Team 7", canvasCourseId: null })
        expect(toTask(item({ context_type: "User", course_id: null, context_name: null, plannable_type: "planner_note", html_url: null }), ORIGIN))
            .toMatchObject({ course: { identifier: "personal", name: "Personal", canvasCourseId: null }, task: { link: ORIGIN + "/" } })
    })

    it("uses the text of a planner note as the description", () => {
        const note = item({ plannable_type: "planner_note", plannable: { title: " Buy textbook ", details: "ISBN 123", todo_date: "2026-12-02T08:00:00Z" } })

        expect(toTask(note, ORIGIN).task).toMatchObject({ title: "Buy textbook", brief: "ISBN 123", due: Date.parse("2026-12-02T08:00:00Z") })
    })
})

describe("dueOf", () => {
    it("takes the user's own due date over the one of the assignment", () => {
        // An extension: the assignment is due on the 1st, this user on the 5th
        expect(dueOf(item({ plannable_date: "2026-12-05T07:59:59Z" }))).toBe(Date.parse("2026-12-05T07:59:59Z"))
        // Only sections have a date, so the assignment itself has none
        expect(dueOf(item({ plannable: { title: "Lab 3", due_at: null } }))).toBe(Date.parse("2026-12-01T07:59:59Z"))
    })

    it("gives no deadline to what only has a date to be filed under", () => {
        const posted = { plannable_date: "2026-11-20T18:00:00Z", plannable: { title: "Midterm room change" } }

        expect(dueOf(item({ ...posted, plannable_type: "announcement" }))).toBeNull()
        expect(dueOf(item({ ...posted, plannable_type: "calendar_event" }))).toBeNull()
        // An ungraded discussion that was not put on the to-do list
        expect(dueOf(item({ ...posted, plannable_type: "discussion_topic" }))).toBeNull()
        expect(dueOf(item({ plannable_date: null, plannable: { title: "No date" } }))).toBeNull()
    })

    it("takes the to-do date of pages and ungraded discussions", () => {
        const todo = { plannable_date: "2026-11-20T18:00:00Z", plannable: { title: "Read chapter 4", todo_date: "2026-12-03T08:00:00Z" } }

        expect(dueOf(item({ ...todo, plannable_type: "wiki_page" }))).toBe(Date.parse("2026-12-03T08:00:00Z"))
        expect(dueOf(item({ ...todo, plannable_type: "discussion_topic" }))).toBe(Date.parse("2026-12-03T08:00:00Z"))
    })
})

describe("isDone", () => {
    it("follows the submission", () => {
        expect(isDone(item())).toBe(false)
        expect(isDone(item({ submissions: false }))).toBe(false)
        expect(isDone(item({ submissions: { submitted: true } }))).toBe(true)
        expect(isDone(item({ submissions: { submitted: false, graded: true } }))).toBe(true)
        expect(isDone(item({ submissions: { submitted: true, redo_request: true } }))).toBe(false)
    })

    it("lets the user's own tick in the planner decide", () => {
        expect(isDone(item({ planner_override: { marked_complete: true } }))).toBe(true)
        expect(isDone(item({ submissions: { submitted: true }, planner_override: { marked_complete: false } }))).toBe(false)
    })
})
