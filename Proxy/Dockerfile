# Replaces the Nixpacks build, whose Ubuntu and Node packages were pinned to old versions.
FROM node:22-alpine
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 && rm -rf /root/.npm /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
COPY tsconfig.json ./
COPY src ./src
# Plans, Garmin sync state and the /v1 database: keep this folder on a persistent volume.
VOLUME ["/app/.data"]
ENV NODE_ENV=production
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/health').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"]
CMD ["node", "--experimental-sqlite", "--import", "tsx", "src/server.ts", "--hosted"]
