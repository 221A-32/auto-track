/*
 * Stands in for `@auto-track/server`, which at runtime is the running server: the classes and
 * the one function this plugin takes from it.
 */

export class ProviderRejection extends Error {
    override name = "ProviderRejection"
}

export class ProviderInstanceError extends Error {
    override name = "ProviderInstanceError"
    readonly reason: string

    constructor(reason: string, message: string, options?: ErrorOptions) {
        super(message, options)
        this.reason = reason
    }
}

export class PushError extends Error {
    override name = "PushError"
}

export class TargetAuthExpiredError extends Error {
    override name = "TargetAuthExpiredError"
}

export function metadataTag(task: { id: string }): string {
    return `[at:${task.id}]`
}
