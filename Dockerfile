FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
# better-sqlite3 and esbuild ship Linux binaries in their npm packages.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=2567 DATABASE_PATH=/app/data/redstone-bus.sqlite
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
COPY scripts ./scripts
COPY examples ./examples
COPY src ./src
COPY migrations ./migrations
RUN install -d -o node -g node /app/data
USER node
EXPOSE 2567
CMD ["node", "--import", "tsx", "server/index.ts"]
