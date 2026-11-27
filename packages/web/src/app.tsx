import { HashRouter, Route } from '@solidjs/router'
import { Shell } from './layout/shell'
import { ConfigPage } from './pages/config'
import { CoursesPage } from './pages/courses'
import { ItemsPage } from './pages/items'
import { NotFoundPage } from './pages/not-found'
import { OverviewPage } from './pages/overview'
import { SourcesPage } from './pages/sources'
import { TargetsPage } from './pages/targets'

/**
 * Root of the application: the page shell and one route per page.
 *
 * Hash routing is used because the server only serves static files and has no fallback
 * to `index.html` for unknown paths.
 */
export function App() {
    return (
        <HashRouter root={Shell}>
            <Route path="/" component={OverviewPage} />
            <Route path="/sources" component={SourcesPage} />
            <Route path="/targets" component={TargetsPage} />
            <Route path="/config" component={ConfigPage} />
            <Route path="/items" component={ItemsPage} />
            <Route path="/courses" component={CoursesPage} />
            <Route path="*" component={NotFoundPage} />
        </HashRouter>
    )
}
