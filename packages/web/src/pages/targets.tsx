import { targetsApi } from '../api/providers'
import { providerPage } from './providers'

/**
 * Targets page: connected task lists, with adding, editing, retrying and removing.
 */
export const TargetsPage = providerPage(targetsApi, {
    title: "Targets",
    noun: "target",
    pluginLabel: "Service",
    runLabel: "Retry",
    runStarted: "Publishing again. The result appears under Recent runs on the Overview page.",
    removeNote: "Tasks already created in it are kept but will no longer be updated."
})
