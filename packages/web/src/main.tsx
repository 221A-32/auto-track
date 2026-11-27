import { render } from 'solid-js/web'
import { App } from './app'
import { exposeRuntime } from './plugins/runtime'
import { followSystemTheme } from './styles/theme'
import './styles/global.css'

followSystemTheme()
exposeRuntime()

const root = document.getElementById("root")
if (!root) {
    throw new Error("index.html has no #root element")
}

render(() => <App />, root)
