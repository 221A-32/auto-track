import { Show, type JSX } from 'solid-js'
import styles from './page.module.css'

/** Props of {@link Page} */
export interface PageProps {
    /** Page title, shown as the top-level heading */
    title: string
    /** Controls shown next to the title, e.g. an "Add source" button */
    actions?: JSX.Element
    /** Content of the page, shown below the heading row */
    children: JSX.Element
}

/**
 * Common frame of a page: a heading row with optional actions, then the content.
 */
export function Page(props: PageProps) {
    return (
        <section class={styles["page"]}>
            <header class={styles["header"]}>
                <h1 class={styles["title"]}>{props.title}</h1>
                <Show when={props.actions}>
                    <div class={styles["actions"]}>{props.actions}</div>
                </Show>
            </header>
            {props.children}
        </section>
    )
}

/** Props of {@link EmptyState} */
export interface EmptyStateProps {
    /** What is missing and what to do about it */
    children: JSX.Element
}

/**
 * Placeholder shown where a list or page has nothing to display yet.
 */
export function EmptyState(props: EmptyStateProps) {
    return <p class={styles["empty"]}>{props.children}</p>
}
