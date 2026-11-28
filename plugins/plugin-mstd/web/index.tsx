import type { PluginViewProps } from '@auto-track/web/plugin'
import { createEffect, createResource, createSignal, Match, Show, Switch } from 'solid-js'
import { api, messageOf, type Api, type ListInfo } from './api'
import { Actions, browserTimeZone, Button, DueSettings, Field, ListSelect, Notice, TextInput } from './fields'
import { SignIn } from './sign-in'
import styles from './view.module.css'

/** Start of the day a new target begins with; see `ToDoSettings.dayStartsAt` on the server */
const DEFAULT_DAY_STARTS_AT = "12:00"

/** What every form of this view is given */
interface FormProps {
    api: Api
    onDone: () => void
    onCancel: () => void
}

/**
 * Add a target: sign in, then choose the list and how due dates are told.
 */
function AddTarget(props: FormProps) {
    const [ signedIn, setSignedIn ] = createSignal<{ id: string; username: string } | null>(null)
    const [ lists ] = createResource(signedIn, it => props.api.signInLists(it.id))
    const [ label, setLabel ] = createSignal("")
    const [ listId, setListId ] = createSignal("")
    const [ timeZone, setTimeZone ] = createSignal(browserTimeZone())
    const [ dayStartsAt, setDayStartsAt ] = createSignal(DEFAULT_DAY_STARTS_AT)
    const [ saving, setSaving ] = createSignal(false)
    const [ error, setError ] = createSignal<string | null>(null)

    const chosen = () => listId() || lists()?.[0]?.id || ""

    const save = async (e: SubmitEvent, signInId: string) => {
        e.preventDefault()
        setError(null)
        setSaving(true)
        try {
            await props.api.addTarget({ signInId, label: label().trim(), listId: chosen(), timeZone: timeZone().trim(), dayStartsAt: dayStartsAt() })
            props.onDone()
        } catch (err) {
            setError(messageOf(err))
        } finally {
            setSaving(false)
        }
    }

    return (
        <Show
            when={signedIn()}
            fallback={<SignIn api={props.api} onSignedIn={(id, username) => setSignedIn({ id, username })} onCancel={props.onCancel} />}
        >
            {account => (
                <form class={styles["form"]} onSubmit={e => void save(e, account().id)}>
                    <Notice tone="info">Signed in as {account().username}</Notice>
                    <Switch>
                        <Match when={lists.loading}>
                            <p class={styles["muted"]}>Loading your lists…</p>
                        </Match>
                        <Match when={lists.error as unknown}>
                            <Notice tone="error">{messageOf(lists.error)}</Notice>
                        </Match>
                        <Match when={lists()}>
                            {loaded => (
                                <>
                                    <Field label="Label">
                                        <TextInput value={label()} onInput={setLabel} maxLength={100} placeholder="Personal" required />
                                    </Field>
                                    <Field label="List" hint="Items are created as tasks in this list.">
                                        <ListSelect lists={loaded()} value={chosen()} onChange={setListId} />
                                    </Field>
                                    <DueSettings timeZone={timeZone()} dayStartsAt={dayStartsAt()} onTimeZone={setTimeZone} onDayStartsAt={setDayStartsAt} />
                                </>
                            )}
                        </Match>
                    </Switch>
                    <Show when={error()}>
                        {message => <Notice tone="error">{message()}</Notice>}
                    </Show>
                    <Actions>
                        <Button onClick={() => props.onCancel()}>Cancel</Button>
                        <Button type="submit" primary disabled={saving() || !lists() || chosen() === ""}>Save</Button>
                    </Actions>
                </form>
            )}
        </Show>
    )
}

/**
 * Edit a target: its label and how due dates are told, or sign it in again as the same account.
 */
