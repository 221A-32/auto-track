/*
 * JSON Schemas of the request and response bodies.
 *
 * Fastify validates requests against them and serializes responses through them, and
 * `@fastify/swagger` builds the OpenAPI document from them, so they are the one description
 * of the API. A response
 * schema lists every property that may leave the server, so a field that is not listed here,
 * such as the config of a provider instance, is dropped even if a handler returns it.
 */

const timestamp = { type: "string", format: "date-time" } as const
const nullableString = { type: [ "string", "null" ] } as const

export const errorSchema = {
    type: "object",
    additionalProperties: false,
    required: [ "error", "message", "data" ],
    properties: {
        error: { type: "string", description: "Machine-readable kind of the error." },
        message: { type: "string", description: "One line that can be shown to the user." },
        data: { type: "null" }
    }
} as const

export const idParamsSchema = {
    type: "object",
    required: [ "id" ],
    properties: {
        id: { type: "string", minLength: 1 }
    }
} as const

export const pluginSchema = {
    type: "object",
    additionalProperties: false,
    required: [ "name", "version", "author", "builtin", "source", "target", "webEntry" ],
    properties: {
        name: { type: "string", description: "Package name, unique among loaded plugins." },
        version: { type: "string" },
        author: { type: "array", items: { type: "string" } },
        builtin: { type: "boolean", description: "Whether the plugin ships with the server." },
        source: { type: "boolean", description: "Whether sources can be added with this plugin." },
        target: { type: "boolean", description: "Whether targets can be added with this plugin." },
        webEntry: {
            ...nullableString,
            description: "URL of the ES module that renders the plugin's views, or null if the plugin has none."
        }
    }
} as const

export const pluginConfigSchema = {
    description: "Settings defined by the plugin.",
    type: "object",
    additionalProperties: true
} as const

export const providerInstanceSchema = {
    description: "A source or a target. Its config is never returned.",
    type: "object",
    additionalProperties: false,
    required: [ "id", "pluginId", "label", "enabled", "active", "summary", "createdAt", "updatedAt" ],
    properties: {
        id: { type: "string" },
        pluginId: { type: "string", description: "Name of the plugin that provides it." },
        label: { type: "string", description: "Name shown to the user." },
        enabled: { type: "boolean", description: "Whether runs use it." },
        active: {
            type: "boolean",
            description: "Whether its provider is built and used by runs. False when it is disabled, and when it is "
                + "enabled but its plugin is not loaded or rejected the saved config."
        },
        summary: {
            ...nullableString,
            description: "One line from the plugin about the connection, e.g. its address and account; never credentials. "
                + "Null if the instance is not active or the plugin tells nothing."
        },
        createdAt: timestamp,
        updatedAt: timestamp
    }
} as const

export const sourceInstanceSchema = {
    ...providerInstanceSchema,
    description: "A source. Its config is never returned.",
    required: [ ...providerInstanceSchema.required, "status", "lastSuccessAt", "lastError" ],
    properties: {
        ...providerInstanceSchema.properties,
        status: {
            type: "string",
            enum: [ "OK", "STALE", "EXPIRED" ],
            description: "Outcome of the last fetch. `STALE`: it failed, and the Tasks are from an earlier one. "
                + "`EXPIRED`: the source no longer accepts the saved credentials; send a new `config`."
        },
        lastSuccessAt: {
            type: [ "string", "null" ],
            format: "date-time",
            description: "When the last fetch that read everything finished, or null before the first one."
        },
        lastError: {
            ...nullableString,
            description: "One line that can be shown to the user on why the last fetch failed, or null while the status is `OK`."
        }
    }
} as const

export const targetInstanceSchema = {
    ...providerInstanceSchema,
    description: "A target. Its config is never returned.",
    required: [ ...providerInstanceSchema.required, "status", "lastError" ],
    properties: {
        ...providerInstanceSchema.properties,
        status: {
            type: "string",
            enum: [ "OK", "ERROR", "SIGN_IN_REQUIRED" ],
            description: "Outcome of the last run that published to it. `ERROR`: some Tasks could not be published. "
                + "`SIGN_IN_REQUIRED`: the target no longer accepts the saved credentials; send a new `config`."
        },
        lastError: {
            ...nullableString,
            description: "One line that can be shown to the user on what went wrong, or null while the status is `OK`."
        }
    }
} as const

export const providerInstanceCreateSchema = {
    type: "object",
    additionalProperties: false,
    required: [ "pluginId", "label", "config" ],
    properties: {
        pluginId: {
            type: "string",
            minLength: 1,
            description: "Name of a loaded plugin that provides this kind of instance."
        },
        label: { type: "string", minLength: 1, maxLength: 100 },
        enabled: { type: "boolean", default: true },
        config: {
            type: "object",
            additionalProperties: true,
            description: "Connection settings and credentials, defined by the plugin."
        }
    }
} as const

