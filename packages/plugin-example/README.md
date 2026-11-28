# plugin-example

A plugin that uses every core feature, for testing the server by hand. It adds debug
routes under `/api/v1/plugin/example`, so everything can be driven with `curl` before
the real HTTP API exists.

| Feature | How the plugin uses it |
| --- | --- |
| Plugin loading, `this` in `onLoad` | `server/index.ts` |
| Events and priorities | Counts every event (priority 1000), edits titles (priority 10) |
| `evFastifyPostInit` | Registers the debug routes |
| `evEventServerReady` | Reads its config and schedules the heartbeat |
| Plugin config, `evPluginConfigUpdate` | `GET/PUT /config`; a new `heartbeatMs` reschedules the heartbeat |
| Scheduler | `Heartbeat` job |
| Source / target factories | `ExampleSource` makes up Tasks; `ExampleTarget` keeps pushed Tasks in memory |
| Provider instances at runtime | `/sources` and `/targets`: add, update, reload, remove |
| Factory `validate` | A source with an unknown `courseId`, or any bad config, is rejected before it is persisted |
| Config write-back | The source writes `lastPulledAt` into its instance config after every pull, without being rebuilt |
| Importing the server | `Events` and `ProviderInstanceError` come from `@auto-track/server`, served by the running server |
| Courses as a source reports them, Tasks | `/courses`, `/tasks`; a course with a `shortName` joins the course of the user that has that short name |
| `evTaskCreate` | Cancels titles containing `[cancel]`; appends `titleSuffix` |
| `evTaskDelete` | Cancels deleting titles containing `[keep]` |
| `evTaskFilter` | A rule for every target: Tasks whose title contains one of `excludeTitles` of the plugin config are excluded |
| `evTaskPush` | A rule for one target: keeps the types in a target's `excludeTypes` away from it |
| Publishing contract | `ExampleTarget` returns an id and a version per Task, lays the course out as a category or, with `prefixCourse`, as a prefix of the title, writes the anchor of the Task into the task it makes and only updates one that still carries it. `DELETE /targets/:id/received/:remoteId` deletes a task as its user would, `PATCH` with `{"held": true}` holds it and with `{"anchor": false}` removes its anchor |
| `PushError`, `TargetAuthExpiredError` | `failOnTitle` fails one Task with a reason for the user; `signedOut` makes the target need a sign-in |
| AssetRouter | Serves `web/` at `/plugin/assets/%40auto-track%2Fplugin-example/` |

## Setup

```bash
pnpm --filter @auto-track/plugin-example build
```

The server loads every directory in `pluginBaseDir`, so point it at a directory that
holds only plugins, e.g. one with a symlink to this package:

```bash
mkdir -p plugins && ln -s ../packages/plugin-example plugins/example
```

The builtin Sync plugin needs a period before it schedules anything. Set it once, then restart:

```bash
curl -X PUT localhost/api/v1/plugin/example/builtin-sync/config -H 'content-type: application/json' -d '{"period": 10000}'
```

## Walkthrough

```bash
E=localhost/api/v1/plugin/example
J='content-type: application/json'

# Assets
curl localhost/plugin/assets/%40auto-track%2Fplugin-example/index.html

# Plugin config: suffix every title, beat every 5s
curl -X PUT $E/config -H "$J" -d '{"heartbeatMs": 5000, "titleSuffix": " (example)"}'

# A source with 4 Tasks, a target that drops lectures, a target that fails on one Task
curl -X POST $E/sources -H "$J" -d '{"label": "src", "config": {"count": 4}}'
curl -X POST $E/targets -H "$J" -d '{"label": "no-lectures", "config": {"excludeTypes": ["LECTURE"]}}'
curl -X POST $E/targets -H "$J" -d '{"label": "flaky", "config": {"failOnTitle": "task 0"}}'

# Rejected: the factory cannot parse the config
curl -X POST $E/sources -H "$J" -d '{"config": {"count": "many"}}'
curl -X POST $E/sources -H "$J" -d '{"config": {"courseId": "no-such-course"}}'

# After the next sync: Tasks, per-target received lists, event counts, heartbeats
curl $E/state

# Change, reload and remove instances
curl -X PATCH $E/sources/<id> -H "$J" -d '{"config": {"count": 1, "prefix": "New"}}'
curl -X POST $E/sources/<id>/reload
curl -X DELETE $E/targets/<id>

# Tasks; the first add is canceled, the delete of the second is canceled
curl -X POST $E/tasks -H "$J" -d '{"title": "x [cancel]", "due": 0, "source": "<source id>", "course": "<course id>", "identifier": "x"}'
curl -X POST $E/tasks -H "$J" -d '{"title": "y [keep]", "due": "2026-12-01", "source": "<source id>", "course": "<course id>", "identifier": "y"}'
curl -X DELETE $E/tasks/<task id>
curl "$E/tasks/resolve?source=<source id>&identifier=example-0"
```

The demo Course id is in `GET $E/config` as `demoCourseId` once the source has pulled.

Ctrl-C shuts the server down gracefully; the log shows the plugin's shutdown handler,
then each example provider closing.
