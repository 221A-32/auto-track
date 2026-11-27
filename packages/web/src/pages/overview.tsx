import { A } from '@solidjs/router'
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { errorMessage } from '../api/client'
import { sourcesApi, targetsApi } from '../api/providers'
import { createList } from '../api/resource'
import { listRuns, startRun } from '../api/runs'
import { listTasks } from '../api/tasks'
import type { ProviderInstance, Run } from '../api/types'
import { Button } from '../components/button'
import { Notice } from '../components/form'
import { formatDateTime, formatTime, plural } from '../components/format'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'
import { StatusBadge, type StatusTone } from '../components/status-badge'

/** How often the runs are reloaded, in milliseconds: quickly during a run, slowly otherwise */
const POLL_RUNNING = 1500
const POLL_IDLE = 15000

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

function describeResult(run: Run): string {
    if (run.status === "running") {
        return "Running…"
    }
    if (run.status === "failed" || !run.result) {
        return "Failed. See the server log."
    }

    const { saved, sourcesFailed, pullFailed, pushed, pushFailed, targets } = run.result
    const failed = pullFailed + pushFailed
    return `${saved} fetched · ${pushed} published to ${plural(targets, "target")}`
        + (sourcesFailed > 0 ? ` · ${plural(sourcesFailed, "source")} failed` : "")
        + (failed > 0 ? ` · ${plural(failed, "item")} failed` : "")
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
        }
        return running()
    }, false)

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

            <Show when={lastRun()}>
                {run => (
                    <p>
                        Last run {formatDateTime(run().startedAt)} · {describeResult(run())}
                    </p>
                )}
            </Show>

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
                                    <th scope="col">Result</th>
                                </tr>
                            </thead>
                            <tbody>
                                <For each={runs.items()}>
                                    {run => (
                                        <tr>
                                            <td class={layout["nowrap"]}>{formatTime(run.startedAt)}</td>
                                            <td class={layout["nowrap"]}>{describeTrigger(run)}</td>
                                            <td>{describeResult(run)}</td>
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
