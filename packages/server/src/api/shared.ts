export class Errors {
    static readonly ILLEGAL_REQUEST = "IllegalRequest"
    static readonly NOT_FOUND = "NotFound"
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
