import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { sourcesApi, targetsApi } from '../api/providers'
import { createList } from '../api/resource'
import { courseLabel, listCourses, listTasks } from '../api/tasks'
import type { ProviderInstance, Task, TaskFilter } from '../api/types'
import { controlClass, Field, Notice } from '../components/form'
import { formatDateTime } from '../components/format'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'
import { StatusBadge, type StatusTone } from '../components/status-badge'

/** How long typing must pause before the search is sent, in milliseconds */
const SEARCH_DELAY = 250

/** "ASSIGNMENT" -> "Assignment" */
function typeLabel(type: string): string {
    return type.charAt(0) + type.slice(1).toLowerCase()
}

/** What became of an item in one target, as a word and its tone; "—" when no task exists and none is planned */
function targetState(task: Task, target: ProviderInstance): { text: string; tone: StatusTone | null } {
    switch (task.targets.find(it => it.targetId === target.id)?.state) {
        case "SYNCED":
            return { text: "Synced", tone: "ok" }
        case "FAILED":
            return { text: "Failed", tone: "error" }
        case "REMOVED_IN_TARGET":
            return { text: "Removed in target", tone: "neutral" }
        default:
            // Nothing was published yet. Nothing will be for an excluded item, nor for one whose source is gone.
            return task.excludedBy.length > 0 || task.sourceId === null
                ? { text: "—", tone: null }
                : { text: "Pending", tone: "warn" }
    }
}

/**
 * Items page: every item from every source, whether it is excluded, and what became of it
 * in each enabled target. Read-only.
 */
