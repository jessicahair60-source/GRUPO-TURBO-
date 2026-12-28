FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY artifacts/api-server/package.json artifacts/api-server/
COPY lib/db/package.json lib/db/
COPY lib/api-zod/package.json lib/api-zod/
RUN pnpm install --frozen-lockfile --filter @workspace/api-server...
COPY . .
RUN pnpm --filter @workspace/api-server run build
FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN corepack enable && groupadd -r app && useradd -r -g app app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY artifacts/api-server/package.json artifacts/api-server/
COPY lib/db/package.json lib/db/
COPY lib/api-zod/package.json lib/api-zod/
RUN pnpm install --frozen-lockfile --prod --filter @workspace/api-server...
COPY --from=build /app/artifacts/api-server/dist artifacts/api-server/dist
COPY artifacts/api-server/public artifacts/api-server/public
COPY artifacts/api-server/src/views artifacts/api-server/src/views
RUN mkdir -p artifacts/api-server/uploads artifacts/api-server/whatsapp-sessions artifacts/api-server/sessions-store && chown -R app:app /app
USER app
WORKDIR /app/artifacts/api-server
EXPOSE 3100
CMD ["node", "--enable-source-maps", "./dist/index.mjs"]
