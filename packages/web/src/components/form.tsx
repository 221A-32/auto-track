import type { JSX } from 'solid-js'
import { Show } from 'solid-js'
import styles from './form.module.css'

/** Props of {@link Field} */
export interface FieldProps {
    /** Label of the control */
    label: string
    /** Short help shown below the control */
    hint?: string
    /** The control: an `<input>`, `<select>` or `<textarea>` */
    children: JSX.Element
}

/**
 * A form control with its label. The label wraps the control, so clicking it focuses the control.
 */
export function Field(props: FieldProps) {
    return (
        <label class={styles["field"]}>
            <span class={styles["label"]}>{props.label}</span>
            {props.children}
            <Show when={props.hint}>
                <span class={styles["hint"]}>{props.hint}</span>
            </Show>
        </label>
    )
}

/** Class for an `<input>`, `<select>` or `<textarea>` so that all controls look alike */
export const controlClass = styles["control"]

/** Class for a `<form>` or other container that stacks {@link Field}s */
export const formClass = styles["form"]

/** Props of {@link Notice} */
export interface NoticeProps {
    /** `error` is announced to assistive technology immediately; `info` is not */
    tone: "error" | "info"
    /** The message */
    children: JSX.Element
}

/**
 * One line telling the user what went wrong or what just happened.
 */
export function Notice(props: NoticeProps) {
    return (
        <p class={`${styles["notice"]} ${styles[props.tone]}`} role={props.tone === "error" ? "alert" : "status"}>
            {props.children}
        </p>
    )
}
