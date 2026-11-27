import { sourcesApi } from '../api/providers'
import { providerPage } from './providers'

/**
 * Sources page: connected platform accounts, with adding, editing, refreshing and removing.
 */
export const SourcesPage = providerPage(sourcesApi, {
    title: "Sources",
    noun: "source",
    pluginLabel: "Platform",
    runLabel: "Refresh",
    runStarted: "Refresh started. Its result appears under Recent runs on the Overview page.",
    removeNote: "Items already fetched from it stay in AutoTrack. Tasks already created in your task lists are kept."
})
