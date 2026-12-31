# syntax=docker/dockerfile:1
#
# The supported Core deployment shape (docs/DEPLOYMENT.md): one
# container that runs `node dist/serve.js` against a mounted data directory.
#
#   docker build -t thebe-core:0.2.1 .
#   docker run --rm -p 127.0.0.1:8787:8787 \
#     -e THEBE_TOKEN=... -e THEBE_ALLOWED_HOSTS=... \
#     -v "$PWD/data:/data" -v /path/to/workspace:/workspace \
#     thebe-core:0.2.1
#
# deploy/docker-compose.yml wraps this with the data, workspace, and hardening
# defaults.
#
# Size/build notes:
# - Dependencies are installed once. The prune to production (and the removal of
#   build-only files under node_modules) happens in the build stage, before the
#   copy: deleting files in a later image layer only adds whiteouts, it does not
#   reclaim the bytes from the layer that held them.
# - The npm cache is mounted as a BuildKit cache, so it never lands in a layer.

# Pinned base: exact Node patch plus the multi-arch manifest-list digest, so the
# image is reproducible. Bump NODE_IMAGE (and this digest) to update Node.
ARG NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsdown.config.ts ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY src ./src
COPY .thebe/skills ./.thebe/skills
COPY web ./web
# Build, drop dev dependencies, and strip files the running process never reads:
# sourcemaps, type declarations, TypeScript sources (the pi runtime rewrites
# `.ts` imports to `.js` when loaded from built output) and tool caches. Markdown
# is KEPT: pi-coding-agent reads `docs/*.md` at runtime for auth guidance.
RUN npm run build \
  && npm prune --omit=dev --no-audit --no-fund \
  && find node_modules -type f \( \
       -name '*.map' \
       -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \
       -o \( -name '*.ts' ! -name '*.d.ts' \) \
     \) -delete \
  && rm -rf node_modules/.vite node_modules/.cache /root/.npm

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Runtime dependencies only. pi-ai ships inside the pi-coding-agent package and
# is resolved from there.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --chmod=0644 package.json ./
COPY --chmod=0755 scripts/smoke.mjs scripts/smoke-notifications.mjs scripts/smoke-inspection-incidents.mjs scripts/check-pi-resolution.mjs ./scripts/
COPY --chmod=0644 scripts/episode-repair/*.py ./scripts/episode-repair/
COPY --chmod=0644 scripts/openlist-mcp-gateway.mjs ./scripts/
COPY --chmod=0644 scripts/media-stdio.mjs scripts/cue-mcp.mjs scripts/mediary-mcp.mjs scripts/mediary-operations.mjs scripts/mediary-library.mjs scripts/mediary-movie.mjs ./scripts/
ARG VCS_REF=unknown
LABEL org.opencontainers.image.revision=$VCS_REF
RUN printf '%s\n' "$VCS_REF" > /app/REVISION \
  && mkdir -p /data/config /data/agent /data/store /data/outputs /data/home /workspace \
  && chmod 0755 /app/scripts/episode-repair \
  && chown -R node:node /data /workspace
USER node
RUN for module in server discovery repair library quark subtitles; do \
      test -r "/app/scripts/episode-repair/$module.py" || exit 1; \
    done
ENV HOME=/data/home \
    THEBE_HOST=0.0.0.0 \
    THEBE_PORT=8787 \
    THEBE_CONFIG_DIR=/data/config \
    THEBE_AGENT_DIR=/data/agent \
    THEBE_AGENT_STORE_DIR=/data/store \
    THEBE_WORKSPACE_DIR=/workspace \
    THEBE_OUTPUT_DIR=/data/outputs
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "const fs=require('fs');const p=(process.env.THEBE_CONFIG_DIR||'/data/config')+'/token';const t=process.env.THEBE_TOKEN||(fs.existsSync(p)?fs.readFileSync(p,'utf8').trim():'');fetch('http://127.0.0.1:'+(process.env.THEBE_PORT||8787)+'/v1/health',{headers:{'X-Thebe-Token':t}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/serve.js"]
