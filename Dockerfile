# Lookout hub web app. Runs on any Docker host; see docker-compose.yml for MediaMTX and Caddy alongside it.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production LOG_PRETTY=0 DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY public ./public
# Only the path matters here: it is written into mediamtx.yml and executed inside the MediaMTX container,
# which mounts the repository's deploy/ at the same place.
COPY deploy/stream-camera.sh ./deploy/stream-camera.sh
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
