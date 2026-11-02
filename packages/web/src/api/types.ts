// Stub Type
// TODO Align with the server once request and response bodies are decided

/**
 * Fields of a Task returned by the server.
 */
export type Task = Partial<{
    /** Id of the Task */
    id: string
    /** Title of the Task */
    title: string
    // TODO
}>

/**
 * Filter for listing Tasks.
 */
export type TaskFilter = Record<string, unknown> // TODO

/**
 * Body for creating a SourceProviderInstance or TargetProviderInstance.
 */
export interface ProviderInstanceInput {
    /** Name of the plugin providing the instance */
    providerId: string
    /** Label shown to the user */
    label: string
    /** Plugin defined config */
    config: unknown
}

/**
 * Body for replacing the config of a SourceProviderInstance or TargetProviderInstance.
 */
export interface ProviderConfigInput {
    /** Id of the instance */
    id: string
    /** Plugin defined config */
    config: unknown
}