function EditTarget(props: FormProps & { targetId: string; label: string }) {
    const [ target ] = createResource(() => props.targetId, id => props.api.target(id))
    // eslint-disable-next-line solid/reactivity -- the form starts from the label; the dialog is made anew each time it opens
    const [ label, setLabel ] = createSignal(props.label)
    const [ timeZone, setTimeZone ] = createSignal("")
    const [ dayStartsAt, setDayStartsAt ] = createSignal("")
    const [ signingIn, setSigningIn ] = createSignal(false)
    const [ saving, setSaving ] = createSignal(false)
    const [ error, setError ] = createSignal<string | null>(null)

    createEffect(() => {
        const loaded = target.error ? undefined : target()
        if (loaded) {
            setTimeZone(loaded.timeZone)
            setDayStartsAt(loaded.dayStartsAt)
        }
    })

    const change = async (signInId?: string) => {
        setError(null)
        setSaving(true)
        try {
            await props.api.changeTarget(props.targetId, {
                label: label().trim(),
                timeZone: timeZone().trim(),
                dayStartsAt: dayStartsAt(),
                ...signInId === undefined ? {} : { signInId }
            })
            props.onDone()
        } catch (err) {
            setSigningIn(false)
            setError(messageOf(err))
        } finally {
            setSaving(false)
        }
    }

    return (
        <Switch>
            <Match when={target.loading}>
                <p class={styles["muted"]}>Loading…</p>
            </Match>
            <Match when={target.error as unknown}>
                <div class={styles["form"]}>
                    <Notice tone="error">{messageOf(target.error)}</Notice>
                    <Actions>
                        <Button onClick={() => props.onCancel()}>Close</Button>
                    </Actions>
                </div>
            </Match>
            <Match when={signingIn()}>
                <SignIn api={props.api} onSignedIn={id => void change(id)} onCancel={() => setSigningIn(false)} />
            </Match>
            <Match when={target()}>
                {loaded => (
                    <form
                        class={styles["form"]}
                        onSubmit={(e) => {
                            e.preventDefault()
                            void change()
                        }}
                    >
                        <p class={styles["muted"]}>{loaded().account.username} · list: {loaded().list.name}</p>
                        <Field label="Label">
                            <TextInput value={label()} onInput={setLabel} maxLength={100} required />
                        </Field>
                        <DueSettings timeZone={timeZone()} dayStartsAt={dayStartsAt()} onTimeZone={setTimeZone} onDayStartsAt={setDayStartsAt} />
                        <p class={styles["hint"]}>Changing either writes every task again on the next run.</p>
                        <Show when={error()}>
                            {message => <Notice tone="error">{message()}</Notice>}
                        </Show>
                        <Actions>
                            <Button onClick={() => setSigningIn(true)}>Sign in again</Button>
                            <Button onClick={() => props.onCancel()}>Cancel</Button>
                            <Button type="submit" primary disabled={saving()}>Save</Button>
                        </Actions>
                    </form>
                )}
            </Match>
        </Switch>
    )
}

/**
 * Point a target to another list of its account.
 */
function ChangeList(props: FormProps & { targetId: string }) {
    const [ loaded ] = createResource(() => props.targetId, async (id): Promise<{ current: string; lists: ListInfo[] }> => {
        const [ target, lists ] = await Promise.all([ props.api.target(id), props.api.targetLists(id) ])
        return { current: target.list.id, lists }
    })
    const [ listId, setListId ] = createSignal("")
    const [ saving, setSaving ] = createSignal(false)
    const [ error, setError ] = createSignal<string | null>(null)

    const chosen = () => listId() || (loaded.error ? "" : loaded()?.current) || ""

    const save = async (e: SubmitEvent) => {
        e.preventDefault()
        setError(null)
        setSaving(true)
        try {
            await props.api.changeTarget(props.targetId, { listId: chosen() })
            props.onDone()
        } catch (err) {
            setError(messageOf(err))
        } finally {
            setSaving(false)
        }
    }

    return (
        <form class={styles["form"]} onSubmit={e => void save(e)}>
            <Switch>
                <Match when={loaded.loading}>
                    <p class={styles["muted"]}>Loading your lists…</p>
                </Match>
                <Match when={loaded.error as unknown}>
                    <Notice tone="error">{messageOf(loaded.error)} Use Edit to sign in again if the sign-in ran out.</Notice>
                </Match>
                <Match when={loaded()}>
                    {it => (
                        <>
                            <Field label="List">
                                <ListSelect lists={it().lists} value={chosen()} onChange={setListId} />
                            </Field>
                            <Show when={chosen() !== it().current}>
                                <Notice tone="info">
                                    Tasks in the old list are kept. Every eligible item will be created again in the new list on the next run.
                                </Notice>
                            </Show>
                        </>
                    )}
                </Match>
            </Switch>
            <Show when={error()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>
            <Actions>
                <Button onClick={() => props.onCancel()}>Cancel</Button>
                <Button type="submit" primary disabled={saving() || !loaded() || chosen() === "" || chosen() === loaded()?.current}>Save</Button>
            </Actions>
        </form>
    )
}

/**
 * The view of the Microsoft To Do plugin: adds a target by signing in, edits one, or points
 * one to another list, as `host.mode` asks. Targets are saved through the routes of the
 * plugin, so that tokens stay on the server.
 */
export default function ToDoConfigView(props: PluginViewProps) {
    // eslint-disable-next-line solid/reactivity -- the host is given once, when the view is mounted
    const host = props.host
    const form: FormProps = { api: api(host.request), onDone: host.onDone, onCancel: host.onCancel }

    return (
        <Switch fallback={<p class={styles["muted"]}>Microsoft To Do has no settings of its own. Add it as a target on the Targets page.</p>}>
            <Match when={host.mode === "add"}>
                <AddTarget {...form} />
            </Match>
            <Match when={host.mode === "updateCredentials" && host.instance}>
                {instance => <EditTarget {...form} targetId={instance().id} label={instance().label} />}
            </Match>
            <Match when={host.mode === "changeDestination" && host.instance}>
                {instance => <ChangeList {...form} targetId={instance().id} />}
            </Match>
        </Switch>
    )
}
