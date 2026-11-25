import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        // Tests live in test/, mirroring the layout of src/
        include: [ "tests/**/*.test.ts" ],
        environment: "node"
    }
})
