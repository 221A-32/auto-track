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
        - Description: Represent a single academic task as its source reports it. A pull replaces it; nothing the user decides is kept on it
        - Access:
            + SourceProvider should create and replace Task instance via CoreController, by yielding it from `pullStreaming`
            + TargetProvider should receive Task instance, with its course, as the `PushedTask` of `push`
    + TaskTarget
        - Source: `packages/server/prisma/models/task.prisma`
        - Description: Represent what the core last wrote of a Task to one target: where the remote task was, its version, the fingerprint of the content written, and whether the last attempt succeeded, failed or found the copy held by the user. Which remote task is the copy of the Task is told by the tag in it, not by this record
        - Access:
            + CoreController should create and update TaskTarget instance from what `TargetProvider.push` returns or throws (`packages/server/src/core/publish.ts`)
            + TargetProvider should not read or write it; `push` is handed the remote id and version it returned last time
            + HttpController should read TaskTarget instance for the state of a Task in each target, and delete those of a target via `forgetTargetTasks`
    + SourceCourse
        - Source: `packages/server/prisma/models/course.prisma`
        - Description: Represent a course as one source reports it: its full name, the name of its term as the source gives it, and whether it is still running. Tasks belong to it. A pull replaces all of it
        - Access:
            + SourceProvider should create and replace SourceCourse instance via `addCourse` of CoreController, and may suggest a short name with it
            + Plugins should read and delete SourceCourse instance via `getSourceCourse` and `deleteSourceCourse`
    + Course
        - Source: `packages/server/prisma/models/course.prisma`
        - Description: Represent a course as the user sees it, made of one or more SourceCourses. It holds what the user decides: the short name targets build categories and titles from, a full name to go by instead of the one the source gives, and whether the course is archived. A pull never overwrites it, except to fill in a short name while there is none. Which SourceCourses make up a Course is kept by the core; the user can change it by moving one to another Course
        - Access:
            + CoreController should create a Course for a new SourceCourse, or put that one into the Course that has the suggested short name and is not archived (`packages/server/src/core/courses.ts`)
            + HttpController should list and change Course instance, and move a SourceCourse to another Course, via CoreController
            + TargetProvider should receive the Course of a Task with it, as `PushedTask.course`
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
        - Source: `packages/server/src/api/` (`index.ts`, `plugins.ts`, `providers.ts`, `tasks.ts`, `runs.ts`, `schemas.ts`)
        - Description: Expose the REST API under `/api/v1` for the frontend. The route schemas in `schemas.ts` validate requests, shape responses and, through `@fastify/swagger`, produce the OpenAPI document served at `/api/v1/openapi.json`
        - Access:
            + Frontend should list loaded plugins and read and replace their settings via `/plugins`
            + Frontend should list, add, change and remove SourceProviderInstance and TargetProviderInstance via `/sources` and `/targets`; their `config` is accepted but never returned
            + Frontend should list and get Task via `/tasks`; these are read-only
            + Frontend should list Course, change its short name and archive it via `/courses`, and merge or split courses via `/source-courses/{id}`
            + Frontend should start a run and list recent runs via `/runs`, `/sources/{id}/refresh` and `/targets/{id}/retry`
            + Frontend should read from `/tasks` whether a Task is excluded and by what, whether it is still on its source, and its state in each target
            + Frontend should make a target start over via `/targets/{id}/forget`
            + HttpController should get the application via `getAppInstance`, manage provider instances through its ProviderRegistry, read Tasks through its PrismaClient, and read and change Courses through CoreController
            + Plugins may add their own routes on the Fastify instance; those are not part of the OpenAPI document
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
            + Other components should log through `getLogger`
    + PluginManager
        - Source: `packages/server/src/plugins/plugin-manager.ts`
        - Description: Load plugin packages and keep the registry of loaded plugins, each described by `Plugin` (`packages/server/src/plugins/plugin.ts`)
        - Access:
            + Plugins should be loaded from their package path via `loadPlugin`
            + Other components should look up loaded plugins via `getPlugin` and `listPlugins`
    + Publishing
        - Source: `packages/server/src/core/publish.ts`, called by the builtin sync (`packages/server/src/core/builtin/sync.ts`)
        - Description: Get Tasks from the database into targets. A Task is first asked to be excluded from every target (`evTaskFilter`), then, per target, held back or changed by plugins (`evTaskPush`). The target is only called when the Task is new there, changed since it was last written, failed last time, or was held by the user there. The target writes the tag of the Task into the remote task it makes and only updates a remote task that still carries it; otherwise it makes a new one. What the target answers is recorded as TaskTarget and as the status of the target
        - Access:
            + Plugins should exclude a Task from every target by calling `exclude` with a reason on `evTaskFilter`; the reason is shown to the user
            + TargetProvider should write `metadataTag(task)` into the remote task and return its id and version from `push`, or `{ held: true }` for a copy the user marked as not to be updated; throw `PushError` to tell the user why a Task failed and `TargetAuthExpiredError` when its credentials ran out
            + TargetProvider should lay a Task out its own way, e.g. the short name of the course as a category or as a prefix of the title, and change `fingerprint` when it would lay Tasks out differently
            + SourceProvider may tell the time span a pull covers via `pullWindow`, so that a Task due outside it is not taken to be gone
    + CoreScheduler
        - Source: `packages/server/src/schedule/index.ts`
        - Description: Run periodic jobs registered by plugins and persist them as ScheduledTask
        - Access:
            + Plugins should register a periodic job via `schedule` with a label, period, optional start time, optional expiry and a callback
            + CoreScheduler should be started via `start` during application startup
            + CoreScheduler should create, read and update ScheduledTask instance