export const providerInstanceUpdateSchema = {
    type: "object",
    additionalProperties: false,
    minProperties: 1,
    properties: {
        label: { type: "string", minLength: 1, maxLength: 100 },
        enabled: { type: "boolean" },
        config: { type: "object", additionalProperties: true, description: "Replaces the whole config." }
    }
} as const

export const taskSchema = {
    type: "object",
    additionalProperties: false,
    required: [
        "id", "title", "brief", "link", "due", "done", "type", "sourceType", "excludedBy", "availability", "targets", "sourceId", "identifier",
        "course", "lastSyncedAt", "createdAt", "updatedAt"
    ],
    properties: {
        id: { type: "string" },
        title: { type: "string" },
        brief: { type: "string" },
        link: { type: "string" },
        due: { type: [ "string", "null" ], format: "date-time", description: "Deadline, or null if the Task has none." },
        done: { type: "boolean" },
        type: { type: "string", enum: [ "ASSIGNMENT", "QUIZ", "EXAM", "LECTURE", "LAB", "TUTORIAL", "ANNOUNCEMENT", "OTHER" ] },
        sourceType: {
            ...nullableString,
            description: "What the source itself calls the kind of the Task, e.g. `discussion_topic`, or null if it does not tell."
        },
        excludedBy: {
            type: "array",
            items: { type: "string" },
            description: "What excludes the Task from every target, e.g. the names of rules. Empty for an eligible Task."
        },
        availability: {
            type: "string",
            enum: [ "PRESENT", "MISSING", "UNCONFIRMED" ],
            description: "`PRESENT`: seen in the last fetch that read its whole source. `MISSING`: that fetch should have "
                + "returned it and did not. `UNCONFIRMED`: it cannot be told, because the source was removed, its last "
                + "fetch failed, or the Task is due outside the time span the source reads."
        },
        targets: {
            description: "What became of the Task in each target it was published to. A target without an entry "
                + "has no copy of it yet.",
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                required: [ "targetId", "state", "error", "pushedAt" ],
                properties: {
                    targetId: { type: "string" },
                    state: {
                        type: "string",
                        enum: [ "SYNCED", "FAILED", "REMOVED_IN_TARGET" ],
                        description: "`REMOVED_IN_TARGET`: the user deleted it there, and it is not created again."
                    },
                    error: { ...nullableString, description: "Why the last attempt failed, or null unless the state is `FAILED`." },
                    pushedAt: { type: [ "string", "null" ], format: "date-time", description: "When it was last written to the target." }
                }
            }
        },
        sourceId: {
            ...nullableString,
            description: "Id of the source it was fetched from, or null once that source is removed."
        },
        identifier: { type: "string", description: "Identifier of the Task on its source." },
        course: {
            description: "The course the Task belongs to.",
            type: "object",
            additionalProperties: false,
            required: [ "id", "shortName", "name", "term" ],
            properties: {
                id: { type: "string", description: "Id of the course, as in `GET /courses`." },
                shortName: { ...nullableString, description: "Short name of the course, or null if it has none." },
                name: { type: "string", description: "Full name of the course: the one the user gave it, or else the one the source of the Task gives it." },
                term: { ...nullableString, description: "Name of the term as the source gives it, or null if that is not known." }
            }
        },
        lastSyncedAt: { ...timestamp, description: "When the Task was last fetched from its source." },
        createdAt: timestamp,
        updatedAt: timestamp
    }
} as const

export const taskQuerySchema = {
    type: "object",
    additionalProperties: false,
    properties: {
        sourceId: { type: "string", minLength: 1, description: "Only Tasks from this source." },
        courseId: { type: "string", minLength: 1, description: "Only Tasks of this Course." },
        q: { type: "string", minLength: 1, description: "Only Tasks whose title contains this text, ignoring case." },
        status: { type: "string", enum: [ "eligible", "excluded" ], description: "Only Tasks that are, or are not, excluded from every target." }
    }
} as const

export const courseSchema = {
    description: "A course as the user sees it. One or more sources each report it as a course of their own.",
    type: "object",
    additionalProperties: false,
    required: [ "id", "shortName", "name", "archived", "sources" ],
    properties: {
        id: { type: "string" },
        shortName: {
            ...nullableString,
            description: "Short name that targets build categories and titles from. Null until the user sets one or a source suggests one."
        },
        name: {
            ...nullableString,
            description: "Full name the user gave the course. While it is null, the course goes by the name its source gives it."
        },
        archived: { type: "boolean", description: "Whether the user put the course away. A new course of a source is never added to an archived one." },
        sources: {
            description: "The course as each source reports it; never empty.",
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                required: [ "id", "sourceId", "name", "term", "active" ],
                properties: {
                    id: { type: "string" },
                    sourceId: { ...nullableString, description: "Id of the source, or null once that source is removed." },
                    name: { type: "string", description: "Full name of the course on the source." },
                    term: { ...nullableString, description: "Name of the term as the source gives it, or null if that is not known." },
                    active: { type: "boolean", description: "Whether the course is still running on the source." }
                }
            }
        }
    }
} as const

