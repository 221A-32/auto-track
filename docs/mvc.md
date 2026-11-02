# MVC

This project is largly based on plugin system.
The MVC model will be divided into several submodules:

- Core: refers to `@auto-track/server`
- Frontend: refers to `@auto-track/web`
- Canvas: refers to `@auto-track/plugin-canvas`
- Calendar: refers to `@auto-track/plugin-calendar`
- Microsoft To-Do: refers to `@auto-track/plugin-mstd`

## Core

- Models
    + Task
        - Source: `packages/server/prisma/models/task.prisma`
        - Description: Represent a single academic task
        - Access:
            + SourceProvider should create Task instance via CoreController
            + TargetProvider should read Task instance via CoreController
    + Course
        - Source: `packages/server/prisma/models/course.prisma`
        - Description: Represent a course in a given Term that Tasks belong to
        - Access:
            + Plugins should create, read and update Course instance via CoreController
    + Term
        - Source: `packages/server/prisma/models/timing.prisma`
        - Description: Represent a single academic term with its season and date range that Courses belong to
        - Access:
            + Plugins should create, read and update Term instance via CoreController
    + SourceProviderInstance
        - Source: `packages/server/prisma/models/plugin.prisma`
        - Description: Represent a single configured instance of a source provider, e.g. one Canvas account
        - Access:
            + CoreController should create and update SourceProviderInstance from user configuration
            + SourceProvider should read its own SourceProviderInstance config via CoreController
    + TargetProviderInstance
        - Source: `packages/server/prisma/models/plugin.prisma`
        - Description: Represent a single configured instance of a target provider, e.g. one Microsoft To-Do list
        - Access:
            + CoreController should create and update TargetProviderInstance from user configuration
            + TargetProvider should read its own TargetProviderInstance config via CoreController
    + Event
        - Source: `packages/server/prisma/models/audit.prisma`
        - Description: Represent a single audit record of a change to a Task, SourceProviderInstance or TargetProviderInstance
        - Access:
            + CoreController should create Event instance whenever one of the above changes
            + Plugins should not create Event instance directly
    + ScheduledTask
        - Source: `packages/server/prisma/models/schedule.prisma`
        - Description: Represent a single periodic job and its trigger timing, persisted so schedules survive restarts
        - Access:
            + Plugins should create and remove ScheduledTask instance via CoreController
            + CoreScheduler should read ScheduledTask instance and update `nextTriggerAt` after each trigger

- Views

- Controller
    + HttpController
        - Source: `packages/server/src/api/index.ts`
        - Description: Expose the HTTP API under `/api/v1` for the frontend
        - Access:
            + Frontend should add, remove and configure SourceProviderInstance and TargetProviderInstance via `/api/v1/manage` (`addSource`, `addTarget`, `removeSource`, `removeTarget`, `setSourceConfig`, `setTargetConfig`)
            + Frontend should list, get, add and update Task via `/api/v1/task` (`list`, `get`, `add`, `set`)
            + HttpController should read and write models through the PrismaClient attached to the Fastify instance
    + AssetRouter
        - Source: `packages/server/src/api/asset-router/index.ts`
        - Description: Serve web assets provided by plugins over HTTP
        - Access:
            + Plugins should be registered to AssetRouter via `registerPlugin` so their assets are served
            + AssetRouter should register its routes on the Fastify instance via `registerRoutes`
    + CoreAPIController
        - Source: `packages/server/src/core/index.ts`
        - Description: Bootstrap the application from `Config` (`packages/server/src/core/config.ts`), own the Fastify instance and attach PrismaClient to it
        - Access:
            + The entry point should start the application via `runApp` with a `Config`
            + Other components should get the shared Fastify instance, and PrismaClient through it, via `getFastify`
    + PluginManager
        - Source: `packages/server/src/plugins/plugin-manager.ts`
        - Description: Load plugin packages and keep the registry of loaded plugins, each described by `Plugin` (`packages/server/src/plugins/plugin.ts`)
        - Access:
            + Plugins should be loaded from their package path via `loadPlugin`
            + Other components should look up loaded plugins via `getPlugin` and `listPlugins`
    + CoreScheduler
        - Source: `packages/server/src/schedule/index.ts`
        - Description: Run periodic jobs registered by plugins and persist them as ScheduledTask
        - Access:
            + Plugins should register a periodic job via `schedule` with a label, period, optional start time, optional expiry and a callback
            + CoreScheduler should be started via `start` during application startup
            + CoreScheduler should create, read and update ScheduledTask instance


