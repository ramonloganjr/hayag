# syntax=docker/dockerfile:1

# ---- Build the site. SITE_URL is fixed here: forms are only accepted on that host.
FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG SITE_URL
RUN test -n "$SITE_URL" || { echo 'Pass --build-arg SITE_URL=https://your-host'; exit 1; }
RUN SITE_URL="$SITE_URL" npm run build

# ---- Packages needed at run time only.
FROM node:24-trixie-slim AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- One image runs the web server, the worker, migrations and ingestion.
FROM node:24-trixie-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4321 STORAGE_DIR=/data/storage
WORKDIR /app
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json tsconfig.json ./
COPY drizzle ./drizzle
COPY data ./data
COPY scripts ./scripts
COPY src ./src
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
VOLUME /data/storage
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server/entry.mjs"]
