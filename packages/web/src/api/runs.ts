import { request } from './client'
import type { Run } from './types'

/**
 * List recent runs via `GET /runs`.
 *
 * @returns up to the last 10 runs, newest first; a run in progress is first
 */
export function listRuns(): Promise<Run[]> {
    return request("GET", "/runs")
}

/**
 * Start a full run via `POST /runs`.
 *
 * @returns the started run, still in progress
 * @throws ApiError with status 409 if a run is already in progress
 */
export function startRun(): Promise<Run> {
    return request("POST", "/runs")
}
