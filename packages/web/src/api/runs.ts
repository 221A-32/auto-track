import { request } from './client'
import type { Run, Schedule } from './types'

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

/**
 * Get when runs are started automatically via `GET /schedule`.
 *
 * @returns whether runs are scheduled, their interval and the time of the next one
 */
export function getSchedule(): Promise<Schedule> {
    return request("GET", "/schedule")
}

/**
 * Change when runs are started automatically via `PUT /schedule`. It takes effect at once
 * and does not start a run.
 *
 * @param schedule whether runs are scheduled, and their interval in milliseconds
 * @returns the schedule now in effect
 * @throws ApiError with status 400 if the interval is out of range
 */
export function setSchedule(schedule: Pick<Schedule, "enabled" | "periodMs">): Promise<Schedule> {
    return request("PUT", "/schedule", { body: schedule })
}
