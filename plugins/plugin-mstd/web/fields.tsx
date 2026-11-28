import type { JSX } from 'solid-js'
import { For, Show } from 'solid-js'
import type { ListInfo } from './api'
import styles from './view.module.css'

/** A form control with its label and an optional line of help below it */
export function Field(props: { label: string; hint?: string; children: JSX.Element }) {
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

/** One line telling the user what went wrong or what just happened */
export function Notice(props: { tone: "error" | "info"; children: JSX.Element }) {
    return (
        <p class={`${styles["notice"]} ${styles[props.tone]}`} role={props.tone === "error" ? "alert" : "status"}>
            {props.children}
        </p>
    )
}

export function Button(props: { primary?: boolean; type?: "button" | "submit"; disabled?: boolean; onClick?: () => void; children: JSX.Element }) {
    return (
        <button
            type={props.type ?? "button"}
            class={`${styles["button"]} ${props.primary ? styles["primary"] : ""}`}
            disabled={props.disabled}
            onClick={() => props.onClick?.()}
        >
            {props.children}
        </button>
    )
}

/** The buttons at the end of a form */
export function Actions(props: { children: JSX.Element }) {
    return <div class={styles["actions"]}>{props.children}</div>
}

/** Text input styled like the controls of the application */
export function TextInput(props: { value: string; onInput: (value: string) => void; required?: boolean; maxLength?: number; placeholder?: string; list?: string; type?: "text" | "time" }) {
    return (
        <input
            class={styles["control"]}
            type={props.type ?? "text"}
            value={props.value}
            onInput={e => props.onInput(e.currentTarget.value)}
            required={props.required}
            maxLength={props.maxLength}
            placeholder={props.placeholder}
            list={props.list}
            autocomplete="off"
            spellcheck={false}
        />
    )
}

/** Dropdown of the task lists of an account */
export function ListSelect(props: { lists: ListInfo[]; value: string; onChange: (id: string) => void }) {
    return (
        <select class={styles["control"]} value={props.value} onChange={e => props.onChange(e.currentTarget.value)} required>
            <For each={props.lists}>
                {it => <option value={it.id} selected={it.id === props.value}>{it.displayName}</option>}
            </For>
        </select>
    )
}

/** Time zones the browser knows, for the suggestions of the time zone field; empty in an old browser */
const TIME_ZONES: string[] = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []

/** The time zone of the browser, which is where the user most likely reads their dates */
export function browserTimeZone(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/**
 * The two settings that decide which day a Task is due on in Microsoft To Do, which shows a
 * date and no time.
 */
export function DueSettings(props: { timeZone: string; dayStartsAt: string; onTimeZone: (value: string) => void; onDayStartsAt: (value: string) => void }) {
    return (
        <>
            <Field label="Time zone" hint="Microsoft To Do shows a due date without a time. This decides which day an item is due on.">
                <TextInput value={props.timeZone} onInput={props.onTimeZone} list="mstd-time-zones" placeholder="America/Vancouver" required />
                <datalist id="mstd-time-zones">
                    <For each={TIME_ZONES}>{it => <option value={it} />}</For>
                </datalist>
            </Field>
            <Field
                label="Day starts at"
                hint="An item due earlier in the day than this is shown as due the day before, since it has to be done the evening before. 00:00 turns this off."
            >
                <TextInput type="time" value={props.dayStartsAt} onInput={props.onDayStartsAt} required />
            </Field>
        </>
    )
}
