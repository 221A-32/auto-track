import type { FastifyPluginAsync } from 'fastify'
import type { CourseWithSources } from '../core/courses'
import { availabilityOf, exclusionsOf, toPushedTask, withCourse, type StoredTask } from '../core/publish'
import type { Prisma, SourceProviderInstance, TaskTarget } from '../generated/prisma/client'
import { getAppInstance } from '../main'
import {
    courseSchema, courseUpdateSchema, errorSchema, idParamsSchema, listOf, sourceCourseMoveSchema, taskQuerySchema, taskSchema
} from './schemas'
import { ApiError } from './shared'

interface TaskQuery {
    sourceId?: string
    courseId?: string
    q?: string
    status?: "eligible" | "excluded"
}

/** A Task with everything its response body is made of */
type TaskRow = StoredTask & { source: SourceProviderInstance | null; targets: TaskTarget[] }

const withEverything = { ...withCourse, source: true, targets: { orderBy: { targetId: "asc" } } } as const

/** The response body of a Task */
async function toTask({ source, targets, ...stored }: TaskRow) {
    const task = toPushedTask(stored)

    return {
        id: task.id,
        title: task.title,
        brief: task.brief,
        link: task.link,
        due: task.due?.toISOString() ?? null,
        done: task.done,
        type: task.type,
        sourceType: task.sourceType,
        // Asked on every read, so a changed rule shows at once
        excludedBy: await exclusionsOf(task),
        availability: availabilityOf(task, source),
        targets: targets.map(it => ({
            targetId: it.targetId,
            state: it.state,
            error: it.lastError,
            pushedAt: it.lastPushedAt?.toISOString() ?? null
        })),
        sourceId: task.sourceId,
        identifier: task.identifier,
        course: task.course,
        lastSyncedAt: task.lastSyncedAt.toISOString(),
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString()
    }
}

/** The response body of a course of the user */
function toCourse(course: CourseWithSources) {
    return {
        id: course.id,
        shortName: course.shortName,
        name: course.name,
        archived: course.archived,
        sources: course.sources.map(it => ({
            id: it.id,
            sourceId: it.sourceId,
            name: it.name,
            term: it.term,
            active: it.active
        }))
    }
}

interface CourseBody {
    shortName?: string | null
    name?: string | null
    archived?: boolean
}

/**
 * Routes for Tasks, which are read-only, and for the courses they belong to:
 * `/tasks`, `/courses` and `/source-courses`.
 */
export function taskRoutes(): FastifyPluginAsync {
    const app = getAppInstance()

    return async (fastify) => {
        fastify.get<{ Querystring: TaskQuery }>("/tasks", {
            schema: {
                operationId: "listTasks",
                tags: [ "Tasks" ],
                summary: "List Tasks, sorted by due time, earliest first; Tasks without one come last.",
                description: "Each Task tells whether it is excluded, whether it is still on its source, and what became of it in each target.",
                querystring: taskQuerySchema,
                response: { 200: listOf(taskSchema), 400: errorSchema }
            }
        }, async (req) => {
            const { sourceId, courseId, q, status } = req.query
            const where: Prisma.TaskWhereInput = {}
            if (sourceId !== undefined) {
                where.sourceId = sourceId
            }
            if (courseId !== undefined) {
                where.sourceCourse = { courseId }
            }
            if (q !== undefined) {
                where.title = { contains: q, mode: "insensitive" }
            }

            const rows = await app.getPrisma().task.findMany({
                where,
                include: withEverything,
                // Tasks without a deadline come last; the id breaks ties so the order is stable between requests
                orderBy: [ { due: { sort: "asc", nulls: "last" } }, { id: "asc" } ]
            })
            const tasks = await Promise.all(rows.map(toTask))

            // Whether a Task is excluded is decided by plugins, so the database cannot filter on it
            return status === undefined ? tasks : tasks.filter(it => (it.excludedBy.length > 0) === (status === "excluded"))
        })

        fastify.get<{ Params: { id: string } }>("/tasks/:id", {
            schema: {
                operationId: "getTask",
                tags: [ "Tasks" ],
                summary: "Get a Task.",
                params: idParamsSchema,
                response: { 200: taskSchema, 404: errorSchema }
            }
        }, async (req) => {
            const task = await app.getPrisma().task.findUnique({ where: { id: req.params.id }, include: withEverything })
            if (!task) {
                throw ApiError.notFound(`No task with id "${req.params.id}".`)
            }

            return toTask(task)
        })

        fastify.get("/courses", {
            schema: {
                operationId: "listCourses",
                tags: [ "Courses" ],
                summary: "List every course, oldest first, with the courses of sources that are part of it.",
                response: { 200: listOf(courseSchema) }
            }
        }, async () => (await app.listCourses()).map(toCourse))

        fastify.patch<{ Params: { id: string }; Body: CourseBody }>("/courses/:id", {
            schema: {
                operationId: "updateCourse",
                tags: [ "Courses" ],
                summary: "Change the short name or the full name of a course, or archive it.",
                description: "Omitted fields are kept. A short name of null, or of nothing but spaces, clears it; "
                    + "the next fetch then fills in the name a source suggests, if one does. A full name of null "
                    + "clears it too; the course then goes by the name its source gives it.",
                params: idParamsSchema,
                body: courseUpdateSchema,
                response: { 200: courseSchema, 400: errorSchema, 404: errorSchema }
            }
        }, async (req) => {
            const course = await app.updateCourse(req.params.id, req.body)
            if (!course) {
                throw ApiError.notFound(`No course with id "${req.params.id}".`)
            }

            return toCourse(course)
        })

        fastify.patch<{ Params: { id: string }; Body: { courseId: string | null } }>("/source-courses/:id", {
            schema: {
                operationId: "moveSourceCourse",
                tags: [ "Courses" ],
                summary: "Make a course of a source part of another course, or of a new one of its own.",
                description: "Merges two courses when given the id of another course, and splits one when given null. "
                    + "The Tasks move along. A course that is left with nothing in it is removed.",
                params: idParamsSchema,
                body: sourceCourseMoveSchema,
                response: { 200: listOf(courseSchema), 400: errorSchema, 404: errorSchema }
            }
        }, async (req) => {
            switch (await app.moveSourceCourse(req.params.id, req.body.courseId)) {
                case "no_source_course":
                    throw ApiError.notFound(`No course of a source with id "${req.params.id}".`)
                case "no_course":
                    throw ApiError.notFound(`No course with id "${String(req.body.courseId)}".`)
                case "moved":
                    // A move can change three courses at once, so the whole list is the answer
                    return (await app.listCourses()).map(toCourse)
            }
        })
    }
}
