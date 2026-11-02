# MVC

This project is largly based on plugin system.
The MVC model will be divided into several submodules:

- Core: refers to `auto-track`
- Frontend: refers to `@auto-track/web`
- Canvas: refers to `@auto-track/plugin-canvas`
- Calendar: refers to `@auto-track/plugin-calendar`
- Microsoft To-Do: refers to `@auto-track/plugin-mstd`
- UBC Terms: refers to `@auto-track/plugin-ubc-terms`
- Regex Filter: refers to `@auto-track/plugin-regex-filter`

## Core

- Models
    + Task
        - Source: `prisma/models/task.prisma`
        - Description: Represent a single academic task
        - Access:
            + SourceProvider should create Task instance via CoreController
            + TargetProvider should read Task instance via CoreController
    + Course
        - Source: `prisma/models/course.prisma`
        - Description: Represent a course in a given Term that Tasks belong to
        - Access:
            + Plugins should create, read and update Course instance via CoreController
    + Term
        - Source: `prisma/models/timing.prisma`
        - Description: Represent a single academic term with its season and date range that Courses belong to
        - Access:
            + Plugins should create, read and update Term instance via CoreController
    + SourceProviderInstance
        - Source: `prisma/models/plugin.prisma`
        - Description: Represent a single configured instance of a source provider, e.g. one Canvas account
        - Access:
            + CoreController should create and update SourceProviderInstance from user configuration
            + SourceProvider should read its own SourceProviderInstance config via CoreController
    + TargetProviderInstance
        - Source: `prisma/models/plugin.prisma`
        - Description: Represent a single configured instance of a target provider, e.g. one Microsoft To-Do list
        - Access:
            + CoreController should create and update TargetProviderInstance from user configuration
            + TargetProvider should read its own TargetProviderInstance config via CoreController
    + Event
        - Source: `prisma/models/audit.prisma`
        - Description: Represent a single audit record of a change to a Task, SourceProviderInstance or TargetProviderInstance
        - Access:
            + CoreController should create Event instance whenever one of the above changes
            + Plugins should not create Event instance directly
    + ScheduledTask
        - Source: `prisma/models/schedule.prisma`
        - Description: Represent a single periodic job and its trigger timing, persisted so schedules survive restarts
        - Access:
            + Plugins should create and remove ScheduledTask instance via CoreController
            + CoreScheduler should read ScheduledTask instance and update `nextTriggerAt` after each trigger

- Views

- Controller
    + HttpController
        - Source: `src/api/index.ts`
        - Description: Expose the HTTP API under `/api/v1` for the frontend
        - Access:
            + Frontend should add, remove and configure SourceProviderInstance and TargetProviderInstance via `/api/v1/manage` (`addSource`, `addTarget`, `removeSource`, `removeTarget`, `setSourceConfig`, `setTargetConfig`)
            + Frontend should list, get, add and update Task via `/api/v1/task` (`list`, `get`, `add`, `set`)
            + HttpController should read and write models through the PrismaClient attached to the Fastify instance
    + AssetRouter
        - Source: `src/api/asset-router/index.ts`
        - Description: Serve web assets provided by plugins over HTTP
        - Access:
            + Plugins should be registered to AssetRouter via `registerPlugin` so their assets are served
            + AssetRouter should register its routes on the Fastify instance via `registerRoutes`
    + CoreAPIController
        - Source: `src/core/index.ts`
        - Description: Bootstrap the application from `Config` (`src/core/config.ts`), own the Fastify instance and attach PrismaClient to it
        - Access:
            + The entry point should start the application via `runApp` with a `Config`
            + Other components should get the shared Fastify instance, and PrismaClient through it, via `getFastify`
    + PluginManager
        - Source: `src/plugins/plugin-manager.ts`
        - Description: Load plugin packages and keep the registry of loaded plugins, each described by `Plugin` (`src/plugins/plugin.ts`)
        - Access:
            + Plugins should be loaded from their package path via `loadPlugin`
            + Other components should look up loaded plugins via `getPlugin` and `listPlugins`
    + CoreScheduler
        - Source: `src/schedule/index.ts`
        - Description: Run periodic jobs registered by plugins and persist them as ScheduledTask
        - Access:
            + Plugins should register a periodic job via `schedule` with a label, period, optional start time, optional expiry and a callback
            + CoreScheduler should be started via `start` during application startup
            + CoreScheduler should create, read and update ScheduledTask instance