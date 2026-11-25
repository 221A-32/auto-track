#!/usr/bin/env bash
# Runs once after the dev container is created
set -euo pipefail

# Volumes may be created root-owned; hand them to the dev user before anything writes to them
sudo chown "$(id -u):$(id -g)" /pnpm-store
# In the host-agent-state config these are host directories, where chown may not be permitted
sudo chown "$(id -u):$(id -g)" "$HOME/.claude" "$HOME/.codex" 2>/dev/null || true
pnpm config set store-dir /pnpm-store
pnpm install

# Development-only database, matching DATABASE_URL in devcontainer.json.
# The dev user may only sudo to root, hence runuser instead of `sudo -u postgres`
sudo service postgresql start
sudo runuser -u postgres -- psql -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'autotrack') THEN
        CREATE ROLE autotrack LOGIN PASSWORD 'autotrack';
    END IF;
END
$$;
SQL
sudo runuser -u postgres -- psql -tc "SELECT 1 FROM pg_database WHERE datname = 'autotrack'" | grep -q 1 \
    || sudo runuser -u postgres -- createdb -O autotrack autotrack
