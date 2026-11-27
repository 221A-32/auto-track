import { defineConfig } from 'prisma/config'

// Prisma config of the container image, used by entrypoint.sh to apply migrations.
// Unlike packages/server/prisma.config.mjs it does not read .env: the container gets its environment from the runtime
export default defineConfig({
    schema: "prisma/",
    migrations: {
        path: "prisma/migrations"
    },
    datasource: {
        url: process.env["DATABASE_URL"]
    }
})