## Frontend

The frontend is a separate package (Solid, built with Vite) served to the browser. It communicates with the server only through HttpController.

- Models
    + ApiClient
        - Source: `packages/web/src/api/client.ts`
        - Description: Shared axios instance and request helper for the server HTTP API under `/api/v1`; turns every failure into an `ApiError` with a message for the user
        - Access:
            + PluginsApi, ProviderApi, TaskApi and RunApi should send requests via `request`
            + ApiClient communicates with HttpController over HTTP
    + Types
        - Source: `packages/web/src/api/types.ts`
        - Description: Request and response bodies, mirroring the route schemas of HttpController
    + PluginsApi
        - Source: `packages/web/src/api/plugins.ts`
        - Description: Client side access to the loaded plugins and their settings
        - Access:
            + SourcesView, TargetsView and ConfigView should list plugins via `listPlugins`
            + Plugin views should read and replace plugin settings via `getPluginConfig` and `setPluginConfig`
    + ProviderApi
        - Source: `packages/web/src/api/providers.ts`
        - Description: Client side access to SourceProviderInstance (`sourcesApi`) and TargetProviderInstance (`targetsApi`) on the server
        - Access:
            + SourcesView and TargetsView should list, add, change, remove and run instances via `list`, `add`, `update`, `remove` and `run`
    + TaskApi
        - Source: `packages/web/src/api/tasks.ts`
        - Description: Client side read access to Tasks, and access to Courses, on the server
        - Access:
            + ItemsView and OverviewView should list Tasks via `listTasks`; ItemsView and CoursesView should list Courses via `listCourses`
            + CoursesView should change a Course via `updateCourse` and merge or split courses via `moveSourceCourse`
    + RunApi
        - Source: `packages/web/src/api/runs.ts`
        - Description: Client side access to refresh runs
        - Access:
            + OverviewView should start a run via `startRun` and list recent runs via `listRuns`