export const courseUpdateSchema = {
    type: "object",
    additionalProperties: false,
    minProperties: 1,
    properties: {
        shortName: { type: [ "string", "null" ], maxLength: 100 },
        name: { type: [ "string", "null" ], maxLength: 200 },
        archived: { type: "boolean" }
    }
} as const

export const sourceCourseMoveSchema = {
    type: "object",
    additionalProperties: false,
    required: [ "courseId" ],
    properties: {
        courseId: {
            type: [ "string", "null" ],
            minLength: 1,
            description: "Id of the course to move it into, or null to give it a new course of its own."
        }
    }
} as const

const count = { type: "integer" } as const

export const runSchema = {
    type: "object",
    additionalProperties: false,
    required: [ "id", "trigger", "sourceId", "targetId", "status", "startedAt", "finishedAt", "result" ],
    properties: {
        id: { type: "string" },
        trigger: { type: "string", enum: [ "manual", "scheduled" ] },
        sourceId: {
            ...nullableString,
            description: "The only source fetched, or null if the run is not limited to one source."
        },
        targetId: {
            ...nullableString,
            description: "The only target published to, or null if the run is not limited to one target. "
                + "A run limited to a target fetches no source."
        },
        status: {
            type: "string",
            enum: [ "running", "finished", "failed" ],
            description: "`finished`: the run went through every step, and `result` tells what failed along the way. "
                + "`failed`: the run itself broke off."
        },
        startedAt: timestamp,
        finishedAt: { type: [ "string", "null" ], format: "date-time" },
        result: {
            description: "Counts of the run, or null unless the status is `finished`. Publications are counted "
                + "per Task and target.",
            type: [ "object", "null" ],
            additionalProperties: false,
            required: [
                "sources", "sourcesFailed", "targets", "saved", "canceled", "pullFailed",
                "tasks", "excluded", "created", "updated", "unchanged", "pushFailed", "sourceResults", "targetResults"
            ],
            properties: {
                sources: count,
                sourcesFailed: count,
                targets: count,
                saved: count,
                canceled: count,
                pullFailed: count,
                tasks: { ...count, description: "Tasks considered for publishing: every Task of a source that still exists." },
                excluded: { ...count, description: "Of those, the Tasks excluded from every target, e.g. by a rule." },
                created: { ...count, description: "Publications that wrote a Task to a target for the first time." },
                updated: { ...count, description: "Publications that brought the copy in a target up to date." },
                unchanged: { ...count, description: "Publications skipped because the target already held the current content." },
                pushFailed: count,
                sourceResults: {
                    description: "What the run did with each source it fetched.",
                    type: "array",
                    items: {
                        type: "object",
                        additionalProperties: false,
                        required: [ "sourceId", "label", "saved", "canceled", "failed", "ok" ],
                        properties: {
                            sourceId: { type: "string" },
                            label: { type: "string", description: "Label of the source when the run started." },
                            saved: count,
                            canceled: count,
                            failed: count,
                            ok: { type: "boolean", description: "False if the fetch itself failed, so the source may not have been read completely." }
                        }
                    }
                },
                targetResults: {
                    description: "What the run did with each target it published to.",
                    type: "array",
                    items: {
                        type: "object",
                        additionalProperties: false,
                        required: [ "targetId", "label", "created", "updated", "unchanged", "excluded", "removed", "failed" ],
                        properties: {
                            targetId: { type: "string" },
                            label: { type: "string", description: "Label of the target when the run started." },
                            created: count,
                            updated: count,
                            unchanged: count,
                            excluded: { ...count, description: "Tasks a plugin kept from this target only." },
                            removed: { ...count, description: "Tasks the user deleted in the target; they are not created again." },
                            failed: count
                        }
                    }
                }
            }
        }
    }
} as const

export const scheduleSchema = {
    description: "When runs are started automatically.",
    type: "object",
    additionalProperties: false,
    required: [ "enabled", "periodMs", "nextRunAt" ],
    properties: {
        enabled: { type: "boolean", description: "Whether runs are started on a schedule. Manual runs always work." },
        periodMs: { type: "integer", description: "Interval between scheduled runs, in milliseconds." },
        nextRunAt: {
            type: [ "string", "null" ],
            format: "date-time",
            description: "When the next scheduled run starts, or null while the schedule is off."
        }
    }
} as const

export const scheduleUpdateSchema = {
    type: "object",
    additionalProperties: false,
    required: [ "enabled", "periodMs" ],
    properties: {
        enabled: { type: "boolean" },
        // One second to the longest interval the scheduler can hold, about 24 days
        periodMs: { type: "integer", minimum: 1000, maximum: 2147483647 }
    }
} as const

export const runQuerySchema = {
    type: "object",
    additionalProperties: false,
    properties: {
        limit: { type: "integer", minimum: 1, maximum: 10, default: 10 }
    }
} as const

/** Schema of a JSON array of `items` */
export function listOf<T extends object>(items: T) {
    return { type: "array", items } as const
}
