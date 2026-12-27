# syntax=docker/dockerfile:1

# Stage 1: Build @bug-smasher/shared and @bug-smasher/api with full TypeScript toolchain
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/web-sdk/package.json packages/web-sdk/package.json
COPY packages/mcp-stdio/package.json packages/mcp-stdio/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json

RUN npm ci --workspace=@bug-smasher/shared --workspace=@bug-smasher/api --include-workspace-root

COPY packages/shared packages/shared
COPY apps/backend apps/backend

RUN npm run build --workspace=@bug-smasher/shared \
  && npm run build --workspace=@bug-smasher/api

# Stage 2: Minimal production runtime with devDependencies pruned and non-root user
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/web-sdk/package.json packages/web-sdk/package.json
COPY packages/mcp-stdio/package.json packages/mcp-stdio/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json

RUN npm ci --omit=dev --workspace=@bug-smasher/shared --workspace=@bug-smasher/api --ignore-scripts \
  && npm cache clean --force

COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/backend/dist ./apps/backend/dist

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '8080') + '/api/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "apps/backend/dist/index.js"]
