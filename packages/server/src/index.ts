// Public API of the server for plugins. When a plugin imports `@auto-track/server`,
// the plugin manager hands it these exports of the running server (see `exposeServerModule`),
// so plugins must not bundle this package.
export { Events } from './plugins/events'
export { ProviderInstanceError, ProviderRejection } from './core/providers'
export { SourceAuthExpiredError } from './core/source-provider'
export { getAppInstance } from './main'

export type { AutoTrack } from './core'
export type { StudentTask, StudentCourse, StudentTerm } from './core/task'
export type { SourceProvider, SourceProviderFactory } from './core/source-provider'
export type { TargetProvider, TargetProviderFactory } from './core/target-provider'
export type {
    ActiveProvider,
    ActiveSource,
    ActiveTarget,
    ProviderInstanceErrorReason,
    ProviderInstanceFields,
    ProviderInstancePatch
} from './core/providers'
export type { Plugin, PluginOnLoad } from './plugins/plugin'
export type { Course, Prisma, Task, Term, TaskType, Season, SourceProviderInstance, SourceStatus, TargetProviderInstance } from './generated/prisma/client'
