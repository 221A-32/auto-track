import { createMemo, createSignal, For, Match, Show, Switch, untrack, type Component } from 'solid-js'
import { errorMessage, request } from '../api/client'
import { listPlugins } from '../api/plugins'
import type { ProviderApi } from '../api/providers'
import { createList } from '../api/resource'
import { listRuns } from '../api/runs'
import { listTasks } from '../api/tasks'
import type { Plugin, ProviderInstance, TargetRunResult } from '../api/types'
import { Button } from '../components/button'
import { Dialog, DialogActions } from '../components/dialog'
import { controlClass, Field, formClass, Notice } from '../components/form'
import { formatDateTime, plural } from '../components/format'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'
import { StatusBadge } from '../components/status-badge'
import type { PluginHost } from '../plugins/host'
import { PluginView } from '../plugins/plugin-view'

/** Wording of a provider page, which differs between sources and targets */
export interface ProviderPageWords {
    /** Page title, e.g. "Sources" */
    title: string
    /** One instance in a sentence, e.g. "source" */
    noun: string
    /** Label of the plugin select, e.g. "Platform" */
    pluginLabel: string
    /** Label of the button that starts a run for one instance, e.g. "Refresh" */
    runLabel: string
    /** Shown after such a run started */
    runStarted: string
    /** Second sentence of the removal confirmation, after "Remove {label}?" */
    removeNote: string
}

/** Which dialog is open, if any */
type OpenDialog
    = { type: "add" }
        | { type: "edit"; instance: ProviderInstance }
        | { type: "destination"; instance: ProviderInstance; webEntry: string }
        | { type: "remove"; instance: ProviderInstance }

/** Parses the settings typed into the generic form; the server only accepts a JSON object */
function parseConfig(text: string): Record<string, unknown> | null {
    try {
        const parsed: unknown = JSON.parse(text)
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
    } catch {
        return null
    }
}

/**
 * Build the page that manages sources or targets. Both pages work the same way and differ
 * only in the API they call and their wording.
 *
 * @param api calls for the kind of instance the page manages
 * @param words wording of the page
 * @returns the page component
 */
