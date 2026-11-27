<p align="center">
  <img alt="AutoTrack logo" width="128" height="128" src="docs/assets/logo.png">
</p>

# AutoTrack

**Every deadline in one place, inside the task app you already use.**

AutoTrack is a self-hosted tool for a single student. It collects upcoming work from learning platforms, merges it into one list, filters it with rules you define, and keeps that list in sync with CalDAV task lists and Microsoft To Do.

> **Status:** design stage. The project skeleton is set up; no features are implemented yet.

## Why

A student's work is spread across several platforms. A single term at UBC ECE can involve Canvas for assignments, PrairieLearn for homework, PrairieTest for exams, and Gradescope or GitHub for submissions. Each platform keeps its own list of what is due and sends its own notifications. None of them knows about the others.

The result is that deadlines are not unknown, just scattered. Students either check every site every day or copy due dates by hand into a calendar or to-do app, and then miss the extension, the reposted quiz, or the item that was added mid-week. The hand-made list drifts out of date within days. The cost is late penalties, work done at the last minute, and a constant background worry of having missed something.

The platforms are built around courses and instructors, not around a student's week. Their built-in to-do views stop at their own border, the calendar feeds they export are read-only events rather than tasks that can be checked off, and the task apps students actually live in have no way to see into them. The problem is discussed in more depth in the [design document](docs/design.md#problem).

## What it does

First release:

- Connects one or more Canvas accounts and fetches the student's Planner items on a schedule or on demand.
- Merges every source into one list, deduplicated by account and item identity.
- Excludes items with rules on source, course, type, and title (plain text or regular expression), with a preview of what each rule matches.
- Publishes the remaining items as tasks to every enabled CalDAV task list and Microsoft To Do list.
- Syncs one way. Completing a task in a target never touches the source or other targets.
- Never deletes a target task. Items that disappear from a source or become excluded keep the tasks already created.
- Offers a small web interface for connections, rules, schedule, run status, and item previews.

Planned later: PrairieLearn and PrairieTest sources.

## Documentation

- [Design](docs/design.md): the problem, the user experience, every screen and state, and the sync rules.
- [Architecture](docs/architecture.md): modules, data model, run lifecycle, storage, and deployment.
- [Integrations](docs/integrations.md): Canvas, CalDAV, and Microsoft To Do specifics.

## Development

Requires Node.js 22.15 or newer, pnpm 10, and a PostgreSQL database.

```sh
pnpm install
pnpm build                                        # bundle the server, the web app and every plugin
pnpm :server: prisma migrate deploy               # create or upgrade the tables (needs DATABASE_URL)
pnpm :server:test
pnpm exec eslint .
```

A database whose tables were created before migrations existed (with `prisma db push`) has to be marked as up to date once: `pnpm :server: prisma migrate resolve --applied 20261127000000_init`.

## Configuration

The server reads `config.json` from the working directory, or the file given with `-c`. These environment variables override the matching field, and with `DATABASE_URL` set no config file is needed at all:

| Variable | Config field |
| --- | --- |
| `DATABASE_URL` | `database` |
| `AUTO_TRACK_LISTEN_ADDRESS` | `listenAddress` |
| `AUTO_TRACK_PORT` | `port` |
| `AUTO_TRACK_LOG_LEVEL` | `logLevel` |
| `AUTO_TRACK_PLUGIN_DIR` | `pluginBaseDir` |
| `AUTO_TRACK_FRONTEND_DIR` | `frontEndBaseDir` |

`GET /api/v1/health` answers 200 while the server can reach its database, and 503 otherwise.

## Deployment

The app runs as one container next to a PostgreSQL database. [compose.yaml](compose.yaml) starts both:

```sh
docker compose up -d      # builds the image from this checkout on first run
```

Then open <http://localhost:8080>. The container applies pending database migrations every time it starts, so upgrading is rebuilding (or pulling) the image and running the same command again. The app has no user accounts and is therefore only published on localhost; put it behind something that authenticates before exposing it further.

The image is configured with the variables under [Configuration](#configuration). Set `AUTO_TRACK_MIGRATE=false` to manage the database schema yourself.

## Releasing

Every pull request and every push to the default branch runs lint, typecheck, tests and a build ([ci.yml](.github/workflows/ci.yml)), and builds the container image and starts it with `compose.yaml` ([docker.yml](.github/workflows/docker.yml)).

To release version `X.Y.Z`:

1. Set `"version"` in the root `package.json` to `X.Y.Z` and merge that to the default branch.
2. Tag that commit `vX.Y.Z` and push the tag. A tag with a suffix, like `vX.Y.Z-rc.1`, makes a pre-release.

The tag creates a GitHub Release with generated notes. Images are only pushed to GHCR once the repository variable `PUBLISH_IMAGE` is `true`:

| Trigger | Image tags |
| --- | --- |
| Push to the default branch | `edge`, `sha-<commit>` |
| Tag `vX.Y.Z` | `X.Y.Z`, `X.Y`, `latest` |
| Tag `vX.Y.Z-rc.1` | `X.Y.Z-rc.1` |

## Roadmap

1. Shared contracts, configuration, persistence, and source identity checks.
2. Canvas ingestion, normalization, exclusion rules, and item preview.
3. CalDAV and Microsoft To Do targets with persistent sync mappings.
4. Scheduler, run status, and the web interface.
5. PrairieLearn and PrairieTest sources.

## Team

| Member | Role |
| --- | --- |
| [@lamadaemon](https://github.com/lamadaemon) | Lead Dev |
| [@Acha666](https://github.com/Acha666) | Lead PM & designer |
| [@nuclear-coconut](https://github.com/nuclear-coconut) | Reviewer |
| [@39f4jhiuonerj4ihof](https://github.com/39f4jhiuonerj4ihof) | Dev, designer |
| [@SamC333](https://github.com/SamC333) | Dev |

