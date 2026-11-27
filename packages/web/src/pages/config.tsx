import { createSignal, For, Show } from 'solid-js'
import { request } from '../api/client'
import { listPlugins } from '../api/plugins'
import { createList } from '../api/resource'
import type { Plugin } from '../api/types'
import { Button } from '../components/button'
import { Notice } from '../components/form'
import layout from '../components/layout.module.css'
import { EmptyState, Page } from '../components/page'
import { StatusBadge } from '../components/status-badge'
import { PluginView } from '../plugins/plugin-view'

/** What a plugin contributes, as words for its card */
function provides(plugin: Plugin): string[] {
    return [
        plugin.builtin ? "Built in" : null,
        plugin.source ? "Source" : null,
        plugin.target ? "Target" : null
    ].filter(it => it !== null)
}

/**
 * Config page: the installed plugins and, for each one that brings a settings view, that view.
 *
 * The application has no settings of its own here. Features such as exclusion rules are
 * implemented by plugins, and each plugin brings the view that configures it.
 */
export function ConfigPage() {
    const plugins = createList(listPlugins)
    /** Name of the plugin whose settings view is open, if any */
    const [ open, setOpen ] = createSignal<string | null>(null)

    return (
        <Page title="Config">
            <p>Installed plugins and the settings they provide, such as exclusion rules.</p>

            <Show when={plugins.error()}>
                {message => <Notice tone="error">{message()}</Notice>}
            </Show>

            <Show
                when={plugins.items().length > 0}
                fallback={(
                    <Show when={plugins.loaded()}>
                        <EmptyState>No plugins are installed.</EmptyState>
                    </Show>
                )}
            >
                <ul class={layout["list"]}>
                    <For each={plugins.items()}>
                        {plugin => (
                            <li class={layout["card"]}>
                                <div class={layout["cardHeader"]}>
                                    <h2 class={layout["cardTitle"]}>{plugin.name}</h2>
                                    <div class={layout["row"]}>
                                        <For each={provides(plugin)}>
                                            {word => <StatusBadge tone="neutral">{word}</StatusBadge>}
                                        </For>
                                    </div>
                                </div>
                                <p class={layout["muted"]}>
                                    Version {plugin.version}
                                    <Show when={plugin.author.length > 0}> · {plugin.author.join(", ")}</Show>
                                </p>
                                <Show when={plugin.webEntry} fallback={<p class={layout["muted"]}>No settings.</p>}>
                                    {webEntry => (
                                        <Show
                                            when={open() === plugin.name}
                                            fallback={(
                                                <div class={layout["row"]}>
                                                    <Button onClick={() => setOpen(plugin.name)}>Settings</Button>
                                                </div>
                                            )}
                                        >
                                            <PluginView
                                                webEntry={webEntry()}
                                                host={{
                                                    kind: "plugin",
                                                    mode: "settings",
                                                    instance: null,
                                                    request,
                                                    onDone: () => setOpen(null),
                                                    onCancel: () => setOpen(null)
                                                }}
                                            />
                                        </Show>
                                    )}
                                </Show>
                            </li>
                        )}
                    </For>
                </ul>
            </Show>
        </Page>
    )
}
