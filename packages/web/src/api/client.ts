import axios from 'axios'

/**
 * Shared axios instance for all requests to the server HTTP API.
 */
export const client = axios.create({
    baseURL: "/api/v1"
})

/**
 * Send a POST request to the server HTTP API.
 *
 * @param url route relative to `/api/v1`, e.g. `/task/list`
 * @param body request body
 * @returns response body
 * @pre `url` is a route registered by the server HttpController
 * @post rejects if the server responds with a non-2xx status
 */
export async function post<Res, Req = unknown>(url: string, body: Req): Promise<Res> {
    const response = await client.post<Res>(url, body)
    return response.data
}
