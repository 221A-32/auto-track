import { pluginViewConfig } from '@auto-track/web/plugin-build'

// The server side is bundled by build.mjs; this builds the view under web/
export default pluginViewConfig({ entry: "web/index.tsx", outDir: "dist/web" })
