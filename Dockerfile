# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM deps AS node-build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build:node

FROM deps AS web-build
COPY tsconfig.json next.config.ts postcss.config.mjs components.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY --chown=node:node drizzle ./drizzle
COPY --from=node-build --chown=node:node /app/dist/migrate-cli.mjs ./migrate.mjs

FROM runtime AS worker
COPY --from=node-build --chown=node:node /app/dist/main.mjs ./worker.mjs
USER node
CMD ["sh", "-c", "node migrate.mjs && exec node worker.mjs"]

FROM runtime AS web
COPY --from=web-build --chown=node:node /app/.next/standalone ./
COPY --from=web-build --chown=node:node /app/.next/static ./.next/static
ENV HOSTNAME=0.0.0.0 PORT=3000
USER node
EXPOSE 3000
CMD ["sh", "-c", "node migrate.mjs && exec node server.js"]