export function ItemsPage() {
    const [ sourceId, setSourceId ] = createSignal("")
    const [ courseId, setCourseId ] = createSignal("")
    const [ status, setStatus ] = createSignal<"" | "eligible" | "excluded">("")
    const [ search, setSearch ] = createSignal("")

    const filter = createMemo((): TaskFilter => ({
        sourceId: sourceId() || undefined,
        courseId: courseId() || undefined,
        status: status() || undefined,
        q: search().trim() || undefined
    }))
    const filtered = () => Object.values(filter()).some(it => it !== undefined)

    const sources = createList(sourcesApi.list)
    const targets = createList(targetsApi.list)
    const courses = createList(listCourses)
    const tasks = createList(listTasks, filter)

    /** One column per target that runs publish to */
    const columns = createMemo(() => targets.items().filter(it => it.enabled))

    const sourceOf = (task: Task): ProviderInstance | undefined => sources.items().find(it => it.id === task.sourceId)
    const sourceLabel = (task: Task) => {
        if (task.sourceId === null) {
            return "its source"
        }
        return sourceOf(task)?.label ?? "its source"
    }

    /** Id of the item whose details are shown, if any */
    const [ expanded, setExpanded ] = createSignal<string | null>(null)

    /** Whether the item is still on its source, in a sentence */
    const availability = (task: Task): string => {
        const seen = formatDateTime(task.lastSyncedAt)

        switch (task.availability) {
            case "PRESENT":
                return `Present: seen in the last fetch, ${seen}.`
            case "MISSING":
                return `Missing: the last fetch did not return it. Last seen ${seen}. Tasks already created are kept.`
            case "UNCONFIRMED":
                if (task.sourceId === null) {
                    return `Unconfirmed: its source was removed, so it is no longer updated. Last seen ${seen}.`
                }
                if (sourceOf(task)?.status !== "OK") {
                    return `Unconfirmed: the last fetch of its source failed. Last seen ${seen}.`
                }
                return `Unconfirmed: it is outside the dates the source reads. Last seen ${seen}.`
        }
    }

    /** What went wrong in each target that could not take the item */
    const failures = (task: Task) => task.targets.flatMap((it) => {
        const label = targets.items().find(target => target.id === it.targetId)?.label
        return it.state === "FAILED" && label ? [ { label, error: it.error ?? "Publishing failed." } ] : []
    })

    let timer: ReturnType<typeof setTimeout> | undefined
    const searchLater = (text: string) => {
        clearTimeout(timer)
        timer = setTimeout(() => setSearch(text), SEARCH_DELAY)
    }
    onCleanup(() => clearTimeout(timer))

    return (
        <Page title="Items">
            <div class={layout["toolbar"]}>
                <Field label="Source">
                    <select class={controlClass} value={sourceId()} onChange={e => setSourceId(e.currentTarget.value)}>
                        <option value="">All</option>
                        <For each={sources.items()}>
                            {it => <option value={it.id}>{it.label}</option>}
                        </For>
                    </select>
                </Field>
                <Field label="Course">
                    <select class={controlClass} value={courseId()} onChange={e => setCourseId(e.currentTarget.value)}>
                        <option value="">All</option>
                        <For each={courses.items()}>
                            {it => <option value={it.id}>{courseLabel(it)}</option>}
                        </For>
                    </select>
                </Field>
                <Field label="Status">
                    <select
                        class={controlClass}
                        value={status()}
                        onChange={e => setStatus(e.currentTarget.value as "" | "eligible" | "excluded")}
                    >
                        <option value="">All</option>
                        <option value="eligible">Eligible</option>
                        <option value="excluded">Excluded</option>
                    </select>
                </Field>
                <Field label="Search">
                    <input type="search" class={controlClass} onInput={e => searchLater(e.currentTarget.value)} />
                </Field>
            </div>

            <Show when={tasks.error() ?? targets.error()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>

            <Show
                when={tasks.items().length > 0}
                fallback={(
                    <Show when={tasks.loaded()}>
                        <EmptyState>
                            {filtered() ? "No items match these filters." : "No items yet. Add a source and refresh."}
                        </EmptyState>
                    </Show>
                )}
            >
                <div class={layout["tableWrap"]}>
                    <table class={layout["table"]}>
                        <thead>
                            <tr>
                                <th scope="col">Title</th>
                                <th scope="col">Course</th>
                                <th scope="col">Type</th>
                                <th scope="col">Due</th>
                                <th scope="col">Status</th>
                                <For each={columns()}>
                                    {target => <th scope="col">{target.label}</th>}
                                </For>
                            </tr>
                        </thead>
                        <tbody>
                            <For each={tasks.items()}>
                                {task => (
                                    <>
                                        <tr>
                                            <td>
                                                <button
                                                    type="button"
                                                    class={layout["disclosure"]}
                                                    aria-expanded={expanded() === task.id}
                                                    onClick={() => setExpanded(expanded() === task.id ? null : task.id)}
                                                >
                                                    <span aria-hidden="true">{expanded() === task.id ? "▾" : "▸"}</span>
                                                    {task.title}
                                                </button>
                                            </td>
                                            <td>{task.course.shortName ?? task.course.name}</td>
                                            <td>{typeLabel(task.type)}</td>
                                            <td class={layout["nowrap"]}>{task.due === null ? "—" : formatDateTime(task.due)}</td>
                                            <td class={layout["nowrap"]}>{task.excludedBy.length > 0 ? "Excluded" : "Eligible"}</td>
                                            <For each={columns()}>
                                                {(target) => {
                                                    const state = () => targetState(task, target)
                                                    return (
                                                        <td class={layout["nowrap"]}>
                                                            <Show when={state().tone} fallback={state().text}>
                                                                {tone => <StatusBadge tone={tone()}>{state().text}</StatusBadge>}
                                                            </Show>
                                                        </td>
                                                    )
                                                }}
                                            </For>
                                        </tr>
                                        <Show when={expanded() === task.id}>
                                            <tr>
                                                <td colSpan={5 + columns().length} class={layout["details"]}>
                                                    <div class={layout["detailsBody"]}>
                                                        <Show when={task.brief}>
                                                            <p>{task.brief}</p>
                                                        </Show>
                                                        <p class={layout["muted"]}>
                                                            {task.course.name}
                                                            <Show when={task.course.term}> · {task.course.term}</Show>
                                                            <Show when={task.sourceType}> · {task.sourceType} on the source</Show>
                                                            <Show when={task.done}> · completed on the source</Show>
                                                        </p>
                                                        <p class={layout["muted"]}>{availability(task)}</p>
                                                        <Show when={task.excludedBy.length > 0}>
                                                            <p>Excluded by: {task.excludedBy.join("; ")}. Tasks already created are kept but no longer updated.</p>
                                                        </Show>
                                                        <For each={failures(task)}>
                                                            {failure => <p>{failure.label}: {failure.error}</p>}
                                                        </For>
                                                        <Show when={task.link}>
                                                            <p>
                                                                <a href={task.link} target="_blank" rel="noreferrer">Open in {sourceLabel(task)}</a>
                                                            </p>
                                                        </Show>
                                                    </div>
                                                </td>
                                            </tr>
                                        </Show>
                                    </>
                                )}
                            </For>
                        </tbody>
                    </table>
                </div>
            </Show>
        </Page>
    )
}
