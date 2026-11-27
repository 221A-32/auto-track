import { onMount, type JSX } from 'solid-js'
import styles from './dialog.module.css'

/** Props of {@link Dialog} */
export interface DialogProps {
    /** Heading of the dialog, also its accessible name */
    title: string
    /** Called when the user dismisses the dialog with Escape; the owner then removes it */
    onClose: () => void
    /** Content of the dialog, including its own buttons */
    children: JSX.Element
}

/**
 * Modal dialog, open for as long as it is rendered.
 *
 * Built on the native `<dialog>`, which traps focus, closes on Escape and makes the rest of
 * the page inert.
 */
export function Dialog(props: DialogProps) {
    let el!: HTMLDialogElement

    onMount(() => {
        el.showModal()
    })

    return (
        <dialog
            ref={el}
            class={styles["dialog"]}
            aria-label={props.title}
            onCancel={(e) => {
                // The owner decides whether to close, by removing this component
                e.preventDefault()
                props.onClose()
            }}
        >
            <h2 class={styles["title"]}>{props.title}</h2>
            {props.children}
        </dialog>
    )
}

/**
 * Button row at the bottom of a {@link Dialog}, right-aligned.
 */
export function DialogActions(props: { children: JSX.Element }) {
    return <div class={styles["actions"]}>{props.children}</div>
}
