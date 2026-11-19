# syntax=docker/dockerfile:1
# Dois alvos: `web` (Caddy servindo o site estático) e `api` (Node com a API e o SQLite).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
ARG SITE_URL
ENV SITE_URL=$SITE_URL PUBLIC_PAYWALL=1
COPY . .
RUN npm run build

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile deploy/site.caddy /etc/caddy/
COPY --from=build /app/dist /srv

FROM node:22-alpine AS api
WORKDIR /app
ENV NODE_ENV=production NODE_NO_WARNINGS=1 DB_PATH=/data/app.db PORT=8787
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
CMD ["node", "server/main.ts"]
