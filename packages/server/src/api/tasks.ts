import type { FastifyPluginAsync } from 'fastify'
import type { Prisma, Task } from '../generated/prisma/client'
import { getAppInstance } from '../main'
import { courseSchema, errorSchema, idParamsSchema, listOf, taskQuerySchema, taskSchema } from './schemas'
import { ApiError } from './shared'

interface TaskQuery {
    sourceId?: string
    courseId?: string
    q?: string
}

/** The response body of a Task */
function toTask(task: Task, course: { id: string; name: string }) {
    return {
        id: task.id,
        title: task.title,
        brief: task.brief,
        link: task.link,
        due: task.due?.toISOString() ?? null,
        done: task.done,
        type: task.type,
        sourceId: task.sourceId,
        identifier: task.identifier,
        course: { id: course.id, name: course.name },
        lastSyncedAt: task.lastSyncedAt.toISOString(),
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString()
    }
}

/**
 * Read-only routes for Tasks and Courses: `/tasks` and `/courses`.
 */
export function taskRoutes(): FastifyPluginAsync {
    const app = getAppInstance()

    return async (fastify) => {
        fastify.get<{ Querystring: TaskQuery }>("/tasks", {
            schema: {
                operationId: "listTasks",
                tags: [ "Tasks" ],
                summary: "List Tasks, sorted by due time, earliest first; Tasks without one come last.",
                querystring: taskQuerySchema,
                response: { 200: listOf(taskSchema), 400: errorSchema }
            }
        }, async (req) => {
            const { sourceId, courseId, q } = req.query
            const where: Prisma.TaskWhereInput = {}
            if (sourceId !== undefined) {
                where.sourceId = sourceId
            }
            if (courseId !== undefined) {
                where.courseId = courseId
            }
            if (q !== undefined) {
                where.title = { contains: q, mode: "insensitive" }
            }

            const tasks = await app.getPrisma().task.findMany({
                where,
                include: { course: true },
                // Tasks without a deadline come last; the id breaks ties so the order is stable between requests
                orderBy: [ { due: { sort: "asc", nulls: "last" } }, { id: "asc" } ]
            })

            return tasks.map(it => toTask(it, it.course))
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
            const task = await app.getTask(req.params.id)
            const course = task && await app.getCourse(task.courseId)
            if (!task || !course) {
                throw ApiError.notFound(`No task with id "${req.params.id}".`)
            }

            return toTask(task, course)
        })

        fastify.get("/courses", {
            schema: {
                operationId: "listCourses",
                tags: [ "Tasks" ],
                summary: "List every Course, sorted by name.",
                response: { 200: listOf(courseSchema) }
            }
        }, async () => {
            const courses = await app.getPrisma().course.findMany({ orderBy: [ { name: "asc" }, { id: "asc" } ] })

            return courses.map(it => ({ id: it.id, name: it.name, active: it.active, termId: it.termId }))
        })
    }
}
