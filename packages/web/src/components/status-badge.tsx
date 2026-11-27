import type { JSX } from 'solid-js'
import { classes } from './classes'
import styles from './status-badge.module.css'

/** How a status should be read at a glance, independent of its wording */
export type StatusTone = "ok" | "warn" | "error" | "neutral"

/** Props of {@link StatusBadge} */
export interface StatusBadgeProps {
    /** Tone of the status, which picks the color */
    tone: StatusTone
    /** Status word shown to the user, e.g. "OK" or "Sign-in required" */
    children: JSX.Element
}

/**
 * Status word with a colored dot.
 *
 * The word carries the meaning; the color only reinforces it.
 */
export function StatusBadge(props: StatusBadgeProps) {
    return (
        <span class={classes(styles["badge"], styles[props.tone])}>
            <span class={styles["dot"]} aria-hidden="true" />
            {props.children}
        </span>
    )
}
