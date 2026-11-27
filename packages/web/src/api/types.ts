/*
 * Request and response bodies of the server HTTP API.
 *
 * They mirror the route schemas in `packages/server/src/api/schemas.ts`; the server serves
 * the full description at `/api/v1/openapi.json`.
 */

/** Kind of an error response */
export type ErrorCode = "IllegalRequest" | "NotFound" | "Conflict" | "ConfigRejected" | "Internal"

/** A loaded plugin and what it provides */
export interface Plugin {
    /** Package name, unique among loaded plugins */
    name: string
    version: string
    author: string[]
    /** Whether the plugin ships with the server */
    builtin: boolean
    /** Whether sources can be added with this plugin */
    source: boolean
    /** Whether targets can be added with this plugin */
    target: boolean
    /** URL of the ES module that renders the plugin's views, or null if it has none */
    webEntry: string | null
}

/** Settings of a plugin as a whole; the fields are defined by the plugin */
export type PluginConfig = Record<string, unknown>

/** A source or a target. Its config is never returned by the server. */
export interface ProviderInstance {
    id: string
    /** Name of the plugin that provides it */
    pluginId: string
    /** Name shown to the user */
    label: string
    /** Whether runs use it */
    enabled: boolean
    /** Whether its provider is built; false when disabled or when the saved config was rejected */
    active: boolean
    /** One line from the plugin about the connection, e.g. its address and account; null if it tells nothing */
    summary: string | null
    /** ISO 8601 timestamp */
    createdAt: string
    /** ISO 8601 timestamp */
    updatedAt: string
    /**
     * Sources only: outcome of the last fetch. `STALE`: it failed, and the items are from an
     * earlier one. `EXPIRED`: the source no longer accepts the saved credentials.
     */
    status?: "OK" | "STALE" | "EXPIRED"
    /** Sources only: ISO 8601 timestamp of the last fetch that read everything, or null before the first one */
    lastSuccessAt?: string | null
    /** Sources only: one line on why the last fetch failed, or null while `status` is `OK` */
    lastError?: string | null
}

/** Body for adding a source or a target */
export interface ProviderInstanceCreate {
    /** Name of a loaded plugin that provides this kind of instance */
    pluginId: string
    label: string
    /** True if omitted */
    enabled?: boolean
    /** Connection settings and credentials, defined by the plugin */
    config: Record<string, unknown>
}

/** Body for changing a source or a target; omitted fields are kept */
export interface ProviderInstanceUpdate {
    label?: string
    enabled?: boolean
    /** Replaces the whole config */
    config?: Record<string, unknown>
}

/** An item fetched from a source */
export interface Task {
    id: string
    title: string
    /** Description of the Task */
    brief: string
    /** Link to the Task on its source */
    link: string
    /** ISO 8601 timestamp, or null if the Task has no deadline */
    due: string | null
    done: boolean
    type: "ASSIGNMENT" | "QUIZ" | "EXAM" | "LECTURE" | "LAB" | "TUTORIAL" | "ANNOUNCEMENT" | "OTHER"
    /** Id of the source it was fetched from, or null once that source is removed */
    sourceId: string | null
    /** Identifier of the Task on its source */
    identifier: string
    course: TaskCourse
    /** ISO 8601 timestamp of the last fetch from its source */
    lastSyncedAt: string
    /** ISO 8601 timestamp */
    createdAt: string
    /** ISO 8601 timestamp */
    updatedAt: string
}

/** The course a Task belongs to, as far as a Task tells */
export interface TaskCourse {
    /** Id of the course, as in the list of courses */
    id: string
    /** Short name of the course, or null if it has none */
    shortName: string | null
    /** Full name of the course: the one the user gave it, or else the one the source of the Task gives it */
    name: string
    /** Name of the term as the source gives it, or null if that is not known */
    term: string | null
}

/** A course as one source reports it */
export interface SourceCourse {
    id: string
    /** Id of the source, or null once that source is removed */
    sourceId: string | null
    /** Full name of the course on the source */
    name: string
    /** Name of the term as the source gives it, or null if that is not known */
    term: string | null
    /** Whether the course is still running on the source */
    active: boolean
}

/** A course as the user sees it; one or more sources each report it as a course of their own */
export interface Course {
    id: string
    /** Short name that targets build categories and titles from; null until set or suggested by a source */
    shortName: string | null
    /** Full name the user gave the course; while it is null, the course goes by the name its source gives it */
    name: string | null
    /** Whether the user put the course away */
    archived: boolean
    /** The course as each source reports it; never empty */
    sources: SourceCourse[]
}

/** Body for changing a course; omitted fields are kept */
export interface CourseUpdate {
    /** Null clears it, so that the next fetch takes the name a source suggests */
    shortName?: string | null
    /** Null clears it, so that the course goes by the name its source gives it */
    name?: string | null
    archived?: boolean
}

/** Counts of a finished run; publications are counted per Task and target */
export interface RunResult {
    /** Number of sources fetched */
    sources: number
    /** Sources whose fetch failed, so they may not have been read completely */
    sourcesFailed: number
    /** Number of targets published to */
    targets: number
    /** Tasks created or replaced from the sources */
    saved: number
    /** Fetched Tasks that a plugin refused to save */
    canceled: number
    /** Fetched Tasks that could not be saved */
    pullFailed: number
    /** Number of Tasks considered for publishing */
    tasks: number
    pushed: number
    /** Publications a plugin excluded, e.g. by a rule */
    pushExcluded: number
    pushFailed: number
    /** What the run did with each source it fetched */
    sourceResults: SourceRunResult[]
    /** What the run did with each target it published to */
    targetResults: TargetRunResult[]
}

/** What one run did with one source */
export interface SourceRunResult {
    sourceId: string
    /** Label of the source when the run started */
    label: string
    saved: number
    canceled: number
    failed: number
    /** False if the fetch itself failed, so the source may not have been read completely */
    ok: boolean
}

/** What one run did with one target */
export interface TargetRunResult {
    targetId: string
    /** Label of the target when the run started */
    label: string
    pushed: number
    /** Publications a plugin excluded, e.g. by a rule */
    excluded: number
    failed: number
}

/** A refresh run, in progress or over */
export interface Run {
    id: string
    trigger: "manual" | "scheduled"
    /** The only source fetched, or null if the run is not limited to one source */
    sourceId: string | null
    /** The only target published to, or null if the run is not limited to one target */
    targetId: string | null
    /** `finished`: went through every step, see `result`; `failed`: the run itself broke off */
    status: "running" | "finished" | "failed"
    /** ISO 8601 timestamp */
    startedAt: string
    /** ISO 8601 timestamp, or null while the run is in progress */
    finishedAt: string | null
    /** Null unless `status` is `finished` */
    result: RunResult | null
}

/** When runs are started automatically */
export interface Schedule {
    /** Whether runs are started on a schedule; manual runs always work */
    enabled: boolean
    /** Interval between scheduled runs, in milliseconds */
    periodMs: number
    /** ISO 8601 timestamp of the next scheduled run, or null while the schedule is off */
    nextRunAt: string | null
}

/** Filters for listing Tasks; an omitted filter matches everything */
export interface TaskFilter {
    /** Only Tasks from this source */
    sourceId?: string | undefined
    /** Only Tasks of this Course */
    courseId?: string | undefined
    /** Only Tasks whose title contains this text, ignoring case */
    q?: string | undefined
}
