# Vibe Atlas as a container. Build from the project root:
#   docker build -f infra/docker/Dockerfile -t vibe-atlas .
#
# Run as a stdio MCP server over a read-only mount of the project to map:
#   docker run -i --rm -v "$PWD:/workspace:ro" vibe-atlas
#
# Print a summary instead:
#   docker run --rm -v "$PWD:/workspace:ro" vibe-atlas scan /workspace

FROM oven/bun:1.3 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN bun install --frozen-lockfile
COPY backend backend
COPY frontend frontend
RUN bun run build

FROM node:22-slim
# git supplies the file list, churn and uncommitted-change data. The mounted repository is
# owned by another user, so mark it safe or git refuses to read it.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git \
  && rm -rf /var/lib/apt/lists/* \
  && git config --system --add safe.directory '*'
COPY --from=build /app/backend/dist /opt/vibe-atlas
USER node
WORKDIR /workspace
ENV VIBE_ATLAS_ROOT=/workspace VIBE_ATLAS_NO_COMPANION=1
ENTRYPOINT ["node", "/opt/vibe-atlas/index.js"]
CMD ["--stdio"]
