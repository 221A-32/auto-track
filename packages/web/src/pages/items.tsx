import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { sourcesApi } from '../api/providers'
import { createList } from '../api/resource'
import { listCourses, listTasks } from '../api/tasks'
import type { TaskFilter } from '../api/types'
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

    const sourceLabel = (id: string | null) => {
        if (id === null) {
            return "Removed source"
        }
        return sources.items().find(it => it.id === id)?.label ?? "—"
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
                            {it => <option value={it.id}>{it.name}</option>}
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
                                    <tr>
                                        <td>
                                            <Show when={task.link} fallback={task.title}>
                                                <a href={task.link} target="_blank" rel="noreferrer">{task.title}</a>
                                            </Show>
                                        </td>
                                        <td>{task.course.name}</td>
                                        <td>{typeLabel(task.type)}</td>
                                        <td class={layout["nowrap"]}>{task.due === null ? "—" : formatDateTime(task.due)}</td>
                                        <td>{sourceLabel(task.sourceId)}</td>
                                    </tr>
                                )}
                            </For>
                        </tbody>
                    </table>
                </div>
            </Show>
        </Page>
    )
}
