export class Errors {
    static readonly ILLEGAL_REQUEST = "IllegalRequest"
    static readonly NOT_FOUND = "NotFound"
    static readonly CONFLICT = "Conflict"
    static readonly CONFIG_REJECTED = "ConfigRejected"
    static readonly INTERNAL = "Internal"
}

export function apiBaseError(schema: object | null) {
    let dataType!: object
    if (schema) {
        dataType = { anyOf: [ schema, { type: "null" } ] }
    } else {
        dataType = { type: "null" }
    }

    return {
        type: "object",
        properties: {
            error: { type: "string" },
            message: { type: "string" },
            data: dataType
        },
        required: []
    }
}

export function mkAPIError<T>(error: string, message: string, data: T | null | undefined) {
    return {
        error,
        message,
        data
    }
}

/**
 * Thrown by a route handler to answer with the error body of the API.
 */
export class ApiError extends Error {
    /** HTTP status of the response */
    readonly statusCode: number
    /** One of `Errors`, sent as `error` */
    readonly code: string

    /**
     * @param statusCode HTTP status of the response
     * @param code one of `Errors`
     * @param message one line that can be shown to the user; must not contain credentials
     */
    constructor(statusCode: number, code: string, message: string) {
        super(message)

        this.name = "ApiError"
        this.statusCode = statusCode
        this.code = code
    }

    static notFound(message: string): ApiError {
        return new ApiError(404, Errors.NOT_FOUND, message)
    }

    static conflict(message: string): ApiError {
        return new ApiError(409, Errors.CONFLICT, message)
    }
}
