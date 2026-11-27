import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { sourcesApi } from '../api/providers'
import { createList } from '../api/resource'
import { courseLabel, listCourses, listTasks } from '../api/tasks'
import type { ProviderInstance, Task, TaskFilter } from '../api/types'
import { controlClass, Field, Notice } from '../components/form'
import { formatDateTime } from '../components/format'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'

/** How long typing must pause before the search is sent, in milliseconds */
const SEARCH_DELAY = 250

/** "ASSIGNMENT" -> "Assignment" */
function typeLabel(type: string): string {
    return type.charAt(0) + type.slice(1).toLowerCase()
}

/**
 * Items page: every item from every source, with filters. Read-only.
 */
export function ItemsPage() {
    const [ sourceId, setSourceId ] = createSignal("")
    const [ courseId, setCourseId ] = createSignal("")
    const [ search, setSearch ] = createSignal("")

    const filter = createMemo((): TaskFilter => ({
        sourceId: sourceId() || undefined,
        courseId: courseId() || undefined,
        q: search().trim() || undefined
    }))
    const filtered = () => Object.values(filter()).some(it => it !== undefined)

    const sources = createList(sourcesApi.list)
    const courses = createList(listCourses)
    const tasks = createList(listTasks, filter)

    const sourceOf = (task: Task): ProviderInstance | undefined => sources.items().find(it => it.id === task.sourceId)
    const sourceLabel = (task: Task) => {
        if (task.sourceId === null) {
            return "Removed source"
        }
        return sourceOf(task)?.label ?? "—"
    }

    /** Id of the item whose details are shown, if any */
    const [ expanded, setExpanded ] = createSignal<string | null>(null)

    /** Whether the item can still be trusted to be current, as far as the state of its source tells */
    const freshness = (task: Task): string => {
        const fetched = `Last fetched ${formatDateTime(task.lastSyncedAt)}`
        if (task.sourceId === null) {
            return `${fetched}. Its source was removed, so it is no longer updated.`
        }

        switch (sourceOf(task)?.status) {
            case "EXPIRED":
                return `${fetched}. Unconfirmed since: the source needs new credentials.`
            case "STALE":
                return `${fetched}. Unconfirmed since: the last fetch of the source failed.`
            default:
                return `${fetched}.`
        }
    }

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
                <Field label="Search">
                    <input type="search" class={controlClass} onInput={e => searchLater(e.currentTarget.value)} />
                </Field>
            </div>

            <Show when={tasks.error()}>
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
                                <th scope="col">Source</th>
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
                                            <td>{sourceLabel(task)}</td>
                                        </tr>
                                        <Show when={expanded() === task.id}>
                                            <tr>
                                                <td colSpan={5} class={layout["details"]}>
                                                    <div class={layout["detailsBody"]}>
                                                        <Show when={task.brief}>
                                                            <p>{task.brief}</p>
                                                        </Show>
                                                        <p class={layout["muted"]}>
                                                            {task.course.name}
                                                            <Show when={task.course.term}> · {task.course.term}</Show>
                                                        </p>
                                                        <p class={layout["muted"]}>
                                                            {task.done ? "Completed on the source. " : ""}{freshness(task)}
                                                        </p>
                                                        <Show when={task.link}>
                                                            <p>
                                                                <a href={task.link} target="_blank" rel="noreferrer">
                                                                    Open in {task.sourceId === null ? "its source" : sourceLabel(task)}
                                                                </a>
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
