import { A } from '@solidjs/router'
import { EmptyState, Page } from '../components/page'

/**
 * Not found page: shown for any path that is not a page.
 */
export function NotFoundPage() {
    return (
        <Page title="Page not found">
            <EmptyState>
                This page does not exist. Go to the <A href="/">overview</A>.
            </EmptyState>
        </Page>
    )
}
