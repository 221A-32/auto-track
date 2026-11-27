// Types for plugins. Plugins are loaded separately from the server, so they import
// only types from here; runtime values (EventBus instances etc.) come from `AutoTrack`.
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
    ProviderInstancePatch,
    ProviderInstanceError
} from './core/providers'
export type { Plugin, PluginOnLoad } from './plugins/plugin'
export type { Course, Prisma, Task, Term, TaskType, Season } from './generated/prisma/client'
export { getAppInstance } from './main'
