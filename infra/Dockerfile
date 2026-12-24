# syntax=docker/dockerfile:1

# Stage 1: Build @bug-smasher/shared and @bug-smasher/api with full TypeScript toolchain
FROM node:24-slim AS builder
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
FROM node:24-slim AS runner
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

CMD ["node", "apps/backend/dist/index.js"]