- Views
    + OverviewView
        - Source: `packages/web/src/pages/overview.tsx`
        - Description: Summarize sources, targets and items, start a refresh and show recent runs
        - Access:
            + OverviewView should read instances via ProviderApi, Tasks via TaskApi and runs via RunApi
    + SourcesView and TargetsView
        - Source: `packages/web/src/pages/sources.tsx`, `packages/web/src/pages/targets.tsx`, both built by `packages/web/src/pages/providers.tsx`
        - Description: Let the user add, edit, enable, disable, refresh or retry, and remove SourceProviderInstances and TargetProviderInstances
        - Access:
            + SourcesView and TargetsView should manage instances via ProviderApi
            + SourcesView and TargetsView should show the form of a plugin through PluginView when the plugin serves one
    + ItemsView
        - Source: `packages/web/src/pages/items.tsx`
        - Description: Show Tasks with filters by source, course, status and title; whether each is eligible or excluded; its state in every enabled target; and, expanded, why it is excluded or failed and whether it is still on its source
        - Access:
            + ItemsView should read Tasks and Courses via TaskApi
    + CoursesView
        - Source: `packages/web/src/pages/courses.tsx`
        - Description: Let the user give each Course its short name, archive it, and say which courses of different sources are the same one
        - Access:
            + CoursesView should read and change Courses via TaskApi
    + ConfigView
        - Source: `packages/web/src/pages/config.tsx`
        - Description: List loaded plugins and show the settings view of each plugin that serves one
        - Access:
            + ConfigView should list plugins via PluginsApi
    + PluginView
        - Source: `packages/web/src/plugins/plugin-view.tsx`, `packages/web/src/plugins/host.ts`, `packages/web/src/plugins/runtime.ts`, `packages/web/src/plugins/shared-modules.ts`, `packages/web/shared-runtime.ts`
        - Description: Load the web entry point of a plugin from AssetRouter and render the Solid component it exports with a `PluginHost`. The view runs on the Solid runtime of the application, which is shared through the modules served under `/shared/`
        - Build: a plugin builds its view with `pluginViewConfig` of `@auto-track/web/plugin-build` (`packages/web/plugin-build.ts`) as its Vite config, which leaves the shared modules out and puts everything else, styles included, into one `index.js`; `@auto-track/web/plugin` gives it the types of `PluginHost`
        - Access:
            + Plugin views should import `solid-js` and `solid-js/web` from the shared modules instead of bundling them
            + Plugin views should call the server via the `request` of their `PluginHost`

## Canvas