## Frontend

The frontend is a separate package served to the browser and communicates with the server only through HttpController.
Views are placeholders until the server API is stable; their implementation and framework are not decided yet.

- Models
    + ApiClient
        - Source: `packages/web/src/api/client.ts`
        - Description: Shared axios instance and request helper for the server HTTP API under `/api/v1`
        - Access:
            + ManageApi and TaskApi should send requests via `post`
            + ApiClient communicates with HttpController over HTTP
    + ManageApi
        - Source: `packages/web/src/api/manage.ts`
        - Description: Client side access to SourceProviderInstance and TargetProviderInstance on the server
        - Access:
            + SourceManageView and TargetManageView should add, remove and configure instances via `addSource`, `addTarget`, `removeSource`, `removeTarget`, `setSourceConfig` and `setTargetConfig`
            + ManageApi sends each call to the matching `/api/v1/manage` route via ApiClient
    + TaskApi
        - Source: `packages/web/src/api/task.ts`
        - Description: Client side access to Tasks on the server
        - Access:
            + TaskListView should list, get, add and update Tasks via `listTasks`, `getTask`, `addTask` and `setTask`
            + TaskApi sends each call to the matching `/api/v1/task` route via ApiClient
    + Types
        - Source: `packages/web/src/api/types.ts`
        - Description: Request and response bodies shared by ManageApi and TaskApi

- Views
    + TaskListView
        - Source: TBD
        - Description: Show Tasks and let the user add Tasks and update them
        - Access:
            + TaskListView should read and write Tasks via TaskApi
    + SourceManageView
        - Source: TBD
        - Description: Let the user add, remove and configure SourceProviderInstances
        - Access:
            + SourceManageView should manage SourceProviderInstances via ManageApi
    + TargetManageView
        - Source: TBD
        - Description: Let the user add, remove and configure TargetProviderInstances
        - Access:
            + TargetManageView should manage TargetProviderInstances via ManageApi

## Canvas

Fetches assignments and quizzes from Canvas as Tasks. Each SourceProviderInstance of this plugin is one Canvas account on one Canvas instance.

- Models
    + CanvasConfig
        - Source: `plugins/plugin-canvas/server/config.ts`
        - Description: Canvas instance URL and access token of one SourceProviderInstance, stored in `SourceProviderInstance.config`
        - Access:
            + CanvasSource and CanvasClient should read CanvasConfig of the instance via CoreController
    + CanvasCourse and CanvasAssignment
        - Source: `plugins/plugin-canvas/server/client.ts`
        - Description: Courses and assignments as returned by the Canvas REST API
        - Access:
            + CanvasClient should create them from Canvas API responses
            + CanvasSource should convert them to Task, Course and Term via `toTask`

- Views
    + CanvasConfigView
        - Source: `plugins/plugin-canvas/web/index.tsx` (TBD)
        - Description: Form for entering CanvasConfig, served by AssetRouter
        - Access:
            + CanvasConfigView should save CanvasConfig via ManageApi (`addSource`, `setSourceConfig`)

- Controller
    + CanvasPlugin
        - Source: `plugins/plugin-canvas/server/index.ts`
        - Description: Entry point of the plugin
        - Access:
            + PluginManager should call `onLoad` with the running application after loading the plugin
            + CanvasPlugin should register CanvasSource to the core (TBD)
    + CanvasSource
        - Source: `plugins/plugin-canvas/server/source.ts`
        - Description: Fetch Tasks from the Canvas instance of one SourceProviderInstance
        - Access:
            + CoreAPIController should fetch Tasks via `fetch` during `sync`, and receive the fetched Tasks and failed courses
            + CanvasSource should list courses and assignments via CanvasClient
            + CanvasSource should create Course and Term of fetched Tasks via CoreController
    + CanvasClient
        - Source: `plugins/plugin-canvas/server/client.ts`
        - Description: Talk to the Canvas REST API on behalf of one SourceProviderInstance
        - Access:
            + CanvasSource should check the token via `validate`, and list courses and assignments via `listCourses` and `listAssignments`
            + CanvasClient communicates with the Canvas instance over HTTP

## Calendar

Publishes Tasks to a CalDAV calendar. Each TargetProviderInstance of this plugin is one calendar of one CalDAV account.

