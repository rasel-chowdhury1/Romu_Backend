# Romù API. Configure everything through environment variables (see
# .env.example and README "Deployment"); nothing here is host-specific.

# ---- build: compile TypeScript ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- production dependencies only ----
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- runtime ----
FROM node:24-bookworm-slim
# ffprobe reads uploaded audio (duration, codec, bitrate). Debian's build gets
# security updates; the ffprobe-static npm binary is for local dev only.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=5000 \
    LOG_TO_FILE=false \
    FFPROBE_PATH=/usr/bin/ffprobe
WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
# express.static('public') and the local storage driver's default upload dir
RUN mkdir -p public && chown node:node public

USER node
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# node directly (not npm) so SIGTERM reaches the app and it shuts down cleanly
CMD ["node", "dist/server.js"]
