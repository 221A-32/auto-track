import { createMemo, createSignal, For, Show } from 'solid-js'
import { errorMessage } from '../api/client'
import { sourcesApi } from '../api/providers'
import { createList } from '../api/resource'
import { courseFullName, courseLabel, listCourses, moveSourceCourse, updateCourse } from '../api/tasks'
import type { Course, SourceCourse } from '../api/types'
import { Button } from '../components/button'
import { classes } from '../components/classes'
import { controlClass, Field, formClass, Notice } from '../components/form'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'
import { StatusBadge } from '../components/status-badge'

/** Value of the option that gives a course of a source a course of its own */
const OWN = "own"

/**
 * Courses page: the courses items belong to, and what the user decides about them.
 *
 * A course is what the user means by one; each source that has it reports it as a course
 * of its own. Here the user gives a course its short name, which task lists build
 * categories and titles from, and may give it another full name; puts a finished course
 * away; and says which courses of different sources are the same one.
 */
export function CoursesPage() {
    const courses = createList(listCourses)
    const sources = createList(sourcesApi.list)
    const [ notice, setNotice ] = createSignal<string | null>(null)
    /** Id of the course or course of a source a change is in flight for */
    const [ busy, setBusy ] = createSignal<string | null>(null)

    /** Courses in use first; each group keeps the order of the server, oldest first */
    const ordered = createMemo(() => [ ...courses.items() ].sort((a, b) => Number(a.archived) - Number(b.archived)))

    const sourceLabel = (it: SourceCourse) => {
        if (it.sourceId === null) {
            return "Removed source"
        }
        return sources.items().find(source => source.id === it.sourceId)?.label ?? "Source"
    }

    /** Runs a change, then reloads; a failure is shown and leaves the page as the server has it */
    const change = async (id: string, action: () => Promise<unknown>) => {
        setBusy(id)
        setNotice(null)
        try {
            await action()
        } catch (e) {
            setNotice(errorMessage(e))
        } finally {
            setBusy(null)
            courses.refetch()
        }
    }

    /** One course: its short name, what each source calls it, and the actions on it */
    function CourseCard(props: { course: Course }) {
        // What is typed, until it is saved; undefined while a box shows the saved name
        const [ typedShort, setTypedShort ] = createSignal<string | undefined>(undefined)
        const [ typedName, setTypedName ] = createSignal<string | undefined>(undefined)
        const shortName = () => typedShort() ?? props.course.shortName ?? ""
        const name = () => typedName() ?? props.course.name ?? ""
        const dirty = () => shortName().trim() !== (props.course.shortName ?? "") || name().trim() !== (props.course.name ?? "")

        const save = (e: SubmitEvent) => {
            e.preventDefault()
            const id = props.course.id
            const next = { shortName: shortName().trim() || null, name: name().trim() || null }
            void change(id, () => updateCourse(id, next)).then(() => {
                setTypedShort(undefined)
                setTypedName(undefined)
            })
        }

        /** Every other course that is in use, as a place a course of a source can be moved to */
        const destinations = () => courses.items().filter(it => it.id !== props.course.id && !it.archived)

        return (
            <li class={layout["card"]}>
                <div class={layout["cardHeader"]}>
                    <h2 class={layout["cardTitle"]}>
                        {courseLabel(props.course)}
                        <Show when={props.course.shortName}>
                            <span class={layout["muted"]}> · {courseFullName(props.course)}</span>
                        </Show>
                    </h2>
                    <Show when={props.course.archived}>
                        <StatusBadge tone="neutral">Archived</StatusBadge>
                    </Show>
                </div>

                <form class={formClass} onSubmit={save}>
                    <Field
                        label="Short name"
                        hint="Your task lists use it for categories and titles. Leave it empty to take the name a source suggests at the next refresh."
                    >
                        <input
                            class={controlClass}
                            value={shortName()}
                            onInput={e => setTypedShort(e.currentTarget.value)}
                            maxLength={100}
                        />
                    </Field>
                    <Field label="Name" hint="Leave it empty to use the name the source gives the course.">
                        <input
                            class={controlClass}
                            value={name()}
                            placeholder={props.course.sources[0]?.name ?? ""}
                            onInput={e => setTypedName(e.currentTarget.value)}
                            maxLength={200}
                        />
                    </Field>
                    <div class={layout["row"]}>
                        <Button type="submit" disabled={!dirty() || busy() === props.course.id}>Save</Button>
                    </div>
                </form>

                <ul class={layout["list"]}>
                    <For each={props.course.sources}>
                        {it => (
                            <li class={layout["row"]}>
                                <span>
                                    {it.name}
                                    <span class={layout["muted"]}>
                                        {" "}· {sourceLabel(it)}
                                        <Show when={it.term}> · {it.term}</Show>
                                    </span>
                                </span>
                                <Show when={!it.active}>
                                    <StatusBadge tone="neutral">Ended</StatusBadge>
                                </Show>
                                <Show when={destinations().length > 0 || props.course.sources.length > 1}>
                                    <select
                                        class={classes(controlClass, layout["inlineControl"])}
                                        aria-label={`Move ${it.name} to another course`}
                                        value=""
                                        disabled={busy() === it.id}
                                        onChange={(e) => {
                                            const to = e.currentTarget.value
                                            e.currentTarget.value = ""
                                            if (to !== "") {
                                                void change(it.id, () => moveSourceCourse(it.id, to === OWN ? null : to))
                                            }
                                        }}
                                    >
                                        <option value="">Same course as…</option>
                                        <For each={destinations()}>
                                            {to => <option value={to.id}>{courseLabel(to)}</option>}
                                        </For>
                                        <Show when={props.course.sources.length > 1}>
                                            <option value={OWN}>A course of its own</option>
                                        </Show>
                                    </select>
                                </Show>
                            </li>
                        )}
                    </For>
                </ul>

                <div class={layout["row"]}>
                    <Button
                        disabled={busy() === props.course.id}
                        onClick={() => {
                            const { id, archived } = props.course
                            void change(id, () => updateCourse(id, { archived: !archived }))
                        }}
                    >
                        {props.course.archived ? "Bring back" : "Archive"}
                    </Button>
                </div>
            </li>
        )
    }

    return (
        <Page title="Courses">
            <p>
                The courses your items belong to. Name each for your task lists, archive it once it is over,
                and tell which courses of different sources are the same one.
            </p>

            <Show when={courses.error() ?? sources.error()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>
            <Show when={notice()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>

            <Show
                when={ordered().length > 0}
                fallback={(
                    <Show when={courses.loaded()}>
                        <EmptyState>No courses yet. They appear with the first items fetched from a source.</EmptyState>
                    </Show>
                )}
            >
                <ul class={layout["list"]}>
                    <For each={ordered()}>
                        {course => <CourseCard course={course} />}
                    </For>
                </ul>
            </Show>
        </Page>
    )
}
