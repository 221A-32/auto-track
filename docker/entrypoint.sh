#!/bin/sh
# Entry point of the container image: bring the database up to date, then start the server.
# Arguments are passed on to the server, e.g. `-c /config/config.json`
set -eu

# Set AUTO_TRACK_MIGRATE=false to manage the database schema yourself
if [ "${AUTO_TRACK_MIGRATE:-true}" = "true" ]; then
    if [ -z "${DATABASE_URL:-}" ]; then
        echo "DATABASE_URL is not set. Set it to the PostgreSQL connection URL," >&2
        echo "or set AUTO_TRACK_MIGRATE=false and configure the database in a config file." >&2
        exit 1
    fi

    ./node_modules/.bin/prisma migrate deploy
fi

# exec, so that the server is PID 1 and receives SIGTERM for its graceful shutdown
exec node server.bundle.mjs "$@"
