import { createResource, Match, Show, Switch } from 'solid-js'
import { Dynamic } from 'solid-js/web'
import { EmptyState } from '../components/page'
import { loadPluginView, type PluginHost } from './host'

/** Props of {@link PluginView} */
export interface PluginViewProps {
    /** URL of the web entry point of the plugin whose view is shown */
    webEntry: string
    /** Services and callbacks handed to the view */
    host: PluginHost
}

/**
 * Config view of a plugin, fetched from the server on demand.
 *
 * Shows a loading line while the view is fetched and an error line if it cannot be loaded.
 * The view is a Solid component of the plugin running on the application's runtime, so it is
 * disposed with this component and replaced when `webEntry` changes.
 */
export function PluginView(props: PluginViewProps) {
    const [ view ] = createResource(() => props.webEntry, loadPluginView)

    return (
        <Switch>
            <Match when={view.loading}>
                <EmptyState>Loading…</EmptyState>
            </Match>
            <Match when={view.error}>
                <EmptyState>This form could not be loaded. Close it and try again.</EmptyState>
            </Match>
            <Match when={view()}>
                {loaded => (
                    <Show when={loaded().default} keyed>
                        {component => <Dynamic component={component} host={props.host} />}
                    </Show>
                )}
            </Match>
        </Switch>
    )
}
