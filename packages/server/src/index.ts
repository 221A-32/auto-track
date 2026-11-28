// Public API of the server for plugins. When a plugin imports `@auto-track/server`,
// the plugin manager hands it these exports of the running server (see `exposeServerModule`),
// so plugins must not bundle this package.
export { Events } from './plugins/events'
export { ProviderInstanceError, ProviderRejection } from './core/providers'
export { SourceAuthExpiredError } from './core/source-provider'
export { anchorOf, anchorTag, PushError, TargetAuthExpiredError } from './core/target-provider'
export { getAppInstance } from './main'

export type { AutoTrack } from './core'
export type { CoursePatch, CourseWithSources, MoveResult } from './core/courses'
export type { StudentTask, StudentCourse } from './core/task'
export type { SourceProvider, SourceProviderFactory } from './core/source-provider'
export type { PushedTask, PushResult, RemoteTask, TargetProvider, TargetProviderFactory, TaskCourse } from './core/target-provider'
export type { Availability, PublishCounts } from './core/publish'
export type {
    ActiveProvider,
    ActiveSource,
    ActiveTarget,
    ProviderInstanceErrorReason,
    ProviderInstanceFields,
    ProviderInstancePatch
} from './core/providers'
export type { Plugin, PluginOnLoad } from './plugins/plugin'
export type { Course, Prisma, SourceCourse, Task, TaskType, SourceProviderInstance, SourceStatus, TargetProviderInstance, TargetStatus, TaskTarget, TaskTargetState } from './generated/prisma/client'
