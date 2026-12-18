# Build from the repository root:  docker build -f apps/api/Dockerfile -t ega-api .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile --filter @ega/api...
COPY apps/api apps/api
COPY packages/db packages/db
RUN pnpm --filter @ega/api build && pnpm --filter @ega/api deploy --prod --legacy /out

FROM node:22-bookworm-slim
ENV NODE_ENV=production
# Same layout as the repository, so the API finds packages/db/migrations.
WORKDIR /srv/apps/api
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/packages/db/migrations /srv/packages/db/migrations
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]
