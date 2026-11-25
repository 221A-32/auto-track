FROM mcr.microsoft.com/devcontainers/base:trixie

# PostgreSQL runs inside the dev container: wslc has no compose, so there is no separate db service
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql \
    && rm -rf /var/lib/apt/lists/*
