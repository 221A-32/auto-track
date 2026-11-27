# syntax=docker/dockerfile:1

ARG NODE_VERSION=26

# --- build: runs once on the builder's own architecture, since its output is plain JavaScript
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-trixie-slim AS build
WORKDIR /src

# Node no longer ships corepack; keep in sync with "packageManager" in package.json
RUN npm install --global pnpm@10.15.1

# Dependencies only change with the lockfile, so they get a layer of their own
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,target=/pnpm-store pnpm fetch --store-dir /pnpm-store

COPY . .
RUN --mount=type=cache,target=/pnpm-store pnpm install --offline --frozen-lockfile --store-dir /pnpm-store
RUN pnpm :server:prisma:g && pnpm build

# Lay out /out the way the runtime image expects it (source maps are left out)
RUN set -eu; \
    mkdir -p /out/static /out/plugins; \
    cp packages/server/dist/server.bundle.mjs /out/; \
    cp -r packages/web/dist/. /out/static/; \
    cp -r packages/server/prisma /out/prisma; \
    cp docker/prisma.config.mjs docker/entrypoint.sh /out/; \
    for dir in plugins/*/; do \
        name="$(basename "$dir")"; \
        mkdir -p "/out/plugins/$name"; \
        cp "$dir/package.json" "/out/plugins/$name/"; \
        cp -r "$dir/dist" "/out/plugins/$name/"; \
        if [ -d "$dir/web" ]; then cp -r "$dir/web" "/out/plugins/$name/"; fi; \
    done; \
    find /out -name '*.map' -delete; \
    # The runtime image installs the same Prisma CLI the migrations were written with
    node -p "require('./packages/server/node_modules/prisma/package.json').version" > /prisma-version

# --- runtime
FROM node:${NODE_VERSION}-trixie-slim
WORKDIR /app

# The server bundle has no dependencies; the Prisma CLI is only here to apply migrations.
# Its schema engine needs OpenSSL, and is downloaded by an install script: recent npm only
# runs those listed in "allowScripts". The final `ls` fails the build if the engine is
# missing, because the container user could not download it at run time
RUN --mount=from=build,source=/prisma-version,target=/tmp/prisma-version \
    apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && echo '{"private":true,"allowScripts":{"prisma":true,"@prisma/engines":true}}' > package.json \
    && npm install --no-save --no-audit --no-fund "prisma@$(cat /tmp/prisma-version)" \
    && npm cache clean --force \
    && ls node_modules/@prisma/engines/schema-engine-*

COPY --from=build /out/ ./

# CHECKPOINT_DISABLE stops the Prisma CLI from phoning home for update checks
ENV NODE_ENV=production \
    CHECKPOINT_DISABLE=1 \
    AUTO_TRACK_LISTEN_ADDRESS=0.0.0.0 \
    AUTO_TRACK_PORT=8080 \
    AUTO_TRACK_PLUGIN_DIR=/app/plugins \
    AUTO_TRACK_FRONTEND_DIR=/app/static

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.AUTO_TRACK_PORT}/api/v1/health`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["/app/entrypoint.sh"]
