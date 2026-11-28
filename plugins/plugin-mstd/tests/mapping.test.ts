import { describe, expect, it, vi } from 'vitest'
import { dueDay, toToDoTask } from '../server/mapping'
import { pushed, VANCOUVER } from './fixtures'

vi.mock("@auto-track/server", () => import('./fake-server'))

describe("dueDay", () => {
    it("is the calendar date of the due time in the time zone of the user", () => {
        // 23:59 on Oct 20 in Vancouver is already Oct 21 in UTC
        expect(dueDay(new Date("2026-10-21T06:59:00Z"), VANCOUVER)).toBe("2026-10-20")
        expect(dueDay(new Date("2026-10-21T06:59:00Z"), { ...VANCOUVER, timeZone: "UTC" })).toBe("2026-10-20")
        expect(dueDay(new Date("2026-10-21T06:59:00Z"), { ...VANCOUVER, timeZone: "Asia/Shanghai" })).toBe("2026-10-21")
    })

    it("counts what is due before the start of the day to the day before", () => {
        // Midnight and 09:00 on Oct 21 in Vancouver
        expect(dueDay(new Date("2026-10-21T07:00:00Z"), VANCOUVER)).toBe("2026-10-20")
        expect(dueDay(new Date("2026-10-21T16:00:00Z"), VANCOUVER)).toBe("2026-10-20")
        expect(dueDay(new Date("2026-10-21T18:59:00Z"), VANCOUVER)).toBe("2026-10-20")
        // 12:00 sharp is the day itself
        expect(dueDay(new Date("2026-10-21T19:00:00Z"), VANCOUVER)).toBe("2026-10-21")
    })

    it("takes another start of the day, and none at 00:00", () => {
        const nine = new Date("2026-10-21T16:00:00Z")
        expect(dueDay(nine, { ...VANCOUVER, dayStartsAt: "06:30" })).toBe("2026-10-21")
        expect(dueDay(new Date("2026-10-21T07:00:00Z"), { ...VANCOUVER, dayStartsAt: "00:00" })).toBe("2026-10-21")
    })

    it("steps back over the start of a month and a year", () => {
        // 08:00 on Nov 1 and on Jan 1 in Vancouver
        expect(dueDay(new Date("2026-11-01T15:00:00Z"), VANCOUVER)).toBe("2026-10-31")
        expect(dueDay(new Date("2027-01-01T16:00:00Z"), VANCOUVER)).toBe("2026-12-31")
    })

    it("follows daylight saving time", () => {
        // 23:59 on Nov 1, 2026 in Vancouver, the day the clocks went back: UTC-8 by then
        expect(dueDay(new Date("2026-11-02T07:59:00Z"), VANCOUVER)).toBe("2026-11-01")
        // 23:59 on Mar 8, 2026, the day they went forward: UTC-7
        expect(dueDay(new Date("2026-03-09T06:59:00Z"), VANCOUVER)).toBe("2026-03-08")
    })
})

describe("toToDoTask", () => {
    it("keeps the title and tells course, type, due time and link in the body", () => {
        const task = toToDoTask(pushed({ brief: "  Submit on Gradescope.  " }), VANCOUVER)

        expect(task.title).toBe("Lab 3: Scheduling")
        expect(task.body.split("\n")).toEqual([
            "CPEN 221 · Software Construction",
            "Assignment",
            expect.stringMatching(/^Due Oct 20, 2026, 23:59 \(America\/Vancouver\)$/),
            "",
            "Submit on Gradescope.",
            "",
            "https://canvas.example.edu/courses/1/assignments/3"
        ])
    })

    it("writes the due day as midnight in the time zone of the user", () => {
        expect(toToDoTask(pushed(), VANCOUVER).due).toEqual({ dateTime: "2026-10-20T00:00:00", timeZone: "America/Vancouver" })
        expect(toToDoTask(pushed({ due: null }), VANCOUVER).due).toBeNull()
        expect(toToDoTask(pushed({ due: null }), VANCOUVER).body).not.toContain("Due")
    })

    it("carries the tag of the Task in its link", () => {
        expect(toToDoTask(pushed(), VANCOUVER).link).toEqual({
            externalId: "[at:0193-task]",
            webUrl: "https://canvas.example.edu/courses/1/assignments/3",
            displayName: "Open in CPEN 221",
            applicationName: "AutoTrack"
        })
    })

    it("names a course without a short name once", () => {
        const course = { id: "course-1", shortName: null, name: "Software Construction", term: null }
        expect(toToDoTask(pushed({ course }), VANCOUVER).body.split("\n")[0]).toBe("Software Construction")
        expect(toToDoTask(pushed({ course: { ...course, shortName: "Software Construction" } }), VANCOUVER).body.split("\n")[0]).toBe("Software Construction")
    })
})