export function providerPage(api: ProviderApi, words: ProviderPageWords): Component {
    /**
     * Form to add an instance, or to change the settings of `instance`.
     *
     * A plugin that serves a view renders the fields itself. For one that does not, a generic
     * form takes the settings as JSON, so that such a plugin can still be used.
     */
    function InstanceDialog(props: {
        plugins: Plugin[]
        instance: ProviderInstance | null
        onDone: () => void
        onCancel: () => void
    }) {
        // The dialog is created anew each time it opens, so its props only give initial values
        const editing = untrack(() => props.instance)
        const [ chosen, setPluginId ] = createSignal(editing?.pluginId ?? "")
        // Until the user picks one, the first plugin is selected, also if the list arrives late
        const pluginId = () => chosen() || props.plugins[0]?.name || ""
        const [ label, setLabel ] = createSignal(editing?.label ?? "")
        const [ config, setConfig ] = createSignal("")
        const [ error, setError ] = createSignal<string | null>(null)
        const [ saving, setSaving ] = createSignal(false)

        const plugin = createMemo(() => props.plugins.find(it => it.name === pluginId()))
        const host = (): PluginHost => ({
            kind: api.kind,
            mode: editing ? "updateCredentials" : "add",
            instance: editing ? { id: editing.id, label: editing.label, summary: editing.summary } : null,
            request,
            onDone: props.onDone,
            onCancel: props.onCancel
        })

        const submit = async (e: SubmitEvent) => {
            e.preventDefault()

            // When editing, an empty settings box keeps the saved settings
            const parsed = editing && config().trim() === "" ? undefined : parseConfig(config())
            if (parsed === null) {
                setError("Settings must be a JSON object, such as {\"url\": \"https://example.org\"}.")
                return
            }

            setSaving(true)
            try {
                if (editing) {
                    await api.update(editing.id, { label: label().trim(), ...(parsed ? { config: parsed } : {}) })
                } else {
                    await api.add({ pluginId: pluginId(), label: label().trim(), enabled: true, config: parsed ?? {} })
                }
                props.onDone()
            } catch (err) {
                setError(errorMessage(err))
            } finally {
                setSaving(false)
            }
        }

        return (
            <Dialog title={editing ? `Edit ${editing.label}` : `Add ${words.noun}`} onClose={() => props.onCancel()}>
                <Switch>
                    <Match when={!editing && props.plugins.length === 0}>
                        <p>No installed plugin provides {words.noun}s. Install one and restart the server.</p>
                        <DialogActions>
                            <Button onClick={() => props.onCancel()}>Close</Button>
                        </DialogActions>
                    </Match>
                    <Match when={true}>
                        <Show when={!editing}>
                            <Field label={words.pluginLabel}>
                                <select class={controlClass} value={pluginId()} onChange={e => setPluginId(e.currentTarget.value)}>
                                    <For each={props.plugins}>
                                        {it => <option value={it.name}>{it.name}</option>}
                                    </For>
                                </select>
                            </Field>
                        </Show>
                        <Show
                            when={plugin()?.webEntry}
                            fallback={(
                                <form class={formClass} onSubmit={e => void submit(e)}>
                                    <Field label="Label">
                                        <input
                                            class={controlClass}
                                            value={label()}
                                            onInput={e => setLabel(e.currentTarget.value)}
                                            maxLength={100}
                                            required
                                        />
                                    </Field>
                                    <Field
                                        label="Settings (JSON)"
                                        hint={editing
                                            ? "Saved settings are never shown. Leave this empty to keep them."
                                            : "Connection settings as the plugin expects them. They are not shown again after saving."}
                                    >
                                        <textarea
                                            class={controlClass}
                                            value={config()}
                                            onInput={e => setConfig(e.currentTarget.value)}
                                            spellcheck={false}
                                            autocomplete="off"
                                            required={!editing}
                                        />
                                    </Field>
                                    <Show when={error()}>
                                        {message => <Notice tone="error">{message()}</Notice>}
                                    </Show>
                                    <DialogActions>
                                        <Button onClick={() => props.onCancel()}>Cancel</Button>
                                        <Button type="submit" variant="primary" disabled={saving()}>
                                            {editing ? "Save" : "Connect"}
                                        </Button>
                                    </DialogActions>
                                </form>
                            )}
                        >
                            {webEntry => <PluginView webEntry={webEntry()} host={host()} />}
                        </Show>
                    </Match>
                </Switch>
            </Dialog>
        )
    }

    return function ProviderPage() {
        const instances = createList(api.list)
        const plugins = createList(listPlugins)
        const [ dialog, setDialog ] = createSignal<OpenDialog | null>(null)
        const [ notice, setNotice ] = createSignal<{ tone: "error" | "info"; text: string } | null>(null)
        /** Id of the instance an action is in flight for, so its buttons can be disabled */
        const [ busy, setBusy ] = createSignal<string | null>(null)

        const providing = createMemo(() => plugins.items().filter(it => it[api.kind]))

        // What a card tells beyond the instance itself: a source how many items it has,
        // a target how the last run that published to it went
        const tasks = createList(() => api.kind === "source" ? listTasks() : Promise.resolve([]))
        const runs = createList(() => api.kind === "target" ? listRuns() : Promise.resolve([]))

        const itemCount = (instance: ProviderInstance) => tasks.items().filter(it => it.sourceId === instance.id).length
        /** The result of the newest finished run that published to the target; none after a restart */
        const lastResult = (instance: ProviderInstance): TargetRunResult | undefined => {
            for (const run of runs.items()) {
                const result = run.result?.targetResults.find(it => it.targetId === instance.id)
                if (result) {
                    return result
                }
            }

            return undefined
        }
        /** The view of the plugin of a target, if it brings one that could pick another list */
        const destinationView = (instance: ProviderInstance) => {
            return api.kind === "target" ? plugins.items().find(it => it.name === instance.pluginId)?.webEntry ?? null : null
        }

        /** Runs an action on one instance, then reloads the list and reports the outcome */
        const act = async (instance: ProviderInstance, action: () => Promise<unknown>, done?: string) => {
            setBusy(instance.id)
            setNotice(null)
            try {
                await action()
                if (done) {
                    setNotice({ tone: "info", text: done })
                }
            } catch (e) {
                setNotice({ tone: "error", text: errorMessage(e) })
            } finally {
                setBusy(null)
                instances.refetch()
                tasks.refetch()
                runs.refetch()
            }
        }

        const closeAndReload = () => {
            setDialog(null)
            instances.refetch()
        }

        return (
            <Page
                title={words.title}
                actions={<Button variant="primary" onClick={() => setDialog({ type: "add" })}>Add {words.noun}</Button>}
            >
                <Show when={instances.error()}>
                    {message => <Notice tone="error">{message()}</Notice>}
                </Show>
                <Show when={notice()}>
                    {it => <Notice tone={it().tone}>{it().text}</Notice>}
                </Show>

                <Show
                    when={instances.items().length > 0}
                    fallback={(
                        <Show when={instances.loaded()}>
                            <EmptyState>No {words.noun}s yet.</EmptyState>
                        </Show>
                    )}
                >
                    <ul class={layout["list"]}>
                        <For each={instances.items()}>
                            {instance => (
                                <li class={layout["card"]}>
                                    <div class={layout["cardHeader"]}>
                                        <h2 class={layout["cardTitle"]}>{instance.label}</h2>
                                        <div class={layout["row"]}>
                                            <label class={layout["switch"]}>
                                                <input
                                                    type="checkbox"
                                                    role="switch"
                                                    checked={instance.enabled}
                                                    disabled={busy() === instance.id}
                                                    onChange={e => void act(instance, () => api.update(instance.id, { enabled: e.currentTarget.checked }))}
                                                />
                                                Enabled
                                            </label>
                                            <Switch>
                                                <Match when={!instance.enabled}>
                                                    <StatusBadge tone="neutral">Disabled</StatusBadge>
                                                </Match>
                                                <Match when={!instance.active}>
                                                    <StatusBadge tone="error">Error</StatusBadge>
                                                </Match>
                                                <Match when={instance.status === "EXPIRED"}>
                                                    <StatusBadge tone="error">Expired</StatusBadge>
                                                </Match>
                                                <Match when={instance.status === "STALE"}>
                                                    <StatusBadge tone="warn">Stale</StatusBadge>
                                                </Match>
                                                <Match when={instance.status === "SIGN_IN_REQUIRED"}>
                                                    <StatusBadge tone="error">Sign-in required</StatusBadge>
                                                </Match>
                                                <Match when={instance.status === "ERROR"}>
                                                    <StatusBadge tone="error">Error</StatusBadge>
                                                </Match>
                                                <Match when={true}>
                                                    <StatusBadge tone="ok">OK</StatusBadge>
                                                </Match>
                                            </Switch>
                                        </div>
                                    </div>
                                    <p class={layout["muted"]}>
                                        <Show when={instance.summary} fallback={instance.pluginId}>
                                            {summary => <>{summary()} · {instance.pluginId}</>}
                                        </Show>
                                    </p>
                                    <Show when={api.kind === "source" && instance.active}>
                                        <p class={layout["muted"]}>
                                            <Show when={instance.lastSuccessAt} fallback="Not fetched yet">
                                                {at => <>Last successful fetch {formatDateTime(at())}</>}
                                            </Show>
                                            <Show when={tasks.loaded()}> · {plural(itemCount(instance), "item")}</Show>
                                        </p>
                                    </Show>
                                    <Show when={lastResult(instance)}>
                                        {result => (
                                            <p class={layout["muted"]}>
                                                Last run: {result().created} created · {result().updated} updated · {result().failed} failed
                                                <Show when={result().removed > 0}> · {result().removed} removed in the list</Show>
                                            </p>
                                        )}
                                    </Show>
                                    <Show when={api.kind === "target" && instance.active && instance.lastError}>
                                        {message => (
                                            <p>
                                                {message()}
                                                <Show when={instance.status === "ERROR"}>
                                                    {" "}{words.runLabel} to try again; the Items page tells which and why.
                                                </Show>
                                            </p>
                                        )}
                                    </Show>
                                    <Show when={api.kind === "source" && instance.active && instance.lastError}>
                                        {message => <p>{message()}</p>}
                                    </Show>
                                    <Show when={instance.enabled && !instance.active}>
                                        <p>
                                            This {words.noun} could not be set up from its saved settings, or its
                                            plugin is not installed. Edit it to enter the settings again.
                                        </p>
                                    </Show>
                                    <div class={layout["row"]}>
                                        <Button
                                            disabled={!instance.active || busy() === instance.id}
                                            onClick={() => void act(instance, () => api.run(instance.id), words.runStarted)}
                                        >
                                            {words.runLabel}
                                        </Button>
                                        <Show when={destinationView(instance)}>
                                            {webEntry => (
                                                <Button onClick={() => setDialog({ type: "destination", instance, webEntry: webEntry() })}>
                                                    Change list
                                                </Button>
                                            )}
                                        </Show>
                                        <Button onClick={() => setDialog({ type: "edit", instance })}>Edit</Button>
                                        <Button variant="danger" onClick={() => setDialog({ type: "remove", instance })}>Remove</Button>
                                    </div>
                                </li>
                            )}
                        </For>
                    </ul>
                </Show>

                <Switch>
                    <Match when={dialog()?.type === "add"}>
                        <InstanceDialog plugins={providing()} instance={null} onDone={closeAndReload} onCancel={() => setDialog(null)} />
                    </Match>
                    <Match when={((it = dialog()) => it?.type === "edit" && it.instance)()}>
                        {instance => (
                            <InstanceDialog plugins={plugins.items()} instance={instance()} onDone={closeAndReload} onCancel={() => setDialog(null)} />
                        )}
                    </Match>
                    <Match when={((it = dialog()) => it?.type === "destination" && it)()}>
                        {open => (
                            <Dialog title={`Change the list of ${open().instance.label}`} onClose={() => setDialog(null)}>
                                <PluginView
                                    webEntry={open().webEntry}
                                    host={{
                                        kind: api.kind,
                                        mode: "changeDestination",
                                        instance: { id: open().instance.id, label: open().instance.label, summary: open().instance.summary },
                                        request,
                                        onDone: closeAndReload,
                                        onCancel: () => setDialog(null)
                                    }}
                                />
                            </Dialog>
                        )}
                    </Match>
                    <Match when={((it = dialog()) => it?.type === "remove" && it.instance)()}>
                        {instance => (
                            <Dialog title={`Remove ${instance().label}?`} onClose={() => setDialog(null)}>
                                <p>{words.removeNote}</p>
                                <DialogActions>
                                    <Button onClick={() => setDialog(null)}>Cancel</Button>
                                    <Button
                                        variant="danger"
                                        onClick={() => {
                                            const target = instance()
                                            setDialog(null)
                                            void act(target, () => api.remove(target.id))
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </DialogActions>
                            </Dialog>
                        )}
                    </Match>
                </Switch>
            </Page>
        )
    }
}
