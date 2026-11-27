import axios, { type Method } from 'axios'
import type { ErrorCode } from './types'

/**
 * Shared axios instance for all requests to the server HTTP API.
 */
export const client = axios.create({
    baseURL: "/api/v1"
})

/**
 * A request to the server HTTP API that did not succeed.
 */
export class ApiError extends Error {
    /** HTTP status of the response, or 0 if there was no response */
    readonly status: number
    /** Kind of the error as sent by the server, or `Network` if there was no usable response */
    readonly code: ErrorCode | "Network"

    /**
     * @param status HTTP status of the response, or 0 if there was no response
     * @param code kind of the error
     * @param message one line that can be shown to the user
     */
    constructor(status: number, code: ErrorCode | "Network", message: string) {
        super(message)

        this.name = "ApiError"
        this.status = status
        this.code = code
    }
}

/** Optional parts of a request */
export interface RequestOptions {
    /** Query parameters; `undefined` values are left out */
    params?: Record<string, string | number | undefined>
    /** JSON request body */
    body?: unknown
}

function toApiError(e: unknown): ApiError {
    if (axios.isAxiosError(e) && e.response) {
        const data: unknown = e.response.data
        if (typeof data === "object" && data !== null && "error" in data && "message" in data) {
            return new ApiError(e.response.status, data.error as ErrorCode, String(data.message))
        }

        // Not the Error body of the API, e.g. a proxy answering for a server that is down
        return new ApiError(e.response.status, "Network", `The server answered with status ${e.response.status}.`)
    }

    return new ApiError(0, "Network", "Could not reach the AutoTrack server.")
}

/**
 * Send a request to the server HTTP API; `/api/v1/openapi.json` describes it.
 *
 * @param method HTTP method
 * @param url path relative to `/api/v1`, e.g. `/sources`
 * @param options query parameters and body
 * @returns the response body, or `undefined` for a response without one
 * @throws ApiError if the server responds with a non-2xx status or cannot be reached
 */
export async function request<Res>(method: Method, url: string, options: RequestOptions = {}): Promise<Res> {
    try {
        const response = await client.request<Res>({ method, url, params: options.params, data: options.body })
        return response.data
    } catch (e) {
        throw toApiError(e)
    }
}

/**
 * The line to show the user for a failed request.
 *
 * @param e what a request rejected with
 * @returns the message of an `ApiError`, or a generic line for anything else
 */
export function errorMessage(e: unknown): string {
    return e instanceof ApiError ? e.message : "Something went wrong. Try again."
}
