import type { Course, Prisma, PrismaClient, SourceCourse } from '../generated/prisma/client'

/*
 * How courses are kept. A course exists on two levels:
 *
 * - SourceCourse: a course as one source reports it. A pull replaces all of it.
 * - Course: a course as the user sees it, made of one or more SourceCourses. It holds what
 *   the user decides, such as the short name, and a pull never overwrites that.
 *
 * `AutoTrack` wraps these functions with the events plugins can hook into.
 */

/** A course of the user with the courses of sources that are part of it */
export type CourseWithSources = Course & { sources: SourceCourse[] }

/** What the user can change about a course; omitted fields are kept */
export interface CoursePatch {
    /** The short name, or null for none */
    shortName?: string | null
    /** The full name, or null to go by the name the source gives the course */
    name?: string | null
    archived?: boolean
}

/** Whether a course of a source could be moved, or which of the two does not exist */
export type MoveResult = "moved" | "no_source_course" | "no_course"

/** Longest short name that is kept; it is meant to fit in front of a title */
export const MAX_SHORT_NAME = 100

/** Longest full name of a course that is kept */
export const MAX_NAME = 200

const withSources = { sources: { orderBy: { id: "asc" } } } as const

/**
 * A name as it is stored and compared: without spaces around it, with single spaces inside.
 *
 * @param max longest name that is kept
 * @returns the name, or null if `name` holds nothing but spaces
 */
function normalizeName(name: string | null | undefined, max: number): string | null {
    const normalized = name?.trim().replaceAll(/\s+/g, " ").slice(0, max).trim()
    return normalized ? normalized : null
}

/** @returns `name` as a short name is stored and compared, or null if it holds nothing but spaces */
export function normalizeShortName(name: string | null | undefined): string | null {
    return normalizeName(name, MAX_SHORT_NAME)
}

/**
 * The full name a course goes by: the one the user gave it, or else the one its source gives it.
 *
 * @param course the course of the user
 * @param sourceCourse the course as one of its sources reports it
 */
export function courseName(course: Pick<Course, "name">, sourceCourse: Pick<SourceCourse, "name">): string {
    return course.name ?? sourceCourse.name
}

/**
 * Create a course of a source, or replace the one from the same source with the same identifier.
 *
 * A replaced one keeps its id and the course of the user it is part of. A new one is put into
 * the course of the user that is not archived and has `suggestedShortName` as its short name,
 * ignoring case; if there is none, or no short name is suggested, it gets a new one of its own.
 * The suggested short name is only taken while the course of the user has none.
 *
 * @param data fields of the SourceCourse as its source reports it
 * @param key source and identifier the existing one is looked up by; null to always create one
 * @param suggestedShortName the short name the source suggests, if any
 * @returns id of the created or replaced SourceCourse
 * @post a SourceCourse holding `data` is persisted and is part of a Course
 * @post no short name that was already set is changed
 */
export function reportCourse(
    prisma: PrismaClient,
    data: Prisma.SourceCourseUncheckedCreateWithoutCourseInput,
    key: { sourceId: string; identifier: string } | null,
    suggestedShortName: string | undefined
): Promise<string> {
    const suggested = normalizeShortName(suggestedShortName)

    return prisma.$transaction(async (tx) => {
        const existing = key === null
            ? null
            : await tx.sourceCourse.findUnique({ where: { sourceId_identifier: key }, select: { id: true, courseId: true } })

        if (existing) {
            await tx.sourceCourse.update({ where: { id: existing.id }, data })
            if (suggested !== null) {
                await tx.course.updateMany({ where: { id: existing.courseId, shortName: null }, data: { shortName: suggested } })
            }

            return existing.id
        }

        const sameName = suggested === null
            ? null
            : await tx.course.findFirst({
                    where: { archived: false, shortName: { equals: suggested, mode: "insensitive" } },
                    orderBy: { id: "asc" },
                    select: { id: true }
                })
        const owner = sameName ?? await tx.course.create({ data: { shortName: suggested }, select: { id: true } })
        const created = await tx.sourceCourse.create({ data: { ...data, courseId: owner.id }, select: { id: true } })

        return created.id
    })
}

/**
 * Delete a course of a source, and the course of the user it was part of if nothing else is part of it.
 *
 * @pre no Task belongs to `sourceCourse`
 * @post `sourceCourse` is not persisted, and no Course is left without a SourceCourse
 */
export async function removeSourceCourse(prisma: PrismaClient, sourceCourse: Pick<SourceCourse, "id" | "courseId">): Promise<void> {
    await prisma.$transaction(async (tx) => {
        await tx.sourceCourse.delete({ where: { id: sourceCourse.id } })
        await tx.course.deleteMany({ where: { id: sourceCourse.courseId, sources: { none: {} } } })
    })
}

/** @returns every course of the user with the courses of sources that are part of it, oldest first */
export function listCourses(prisma: PrismaClient): Promise<CourseWithSources[]> {
    return prisma.course.findMany({ include: withSources, orderBy: { id: "asc" } })
}

/**
 * Change what the user decides about a course.
 *
 * @param patch the fields to change. A short name of only spaces counts as none, so that
 *        the next pull suggests one again; a full name of only spaces counts as none, so
 *        that the course goes by the name its source gives it
 * @returns the changed Course with its sources, or null if there is no Course with `id`
 */
export async function updateCourse(prisma: PrismaClient, id: string, patch: CoursePatch): Promise<CourseWithSources | null> {
    const data: Prisma.CourseUpdateInput = {}
    if (patch.shortName !== undefined) {
        data.shortName = normalizeShortName(patch.shortName)
    }
    if (patch.name !== undefined) {
        data.name = normalizeName(patch.name, MAX_NAME)
    }
    if (patch.archived !== undefined) {
        data.archived = patch.archived
    }

    // updateMany, so that a Course that does not exist is no error
    const { count } = await prisma.course.updateMany({ where: { id }, data })
    if (count === 0) {
        return null
    }

    return prisma.course.findUnique({ where: { id }, include: withSources })
}

/**
 * Make a course of a source part of another course of the user, or of a new one of its own.
 * Its Tasks move with it. A course of the user that is left empty is deleted.
 *
 * @param courseId id of the Course to move it into, or null for a new one without a short name
 * @returns `moved`, or which of the two does not exist; nothing is changed then
 */
export function moveSourceCourse(prisma: PrismaClient, sourceCourseId: string, courseId: string | null): Promise<MoveResult> {
    return prisma.$transaction(async (tx): Promise<MoveResult> => {
        const moving = await tx.sourceCourse.findUnique({ where: { id: sourceCourseId }, select: { courseId: true } })
        if (!moving) {
            return "no_source_course"
        }
        if (moving.courseId === courseId) {
            return "moved"
        }
        if (courseId !== null && !await tx.course.findUnique({ where: { id: courseId }, select: { id: true } })) {
            return "no_course"
        }

        await tx.sourceCourse.update({
            where: { id: sourceCourseId },
            data: { course: courseId === null ? { create: {} } : { connect: { id: courseId } } }
        })
        await tx.course.deleteMany({ where: { id: moving.courseId, sources: { none: {} } } })

        return "moved"
    })
}
