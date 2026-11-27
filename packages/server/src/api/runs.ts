import type { FastifyPluginAsync } from 'fastify'
import type { RunScope, SyncRun } from '../core/builtin/sync'
import { getAppInstance } from '../main'
import { errorSchema, listOf, runQuerySchema, runSchema } from './schemas'
import { ApiError } from './shared'

/** The response body of a run */
export function toRun(run: SyncRun) {
    return {
        id: run.id,
        trigger: run.trigger,
        sourceId: run.scope.sourceId,
        targetId: run.scope.targetId,
        status: run.status,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        result: run.result
    }
}

/**
 * Start a manual run for a request.
 *
 * @param scope limits the run to one source or one target; a full run if omitted
 * @returns the response body of the started run
 * @throws ApiError 409 if a run is already in progress
 */
export function startRun(scope?: RunScope) {
    const started = getAppInstance().startRun("manual", scope)
    if (!started) {
        throw ApiError.conflict("A refresh is already running.")
    }

    return toRun(started.run)
}

/**
 * Routes for refresh runs: `/runs`.
 */
export function runRoutes(): FastifyPluginAsync {
    return async (fastify) => {
        fastify.get<{ Querystring: { limit: number } }>("/runs", {
            schema: {
                operationId: "listRuns",
                tags: [ "Runs" ],
                summary: "List recent runs, newest first.",
                description: "A run in progress is first in the list, with status `running`. "
                    + "The server keeps the last 10 runs in memory, so the list is empty after a restart.",
                querystring: runQuerySchema,
                response: { 200: listOf(runSchema), 400: errorSchema }
            }
        }, req => getAppInstance().listRuns(req.query.limit).map(toRun))

        fastify.post("/runs", {
            schema: {
                operationId: "startRun",
                tags: [ "Runs" ],
                summary: "Start a run: fetch every enabled source, then publish to every enabled target.",
                description: "Returns as soon as the run has started; poll `GET /runs` for its result. "
                    + "Answers 409 with \"A refresh is already running.\" while a run is in progress.",
                response: { 202: runSchema, 409: errorSchema }
            }
        }, (_req, rep) => rep.code(202).send(startRun()))
    }
}
