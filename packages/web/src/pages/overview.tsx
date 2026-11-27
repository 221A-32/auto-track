import { A } from '@solidjs/router'
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from 'solid-js'
import { errorMessage } from '../api/client'
import { sourcesApi, targetsApi } from '../api/providers'
import { createList } from '../api/resource'
import { getSchedule, listRuns, setSchedule, startRun } from '../api/runs'
import { listTasks } from '../api/tasks'
import type { ProviderInstance, Run, Schedule } from '../api/types'
import { Button } from '../components/button'
import { classes } from '../components/classes'
import { controlClass, Notice } from '../components/form'
import { formatDateTime, formatTime, plural } from '../components/format'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'
import { StatusBadge, type StatusTone } from '../components/status-badge'

/** How often the runs are reloaded, in milliseconds: quickly during a run, slowly otherwise */
const POLL_RUNNING = 1500
const POLL_IDLE = 15000

const MINUTE = 60_000

/** Intervals offered for scheduled runs, in milliseconds */
const INTERVALS = [ 15, 30, 60, 180, 360, 720, 1440 ].map(it => it * MINUTE)

/** "15 minutes", "1 hour", "3 hours"; an interval set elsewhere may be none of the offered ones */
function intervalLabel(ms: number): string {
    const minutes = Math.round(ms / MINUTE)
    return minutes % 60 === 0 ? plural(minutes / 60, "hour") : plural(minutes, "minute")
}

/** The worst state among instances, as a card shows it */
function worst(instances: ProviderInstance[]): { tone: StatusTone; text: string } {
    const errors = instances.filter(it => it.enabled && (!it.active || it.status === "EXPIRED")).length
    if (errors > 0) {
        return { tone: "error", text: plural(errors, "error") }
    }
    const stale = instances.filter(it => it.enabled && it.status === "STALE").length
    if (stale > 0) {
        return { tone: "warn", text: `${stale} stale` }
    }
    if (instances.length > 0 && instances.every(it => !it.enabled)) {
        return { tone: "neutral", text: "Disabled" }
    }

    return { tone: "ok", text: "OK" }
}

function describeTrigger(run: Run): string {
    if (run.sourceId !== null) {
        return `${run.trigger}, one source`
    }
    if (run.targetId !== null) {
        return `${run.trigger}, one target`
    }

    return run.trigger
}

/** One line on a run for the line above the table, e.g. "27 fetched · 2 of 3 targets OK" */
function describeResult(run: Run): string {
    if (run.status === "running") {
        return "Running…"
    }
    if (run.status === "failed" || !run.result) {
        return "Failed. See the server log."
    }

    const { saved, sourcesFailed, targetResults } = run.result
    const ok = targetResults.filter(it => it.failed === 0).length
    return `${saved} fetched`
        + (sourcesFailed > 0 ? ` · ${plural(sourcesFailed, "source")} failed` : "")
        + (targetResults.length > 0 ? ` · ${ok} of ${plural(targetResults.length, "target")} OK` : "")
}

/** What a run fetched, e.g. "27 fetched" or "12 fetched · School failed" */
function describeFetch(run: Run): string {
    if (!run.result) {
        return run.status === "running" ? "Running…" : "Failed. See the server log."
    }
    if (run.result.sources === 0) {
        return "—"
    }

    const broken = run.result.sourceResults.filter(it => !it.ok).map(it => `${it.label} failed`)
    const unsaved = run.result.pullFailed > 0 ? [ `${plural(run.result.pullFailed, "item")} not saved` ] : []
    return [ `${run.result.saved} fetched`, ...broken, ...unsaved ].join(" · ")
}

/**
 * Overview page: connection summary, the refresh button and recent runs.
 */
