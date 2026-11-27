import z from 'zod'

const TaskTypes = [ "ASSIGNMENT", "QUIZ", "EXAM", "LECTURE", "LAB", "TUTORIAL", "ANNOUNCEMENT", "OTHER" ] as const

/** Config of the plugin itself, stored through `app.getConfig` / `app.saveConfig` */
export const PluginConfig = z.object({
    /** Period of the heartbeat job */
    heartbeatMs: z.number().int().positive().default(60_000),
    /** Appended to the title of every Task through `evTaskCreate`; empty means unchanged */
    titleSuffix: z.string().default(""),
    /** Course the example source puts its Tasks in, created on first use */
    demoCourseId: z.string().optional(),
    /** A rule: Tasks whose title contains one of these, ignoring case, are excluded from every target */
    excludeTitles: z.array(z.string().min(1)).default([])
})

export type PluginConfig = z.infer<typeof PluginConfig>

/** Config of an example SourceProviderInstance */
export const SourceConfig = z.object({
    /** Number of Tasks every pull yields */
    count: z.number().int().min(0).default(3),
    /** Prefix of the generated titles */
    prefix: z.string().default("Example"),
    /** Course of the generated Tasks; the plugin's demo course if omitted */
    courseId: z.string().optional(),
    /** Throw after yielding the Task with this index, to test a failing pull */
    failAfter: z.number().int().optional(),
    /** Written back by the source after every pull */
    lastPulledAt: z.string().optional()
})

export type SourceConfig = z.infer<typeof SourceConfig>

/** Config of an example TargetProviderInstance */
export const TargetConfig = z.object({
    /** Task types this target never receives, excluded through `evTaskPush` */
    excludeTypes: z.array(z.enum(TaskTypes)).default([]),
    /** Throw when pushing a Task whose title contains this, to test a failing push */
    failOnTitle: z.string().optional(),
    /** Put the short name of the course in front of the title instead of using it as a category */
    prefixCourse: z.boolean().default(false),
    /** Reject every push as if the sign-in had run out, to test a target that needs one */
    signedOut: z.boolean().default(false)
})

export type TargetConfig = z.infer<typeof TargetConfig>

/** Body of a request adding or changing a provider instance */
export const InstanceBody = z.object({
    label: z.string().optional(),
    enabled: z.boolean().optional(),
    config: z.record(z.string(), z.json()).optional()
})

export const CourseBody = z.object({
    name: z.string(),
    /** Short name to suggest; decides which course of the user a new course is put into */
    shortName: z.string().optional(),
    /** Name of the term, kept as given */
    term: z.string().nullable().default(null),
    active: z.boolean().default(true)
})

export const TaskBody = z.object({
    title: z.string(),
    brief: z.string().default(""),
    link: z.string().default(""),
    /** Due time; a timestamp in ms or an ISO string, or null for a Task without a deadline */
    due: z.coerce.date().transform(it => it.getTime()).nullable().default(null),
    done: z.boolean().default(false),
    source: z.string(),
    course: z.string(),
    type: z.enum(TaskTypes).default("ASSIGNMENT"),
    identifier: z.string()
})

export const BuiltinSyncBody = z.object({
    period: z.number().int().positive()
})