Fetches the planner items of a Canvas account as Tasks. Each SourceProviderInstance of this plugin is one Canvas account on one Canvas instance. The Canvas side is specified in [integrations.md](integrations.md#canvas-source).

- Models
    + CanvasConfig
        - Source: `plugins/plugin-canvas/server/config.ts`
        - Description: Canvas instance URL, either cookies or an access token, and the verified account of one SourceProviderInstance, stored in `SourceProviderInstance.config`
        - Access:
            + CanvasSource should read CanvasConfig from the instance it is built for
            + CanvasSource should write renewed cookies and the account back via `ProviderSlot.saveConfig`
    + CookieJar
        - Source: `plugins/plugin-canvas/server/cookies.ts`
        - Description: The cookies sent to one Canvas instance, read from what the user pasted and kept up to date with what Canvas sets
        - Access:
            + CanvasClient should send the jar and apply `Set-Cookie` headers to it
    + PlannerItem
        - Source: `plugins/plugin-canvas/server/client.ts`
        - Description: A planner item as returned by the Canvas REST API
        - Access:
            + CanvasClient should create them from Canvas API responses
            + CanvasSource should convert them to Task and its course via `toTask` (`plugins/plugin-canvas/server/mapping.ts`)

- Views
    + None yet. Sources are added through the generic settings form of SourcesView, e.g. `{"instanceUrl": "https://canvas.example.edu", "cookies": "…"}` or `{"instanceUrl": "…", "token": "…"}`

- Controller
    + CanvasPlugin
        - Source: `plugins/plugin-canvas/server/index.ts`
        - Description: Entry point of the plugin
        - Access:
            + PluginManager should call `onLoad` with the running application after loading the plugin
            + CanvasPlugin should register the factory of CanvasSource via `registerSourceFactory`
    + CanvasSource
        - Source: `plugins/plugin-canvas/server/source.ts`
        - Description: Fetch Tasks from the Canvas instance of one SourceProviderInstance, and check new credentials before they are saved
        - Access:
            + The builtin sync should fetch Tasks via `pullStreaming`; a `SourceAuthExpiredError` marks the source expired
            + CoreAPIController should check an added or changed instance via `validate` of the factory
            + CanvasSource should read the account and the planner via CanvasClient
            + CanvasSource should report the course of fetched Tasks via `addCourse`, with the term, the suggested short name and whether it is over from the course list of Canvas
    + CanvasClient
        - Source: `plugins/plugin-canvas/server/client.ts`
        - Description: Read from the Canvas REST API on behalf of one SourceProviderInstance
        - Access:
            + CanvasSource should identify the account via `getSelf`, list planner items via `listPlannerItems` and courses via `listCourses`
            + CanvasClient communicates with the Canvas instance over HTTP, with GET requests only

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

Publishes Tasks to a Microsoft To Do list. Each TargetProviderInstance of this plugin is one task list of one Microsoft account. The Microsoft side is specified in [integrations.md](integrations.md#microsoft-to-do-target).

- Models
    + ToDoConfig
        - Source: `plugins/plugin-mstd/server/config.ts`
        - Description: App registration, MSAL token cache, account, destination task list, time zone and start of the day of one TargetProviderInstance, stored in `TargetProviderInstance.config`
        - Access:
            + ToDoRoutes should write ToDoConfig from a finished sign-in via `ProviderSlot.add` and `ProviderSlot.update`; it is never entered or read by the user
            + ToDoTarget should read ToDoConfig from the instance it is built for, and write the renewed token cache back via `ProviderSlot.saveConfig`
    + ToDoTask
        - Source: `plugins/plugin-mstd/server/mapping.ts`
        - Description: A Task as it is written to Microsoft To Do: title, body, the day it is due on, and the link that carries the tag of the Task
        - Access:
            + ToDoTarget should build ToDoTask from Task via `toToDoTask`, which tells the due day via `dueDay`
            + ToDoClient should write ToDoTask through Microsoft Graph
    + SignIn
        - Source: `plugins/plugin-mstd/server/auth.ts`
        - Description: A sign-in through the device code flow and, once finished, the tokens it ended with. Kept in memory by `SignIns` for half an hour at most
        - Access:
            + ToDoRoutes should start, watch and drop sign-ins via `SignIns`, and save a target from a finished one

- Views
    + ToDoConfigView
        - Source: `plugins/plugin-mstd/web/index.tsx`, built to `dist/web/index.js` with `pluginViewConfig`
        - Description: Sign-in flow, task list picker and due day settings of a target, shown by PluginView. Adds a target, edits one or signs it in again, or points it to another list, as the `mode` of its `PluginHost` asks
        - Access:
            + ToDoConfigView should sign in and save targets via ToDoRoutes, so that tokens stay on the server

- Controller
    + ToDoPlugin
        - Source: `plugins/plugin-mstd/server/index.ts`
        - Description: Entry point of the plugin
        - Access:
            + PluginManager should call `onLoad` with the running application after loading the plugin
            + ToDoPlugin should register the factory of ToDoTarget via `registerTargetFactory`, its view via `AssetRouter.registerPlugin`, and ToDoRoutes on `evFastifyPostInit`
    + ToDoRoutes
        - Source: `plugins/plugin-mstd/server/routes.ts`
        - Description: The routes under `/api/v1/plugin/mstd` the view signs in and saves targets through
        - Access:
            + ToDoConfigView should start a sign-in via `POST /sign-ins` and ask where it stands via `GET /sign-ins/{id}`
            + ToDoConfigView should add a target via `POST /targets`, and sign it in again, point it to another list or change its settings via `PATCH /targets/{id}`
            + ToDoRoutes should make a target start over via `forgetTargetTasks` when it is pointed to another list
    + ToDoTarget
        - Source: `plugins/plugin-mstd/server/target.ts`
        - Description: Publish Tasks to the task list of one TargetProviderInstance, and check an instance before it is saved
        - Access:
            + Publishing should write a Task via `push`; a `TargetAuthExpiredError` marks the target as needing a sign-in
            + CoreAPIController should check an added or changed instance via `validate` of the factory
            + ToDoTarget should read and write tasks via ToDoClient, with tokens from TokenSource
    + TokenSource
        - Source: `plugins/plugin-mstd/server/auth.ts`
        - Description: The access tokens of one signed-in account, renewed from its MSAL token cache as needed
        - Access:
            + ToDoClient should get a token via `token` before every request
            + TokenSource communicates with the Microsoft identity platform through MSAL Node
    + ToDoClient
        - Source: `plugins/plugin-mstd/server/graph.ts`
        - Description: Talk to Microsoft Graph on behalf of one Microsoft account
        - Access:
            + ToDoRoutes should list task lists via `listTaskLists`
            + ToDoTarget should read a task via `getTask` and write it via `createTask`, `updateTask` and `updateLink`
            + ToDoClient communicates with Microsoft Graph over HTTP
