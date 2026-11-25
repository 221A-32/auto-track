FROM mcr.microsoft.com/devcontainers/base:trixie

# PostgreSQL runs inside the dev container: wslc has no compose, so there is no separate db service
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql \
    && rm -rf /var/lib/apt/lists/*

# Mount points for the optional Claude Code / Codex state volumes (see devcontainer.json).
# Pre-created so that the volumes start out owned by the dev user
RUN install -d -o vscode -g vscode /home/vscode/.claude /home/vscode/.codex
