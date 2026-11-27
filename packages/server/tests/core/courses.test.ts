import { beforeEach, describe, expect, it } from 'vitest'
import { courseName, listCourses, moveSourceCourse, removeSourceCourse, reportCourse, updateCourse, type CoursePatch } from '../../src/core/courses'
import type { PrismaClient } from '../../src/generated/prisma/client'

interface CourseRow {
    id: string
    shortName: string | null
    name: string | null
    archived: boolean
}

interface SourceCourseRow {
    id: string
    name: string
    term: string | null
    active: boolean
    sourceId: string | null
    identifier: string | null
    courseId: string
}

/**
 * The two course tables in memory, answering the queries the core sends them the way
 * the database does. Ids count up, so "oldest first" is the order of creation.
 */
function fakeDatabase() {
    const courses = new Map<string, CourseRow>()
    const sourceCourses = new Map<string, SourceCourseRow>()
    let nextId = 1
    const newCourse = (data: Partial<CourseRow> = {}): CourseRow => {
        const row = { id: `course-${nextId++}`, shortName: data.shortName ?? null, name: data.name ?? null, archived: data.archived ?? false }
        courses.set(row.id, row)
        return row
    }
    const sourcesOf = (id: string) => [ ...sourceCourses.values() ].filter(it => it.courseId === id)

    const prisma = {
        $transaction: <T>(run: (tx: unknown) => Promise<T>) => run(prisma),
        course: {
            create: async ({ data }: { data: Partial<CourseRow> }) => newCourse(data),
            findFirst: async ({ where }: { where: { archived: boolean; shortName: { equals: string } } }) => {
                return [ ...courses.values() ].find((it) => {
                    return it.archived === where.archived && it.shortName?.toLowerCase() === where.shortName.equals.toLowerCase()
                }) ?? null
            },
            findUnique: async ({ where, include }: { where: { id: string }; include?: unknown }) => {
                const row = courses.get(where.id)
                return row ? { ...row, ...include ? { sources: sourcesOf(row.id) } : {} } : null
            },
            findMany: async () => [ ...courses.values() ].map(it => ({ ...it, sources: sourcesOf(it.id) })),
            updateMany: async ({ where, data }: { where: { id: string; shortName?: null }; data: Partial<CourseRow> }) => {
                const row = courses.get(where.id)
                if (!row || ("shortName" in where && row.shortName !== null)) {
                    return { count: 0 }
                }

                Object.assign(row, data)
                return { count: 1 }
            },
            // Only ever asked to delete a course that has nothing in it
            deleteMany: async ({ where }: { where: { id: string } }) => {
                if (sourcesOf(where.id).length === 0) {
                    courses.delete(where.id)
                }
            }
        },
        sourceCourse: {
            findUnique: async ({ where }: { where: { id?: string; sourceId_identifier?: { sourceId: string; identifier: string } } }) => {
                const key = where.sourceId_identifier
                const row = [ ...sourceCourses.values() ].find((it) => {
                    return key ? it.sourceId === key.sourceId && it.identifier === key.identifier : it.id === where.id
                })
                // A copy, as from a database: what was read does not change with a later write
                return row ? { ...row } : null
            },
            create: async ({ data }: { data: Omit<SourceCourseRow, "id"> }) => {
                const row = { ...data, id: `source-course-${nextId++}` }
                sourceCourses.set(row.id, row)
                return row
            },
            update: async ({ where, data }: { where: { id: string }; data: Partial<SourceCourseRow> & { course?: { create?: object; connect?: { id: string } } } }) => {
                const { course, ...fields } = data
                const row = Object.assign(sourceCourses.get(where.id)!, fields)
                if (course) {
                    row.courseId = course.connect?.id ?? newCourse().id
                }

                return row
            },
            delete: async ({ where }: { where: { id: string } }) => void sourceCourses.delete(where.id)
        }
    }

    return { prisma, courses, sourceCourses, sourcesOf }
}

