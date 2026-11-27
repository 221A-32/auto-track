import 'dotenv/config'
import { defineConfig } from 'prisma/config'

// Only the migrate commands need a database. `prisma generate` and `prisma format`
// must keep working without DATABASE_URL, e.g. while building the Docker image
const url = process.env["DATABASE_URL"]

export default defineConfig({
    schema: "prisma/",
    migrations: {
        path: "prisma/migrations"
    },
    ...(url ? { datasource: { url } } : {})
})
