import { createResource, createSignal, type Accessor } from 'solid-js'
import { errorMessage } from './client'

/** A list loaded from the server, with what a page needs to show it */
export interface ListResource<T> {
    /** The items of the last successful load; empty before the first one */
    items: Accessor<T[]>
    /** Whether a load has succeeded yet, to tell "nothing there" from "not loaded" */
    loaded: Accessor<boolean>
    /** Why the last load failed, as a line for the user, or null if it succeeded */
    error: Accessor<string | null>
    /** Load again, keeping the current items until the new ones arrive */
    refetch: () => void
}

/**
 * Load a list from the server and keep it for a component.
 *
 * A failed load keeps the previous items and sets `error` instead of throwing, so a page
 * stays usable when the server is briefly unreachable.
 *
 * @param fetcher loads the list; called again whenever `source` changes
 * @param source reactive input of `fetcher`, e.g. the filters of a table
 * @returns the list and its load state
 */
export function createList<T, S = true>(fetcher: (source: S) => Promise<T[]>, source?: Accessor<S>): ListResource<T> {
    const [ error, setError ] = createSignal<string | null>(null)
    const [ loaded, setLoaded ] = createSignal(false)

    const [ data, { refetch } ] = createResource(source ?? (() => true as S), async (input: S, info): Promise<T[]> => {
        try {
            const items = await fetcher(input)
            setError(null)
            setLoaded(true)
            return items
        } catch (e) {
            setError(errorMessage(e))
            return info.value ?? []
        }
    })

    return {
        items: () => data.latest ?? [],
        loaded,
        error,
        refetch: () => void refetch()
    }
}