- Models
    + CalendarConfig
        - Source: `plugins/plugin-calendar/server/config.ts`
        - Description: CalDAV server, credentials and destination calendar of one TargetProviderInstance, stored in `TargetProviderInstance.config`
        - Access:
            + CalendarTarget and CalDAVClient should read CalendarConfig of the instance via CoreController
    + CalendarEntry
        - Source: `plugins/plugin-calendar/server/caldav.ts`
        - Description: A calendar entry managed by this plugin, whose UID is the id of the Task it represents
        - Access:
            + CalendarTarget should build CalendarEntry from Task via `toEntry`
            + CalDAVClient should read and write CalendarEntry on the CalDAV server

- Views
    + CalendarConfigView
        - Source: `plugins/plugin-calendar/web/index.tsx` (TBD)
        - Description: Form for entering CalendarConfig and choosing the destination calendar, served by AssetRouter
        - Access:
            + CalendarConfigView should save CalendarConfig via ManageApi (`addTarget`, `setTargetConfig`)

- Controller
    + CalendarPlugin
        - Source: `plugins/plugin-calendar/server/index.ts`
        - Description: Entry point of the plugin
        - Access:
            + PluginManager should call `onLoad` with the running application after loading the plugin
            + CalendarPlugin should register CalendarTarget to the core (TBD)
    + CalendarTarget
        - Source: `plugins/plugin-calendar/server/target.ts`
        - Description: Publish Tasks to the calendar of one TargetProviderInstance
        - Access:
            + CoreAPIController should publish Tasks via `publish` during `sync`, and receive the created, updated and failed counts
            + CalendarTarget should find and write entries via CalDAVClient
    + CalDAVClient
        - Source: `plugins/plugin-calendar/server/caldav.ts`
        - Description: Talk to the CalDAV server on behalf of one TargetProviderInstance
        - Access:
            + CalendarTarget should check credentials via `validate`, list calendars via `listCalendars`, and find and write entries via `findEntry` and `putEntry`
            + CalDAVClient communicates with the CalDAV server over HTTP

## Microsoft To-Do

Publishes Tasks to a Microsoft To Do list. Each TargetProviderInstance of this plugin is one task list of one Microsoft account.

- Models
    + ToDoConfig
        - Source: `plugins/plugin-mstd/server/config.ts`
        - Description: MSAL token cache, account and destination task list of one TargetProviderInstance, stored in `TargetProviderInstance.config`
        - Access:
            + ToDoTarget and ToDoClient should read ToDoConfig of the instance via CoreController
            + ToDoClient should write back the refreshed token cache via CoreController
    + ToDoTask
        - Source: `plugins/plugin-mstd/server/client.ts`
        - Description: A Microsoft To Do task managed by this plugin, identified by the `[at-mstd:<source>/<id>]` tag in its body
        - Access:
            + ToDoTarget should build ToDoTask from Task via `toToDoTask`
            + ToDoClient should read and write ToDoTask through Microsoft Graph

- Views
    + ToDoConfigView
        - Source: `plugins/plugin-mstd/web/index.tsx` (TBD)
        - Description: Sign-in flow and task list picker for ToDoConfig, served by AssetRouter
        - Access:
            + ToDoConfigView should save ToDoConfig via ManageApi (`addTarget`, `setTargetConfig`)

- Controller
    + ToDoPlugin
        - Source: `plugins/plugin-mstd/server/index.ts`
        - Description: Entry point of the plugin
        - Access:
            + PluginManager should call `onLoad` with the running application after loading the plugin
            + ToDoPlugin should register ToDoTarget to the core (TBD)
    + ToDoTarget
        - Source: `plugins/plugin-mstd/server/target.ts`
        - Description: Publish Tasks to the task list of one TargetProviderInstance
        - Access:
            + CoreAPIController should publish Tasks via `publish` during `sync`, and receive the created, updated and failed counts
            + ToDoTarget should list and write tasks via ToDoClient
    + ToDoClient
        - Source: `plugins/plugin-mstd/server/client.ts`
        - Description: Talk to Microsoft Graph on behalf of one TargetProviderInstance
        - Access:
            + ToDoTarget should check the token cache via `validate`, list task lists via `listTaskLists`, and find and write tasks via `listManagedTasks` and `putTask`
            + ToDoClient communicates with Microsoft Graph over HTTP