describe("courses", () => {
    let db: ReturnType<typeof fakeDatabase>
    let prisma: PrismaClient

    /** A course as a source reports it, with the short name it suggests and how it differs from the usual */
    interface Report {
        source: string
        identifier: string
        shortName?: string
        name?: string
        term?: string
        active?: boolean
    }

    const reported = (source: string, identifier: string, shortName?: string, name?: string): Report => {
        return { source, identifier, ...shortName === undefined ? {} : { shortName }, ...name === undefined ? {} : { name } }
    }
    /** What the core does with a course a plugin adds */
    const app = {
        addCourse: (it: Report) => reportCourse(
            prisma,
            { name: it.name ?? `Full name of ${it.identifier}`, term: it.term ?? "2026W1", active: it.active ?? true, sourceId: it.source, identifier: it.identifier },
            { sourceId: it.source, identifier: it.identifier },
            it.shortName
        ),
        updateCourse: (id: string, patch: CoursePatch) => updateCourse(prisma, id, patch),
        moveSourceCourse: (id: string, courseId: string | null) => moveSourceCourse(prisma, id, courseId),
        deleteSourceCourse: (id: string) => removeSourceCourse(prisma, db.sourceCourses.get(id)!),
        listCourses: () => listCourses(prisma)
    }
    const courseOf = (sourceCourseId: string) => db.courses.get(db.sourceCourses.get(sourceCourseId)!.courseId)!

    beforeEach(() => {
        db = fakeDatabase()
        prisma = db.prisma as unknown as PrismaClient
    })

    it("gives a new course of a source a course of its own, named as the source suggests", async () => {
        const id = (await app.addCourse(reported("canvas", "course:1", "  ALGO   101 ")))!

        expect(db.sourceCourses.get(id)).toMatchObject({ name: "Full name of course:1", term: "2026W1", sourceId: "canvas", identifier: "course:1" })
        // Stored without the spaces around it and with single spaces inside
        expect(courseOf(id)).toMatchObject({ shortName: "ALGO 101", archived: false })
    })

    it("leaves the short name empty when the source suggests none", async () => {
        const id = (await app.addCourse(reported("canvas", "course:1")))!

        expect(courseOf(id).shortName).toBeNull()
    })

    it("replaces what the source reports on every pull, without making another course", async () => {
        const first = await app.addCourse(reported("canvas", "course:1", "ALGO 101"))
        const second = await app.addCourse({ ...reported("canvas", "course:1", "ALGO 101", "Renamed"), term: "2027W1", active: false })

        expect(second).toBe(first)
        expect(db.sourceCourses.size).toBe(1)
        expect(db.courses.size).toBe(1)
        expect(db.sourceCourses.get(first!)).toMatchObject({ name: "Renamed", term: "2027W1", active: false })
    })

    it("never overwrites a short name the user has set", async () => {
        const id = (await app.addCourse(reported("canvas", "course:1", "ALGO 101")))!
        await app.updateCourse(courseOf(id).id, { shortName: "Algorithms" })

        await app.addCourse(reported("canvas", "course:1", "ALGO 101"))
        await app.addCourse(reported("canvas", "course:1", "Something else"))

        expect(courseOf(id).shortName).toBe("Algorithms")
    })

    it("goes by the full name of its source until the user gives it one, and again once that is cleared", async () => {
        const id = (await app.addCourse(reported("canvas", "course:1", "ALGO 101", "Algorithms and Data Structures")))!
        const name = () => courseName(courseOf(id), db.sourceCourses.get(id)!)
        expect(name()).toBe("Algorithms and Data Structures")

        await app.updateCourse(courseOf(id).id, { name: "  Algorithms   I " })
        expect(name()).toBe("Algorithms I")

        // A pull renames the course on its source, never the name the user chose
        await app.addCourse(reported("canvas", "course:1", "ALGO 101", "Algorithms (renamed)"))
        expect(name()).toBe("Algorithms I")

        await app.updateCourse(courseOf(id).id, { name: "" })
        expect(courseOf(id).name).toBeNull()
        expect(name()).toBe("Algorithms (renamed)")
    })

    it("fills an empty short name with what the source suggests on the next pull", async () => {
        const id = (await app.addCourse(reported("canvas", "course:1")))!
        expect(courseOf(id).shortName).toBeNull()

        await app.addCourse(reported("canvas", "course:1", "ALGO 101"))
        expect(courseOf(id).shortName).toBe("ALGO 101")

        // The user clears it to get the suggestion back
        await app.updateCourse(courseOf(id).id, { shortName: "   " })
        expect(courseOf(id).shortName).toBeNull()
        await app.addCourse(reported("canvas", "course:1", "ALGO 101 v2"))
        expect(courseOf(id).shortName).toBe("ALGO 101 v2")
    })

    it("puts a new course of another source into the course with the same short name, ignoring case", async () => {
        const canvas = (await app.addCourse(reported("canvas", "course:1", "a long code")))!
        await app.updateCourse(courseOf(canvas).id, { shortName: "Algo 101" })

        const prairie = (await app.addCourse(reported("prairielearn", "42", "ALGO 101")))!

        expect(courseOf(prairie).id).toBe(courseOf(canvas).id)
        expect(db.courses.size).toBe(1)
        // The user's spelling stays
        expect(courseOf(canvas).shortName).toBe("Algo 101")
    })

    it("does not put a new course into an archived one, so a later term starts fresh", async () => {
        const last = (await app.addCourse(reported("canvas", "course:1", "ALGO 101")))!
        await app.updateCourse(courseOf(last).id, { archived: true })

        const next = (await app.addCourse(reported("canvas", "course:2", "ALGO 101")))!

        expect(courseOf(next).id).not.toBe(courseOf(last).id)
        expect(courseOf(next)).toMatchObject({ shortName: "ALGO 101", archived: false })
    })

    it("keeps courses without a suggested short name apart", async () => {
        const a = (await app.addCourse(reported("canvas", "course:1")))!
        const b = (await app.addCourse(reported("canvas", "course:2")))!

        expect(courseOf(a).id).not.toBe(courseOf(b).id)
    })

    it("merges two courses by moving one into the other, and removes the one left empty", async () => {
        const a = (await app.addCourse(reported("canvas", "course:1", "ALGO 101")))!
        const b = (await app.addCourse(reported("prairielearn", "42", "Algorithms")))!
        const kept = courseOf(a).id
        const emptied = courseOf(b).id

        expect(await app.moveSourceCourse(b, kept)).toBe("moved")

        expect(courseOf(b).id).toBe(kept)
        expect(db.courses.has(emptied)).toBe(false)
        expect((await app.listCourses()).map(it => it.sources.map(s => s.id))).toEqual([ [ a, b ] ])
    })

    it("splits a course by giving one of its sources a new course without a short name", async () => {
        const a = (await app.addCourse(reported("canvas", "course:1", "ALGO 101")))!
        const b = (await app.addCourse(reported("prairielearn", "42", "ALGO 101")))!
        const shared = courseOf(a).id

        expect(await app.moveSourceCourse(b, null)).toBe("moved")

        expect(courseOf(a).id).toBe(shared)
        expect(courseOf(b).id).not.toBe(shared)
        expect(courseOf(b).shortName).toBeNull()
        // The one that stayed keeps its course, which is not empty
        expect(db.courses.has(shared)).toBe(true)
    })

    it("changes nothing when what is moved or where it is moved to does not exist", async () => {
        const a = (await app.addCourse(reported("canvas", "course:1", "ALGO 101")))!
        const before = courseOf(a).id

        expect(await app.moveSourceCourse("nope", before)).toBe("no_source_course")
        expect(await app.moveSourceCourse(a, "nope")).toBe("no_course")
        expect(courseOf(a).id).toBe(before)
    })

    it("answers null when changing a course that does not exist", async () => {
        expect(await app.updateCourse("nope", { archived: true })).toBeNull()
    })

    it("removes the course of the user with the last course of a source in it", async () => {
        const a = (await app.addCourse(reported("canvas", "course:1", "ALGO 101")))!
        const b = (await app.addCourse(reported("prairielearn", "42", "ALGO 101")))!
        const shared = courseOf(a).id

        await app.deleteSourceCourse(a)
        expect(db.courses.has(shared)).toBe(true)

        await app.deleteSourceCourse(b)
        expect(db.courses.size).toBe(0)
    })
})
