import { A, type RouteSectionProps } from '@solidjs/router'
import { For } from 'solid-js'
import styles from './shell.module.css'

/** Pages listed in the navigation, in display order */
const pages = [
    { href: "/", label: "Overview" },
    { href: "/sources", label: "Sources" },
    { href: "/targets", label: "Targets" },
    { href: "/config", label: "Config" },
    { href: "/items", label: "Items" },
    { href: "/courses", label: "Courses" }
] as const

/**
 * Page shell shared by every route: navigation plus the current page.
 *
 * The navigation is a sidebar on wide screens and collapses into a top bar on narrow ones.
 */
export function Shell(props: RouteSectionProps) {
    return (
        <div class={styles["shell"]}>
            <header class={styles["sidebar"]}>
                <span class={styles["brand"]}>AutoTrack</span>
                <nav class={styles["nav"]} aria-label="Main">
                    <For each={pages}>
                        {page => (
                            <A
                                href={page.href}
                                end={page.href === "/"}
                                class={styles["link"]}
                                activeClass={styles["active"]}
                            >
                                {page.label}
                            </A>
                        )}
                    </For>
                </nav>
            </header>
            <main class={styles["main"]}>{props.children}</main>
        </div>
    )
}