export function OverviewPage() {
    const sources = createList(sourcesApi.list)
    const targets = createList(targetsApi.list)
    const tasks = createList(listTasks)
    const runs = createList(listRuns)
    const [ startError, setStartError ] = createSignal<string | null>(null)

    const [ schedule, { mutate: showSchedule, refetch: reloadSchedule } ] = createResource(getSchedule)
    const [ scheduleError, setScheduleError ] = createSignal<string | null>(null)
    const [ savingSchedule, setSavingSchedule ] = createSignal(false)

    const running = createMemo(() => runs.items()[0]?.status === "running")
    const lastRun = createMemo(() => runs.items().find(it => it.status !== "running"))

    // Poll for the result of a run. When one ends, the item count may have changed too.
    createEffect(() => {
        const timer = setInterval(runs.refetch, running() ? POLL_RUNNING : POLL_IDLE)
        onCleanup(() => clearInterval(timer))
    })
    createEffect((wasRunning: boolean) => {
        if (wasRunning && !running()) {
            tasks.refetch()
            // A scheduled run has moved the time of the next one
            void reloadSchedule()
        }
        return running()
    }, false)

    /** Saves a changed schedule; on failure the controls go back to what the server has */
    const changeSchedule = async (change: Partial<Pick<Schedule, "enabled" | "periodMs">>) => {
        const now = schedule.latest
        if (!now) {
            return
        }

        setScheduleError(null)
        setSavingSchedule(true)
        try {
            showSchedule(await setSchedule({ enabled: now.enabled, periodMs: now.periodMs, ...change }))
        } catch (e) {
            setScheduleError(errorMessage(e))
            void reloadSchedule()
        } finally {
            setSavingSchedule(false)
        }
    }

    const refresh = async () => {
        setStartError(null)
        try {
            await startRun()
        } catch (e) {
            // Includes "A refresh is already running." when another run got there first
            setStartError(errorMessage(e))
        }
        runs.refetch()
    }

    const loadError = () => sources.error() ?? targets.error() ?? tasks.error() ?? runs.error()

    return (
        <Page
            title="Overview"
            actions={(
                <Button variant="primary" disabled={running()} onClick={() => void refresh()}>
                    {running() ? "Running…" : "Refresh now"}
                </Button>
            )}
        >
            <Show when={loadError()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>
            <Show when={startError()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>

            <Show
                when={sources.items().length > 0}
                fallback={(
                    <Show when={sources.loaded()}>
                        <EmptyState>
                            <A href="/sources">Connect a source</A> to get started.
                        </EmptyState>
                    </Show>
                )}
            >
                <div class={layout["grid"]}>
                    <A href="/sources" class={layout["card"]}>
                        <span class={layout["muted"]}>Sources</span>
                        <span class={layout["big"]}>{sources.items().length} connected</span>
                        <span><StatusBadge tone={worst(sources.items()).tone}>{worst(sources.items()).text}</StatusBadge></span>
                    </A>
                    <A href="/targets" class={layout["card"]}>
                        <span class={layout["muted"]}>Targets</span>
                        <span class={layout["big"]}>{targets.items().filter(it => it.enabled).length} enabled</span>
                        <span><StatusBadge tone={worst(targets.items()).tone}>{worst(targets.items()).text}</StatusBadge></span>
                    </A>
                    <A href="/items" class={layout["card"]}>
                        <span class={layout["muted"]}>Items</span>
                        <span class={layout["big"]}>{plural(tasks.items().length, "item")}</span>
                    </A>
                </div>
            </Show>

            <Show when={scheduleError()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>
            <Show when={schedule.error as unknown}>
                <Notice tone="error">The refresh schedule could not be loaded.</Notice>
            </Show>

            <Show when={schedule.latest}>
                {current => (
                    <div class={layout["row"]}>
                        <label class={layout["switch"]}>
                            <input
                                type="checkbox"
                                role="switch"
                                checked={current().enabled}
                                disabled={savingSchedule()}
                                onChange={e => void changeSchedule({ enabled: e.currentTarget.checked })}
                            />
                            Auto refresh
                        </label>
                        <label class={layout["row"]}>
                            every
                            <select
                                class={classes(controlClass, layout["inlineControl"])}
                                value={current().periodMs}
                                disabled={savingSchedule()}
                                onChange={e => void changeSchedule({ periodMs: Number(e.currentTarget.value) })}
                            >
                                <For each={[ ...new Set([ ...INTERVALS, current().periodMs ]) ].sort((a, b) => a - b)}>
                                    {ms => <option value={ms}>{intervalLabel(ms)}</option>}
                                </For>
                            </select>
                        </label>
                    </div>
                )}
            </Show>

            <p>
                <Show when={lastRun()} fallback="No run since the server started.">
                    {run => <>Last run {formatDateTime(run().startedAt)} · {describeResult(run())}</>}
                </Show>
                <br />
                <Show when={schedule.latest?.nextRunAt} fallback={<Show when={schedule.latest}>Auto refresh is off.</Show>}>
                    {at => <>Next run {formatDateTime(at())}</>}
                </Show>
            </p>

            <section class={layout["section"]}>
                <h2 class={layout["sectionTitle"]}>Recent runs</h2>
                <Show
                    when={runs.items().length > 0}
                    fallback={(
                        <Show when={runs.loaded()}>
                            <EmptyState>No runs since the server started.</EmptyState>
                        </Show>
                    )}
                >
                    <div class={layout["tableWrap"]}>
                        <table class={layout["table"]}>
                            <thead>
                                <tr>
                                    <th scope="col">Started</th>
                                    <th scope="col">Trigger</th>
                                    <th scope="col">Fetched</th>
                                    <th scope="col">Published</th>
                                </tr>
                            </thead>
                            <tbody>
                                <For each={runs.items()}>
                                    {run => (
                                        <tr>
                                            <td class={layout["nowrap"]}>{formatTime(run.startedAt)}</td>
                                            <td class={layout["nowrap"]}>{describeTrigger(run)}</td>
                                            <td>{describeFetch(run)}</td>
                                            <td>
                                                <Show when={run.result?.targetResults.length} fallback={run.result ? "—" : ""}>
                                                    <div class={layout["row"]}>
                                                        <For each={run.result?.targetResults}>
                                                            {target => (
                                                                <Show
                                                                    when={target.failed > 0}
                                                                    fallback={(
                                                                        <StatusBadge tone="ok">
                                                                            {target.label} · {target.created} new · {target.updated} updated
                                                                        </StatusBadge>
                                                                    )}
                                                                >
                                                                    <A href="/targets">
                                                                        <StatusBadge tone="error">
                                                                            {target.label} · {target.failed} failed
                                                                        </StatusBadge>
                                                                    </A>
                                                                </Show>
                                                            )}
                                                        </For>
                                                    </div>
                                                </Show>
                                            </td>
                                        </tr>
                                    )}
                                </For>
                            </tbody>
                        </table>
                    </div>
                </Show>
            </section>
        </Page>
    )
}
