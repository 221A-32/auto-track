import { createResource, createSignal, Match, onCleanup, Show, Switch } from 'solid-js'
import { messageOf, type Api, type SignInInfo } from './api'
import { Actions, Button, Field, Notice, TextInput } from './fields'
import styles from './view.module.css'

/** How often the server is asked whether the user entered the code */
const POLL_MS = 3000

/** Props of {@link SignIn} */
export interface SignInProps {
    api: Api
    /** Called once the user signed in, with the sign-in to save a target from */
    onSignedIn: (signInId: string, username: string) => void
    onCancel: () => void
}

/**
 * Sign in to Microsoft with a device code: choose the registration, get a code, enter it on
 * the page of Microsoft in any browser, and wait here until that is done.
 *
 * The sign-in itself happens between the server and Microsoft; this only shows the code and
 * asks the server where things stand. A sign-in the user leaves behind is dropped.
 */
export function SignIn(props: SignInProps) {
    const [ registration ] = createResource(() => props.api.registration())
    const [ custom, setCustom ] = createSignal<boolean | null>(null)
    const [ clientId, setClientId ] = createSignal("")
    const [ tenant, setTenant ] = createSignal("")
    const [ pending, setPending ] = createSignal<Extract<SignInInfo, { status: "pending" }> | null>(null)
    const [ starting, setStarting ] = createSignal(false)
    const [ error, setError ] = createSignal<string | null>(null)
    const [ copied, setCopied ] = createSignal(false)

    // Without a default registration, a custom one is the only choice
    const isCustom = () => custom() ?? registration()?.defaultAvailable === false

    let timer: ReturnType<typeof setTimeout> | undefined
    /** The sign-in to drop if the user leaves; cleared once it is handed on */
    let open: string | null = null

    const stop = () => {
        clearTimeout(timer)
        if (open !== null) {
            void props.api.dropSignIn(open).catch(() => undefined)
            open = null
        }
        setPending(null)
    }
    onCleanup(stop)

    const poll = (id: string) => {
        timer = setTimeout(() => {
            void (async () => {
                let now: SignInInfo
                try {
                    now = await props.api.signIn(id)
                } catch (e) {
                    open = null
                    setPending(null)
                    setError(messageOf(e))
                    return
                }
                if (open !== id) {
                    return
                }

                if (now.status === "signedIn") {
                    open = null
                    setPending(null)
                    props.onSignedIn(id, now.account.username)
                } else if (now.status === "failed") {
                    stop()
                    setError(now.message)
                } else {
                    poll(id)
                }
            })()
        }, POLL_MS)
    }

    const start = async (e: SubmitEvent) => {
        e.preventDefault()
        setError(null)
        setStarting(true)
        try {
            const started = await props.api.startSignIn(isCustom()
                ? { clientId: clientId().trim(), ...tenant().trim() === "" ? {} : { tenant: tenant().trim() } }
                : {})
            if (started.status === "pending") {
                open = started.id
                setCopied(false)
                setPending(started)
                poll(started.id)
            }
        } catch (err) {
            setError(messageOf(err))
        } finally {
            setStarting(false)
        }
    }

    const copy = async (code: string) => {
        try {
            await navigator.clipboard.writeText(code)
            setCopied(true)
        } catch {
            // Without clipboard access the code can still be read and typed
        }
    }

    return (
        <form class={styles["form"]} onSubmit={e => void start(e)}>
            <Switch>
                <Match when={pending()}>
                    {code => (
                        <>
                            <ol class={styles["steps"]}>
                                <li>
                                    Open <a href={code().verificationUri} target="_blank" rel="noreferrer">{code().verificationUri}</a>
                                </li>
                                <li>
                                    Enter the code <span class={styles["code"]}>{code().userCode}</span>
                                    <Button onClick={() => void copy(code().userCode)}>{copied() ? "Copied" : "Copy"}</Button>
                                </li>
                            </ol>
                            <p class={styles["muted"]} role="status">Waiting for sign-in…</p>
                            <Actions>
                                <Button onClick={() => stop()}>Back</Button>
                            </Actions>
                        </>
                    )}
                </Match>
                <Match when={true}>
                    <fieldset class={styles["field"]} style={{ border: "none", padding: 0, margin: 0 }}>
                        <legend class={styles["label"]}>Registration</legend>
                        <div class={styles["choices"]}>
                            <label class={styles["choice"]}>
                                <input
                                    type="radio"
                                    name="mstd-registration"
                                    checked={!isCustom()}
                                    disabled={registration()?.defaultAvailable !== true}
                                    onChange={() => setCustom(false)}
                                />
                                Default
                                <Show when={registration()?.defaultAvailable === false}>
                                    <span class={styles["muted"]}>(Not available yet)</span>
                                </Show>
                            </label>
                            <label class={styles["choice"]}>
                                <input type="radio" name="mstd-registration" checked={isCustom()} onChange={() => setCustom(true)} />
                                Custom
                            </label>
                        </div>
                    </fieldset>
                    <Show when={isCustom()}>
                        <Field label="Client ID" hint="Application (client) ID of an app registration in Microsoft Entra that allows public client flows.">
                            <TextInput value={clientId()} onInput={setClientId} maxLength={200} required />
                        </Field>
                        <Field label="Tenant" hint="Leave empty for any work, school or personal account.">
                            <TextInput value={tenant()} onInput={setTenant} maxLength={200} placeholder={registration()?.defaultTenant ?? "common"} />
                        </Field>
                    </Show>
                    <Show when={error()}>
                        {message => <Notice tone="error">{message()}</Notice>}
                    </Show>
                    <Actions>
                        <Button onClick={() => props.onCancel()}>Cancel</Button>
                        <Button type="submit" primary disabled={starting() || registration.loading}>Sign in</Button>
                    </Actions>
                </Match>
            </Switch>
        </form>
    )
}
