# syntax=docker/dockerfile:1
# Dois alvos: `web` (Caddy servindo o site estático) e `api` (Node com a API e o SQLite).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
ARG SITE_URL
# dados públicos do site (contato, responsável, anti-robô, analytics): entram no HTML no build.
# Sem os obrigatórios o build falha (astro.config.mjs). Valores no .env, passados pelo docker-compose.yml.
ARG PUBLIC_AUTHOR_BIO_EN
ARG PUBLIC_TURNSTILE_SITEKEY
ARG PUBLIC_REPO_URL
ARG PUBLIC_SUPPORT_EMAIL
ARG PUBLIC_SELLER_NAME
ARG PUBLIC_SELLER_DOC
ARG PUBLIC_AUTHOR_NAME
ARG PUBLIC_AUTHOR_BIO
ARG PUBLIC_AUTHOR_URL
ARG PUBLIC_ANALYTICS_SRC
ARG PUBLIC_ANALYTICS_SITE
ENV SITE_URL=$SITE_URL PUBLIC_PAYWALL=1 \
    PUBLIC_TURNSTILE_SITEKEY=$PUBLIC_TURNSTILE_SITEKEY PUBLIC_REPO_URL=$PUBLIC_REPO_URL \
    PUBLIC_AUTHOR_BIO_EN=$PUBLIC_AUTHOR_BIO_EN PUBLIC_SUPPORT_EMAIL=$PUBLIC_SUPPORT_EMAIL \
    PUBLIC_SELLER_NAME=$PUBLIC_SELLER_NAME PUBLIC_SELLER_DOC=$PUBLIC_SELLER_DOC \
    PUBLIC_AUTHOR_NAME=$PUBLIC_AUTHOR_NAME PUBLIC_AUTHOR_BIO=$PUBLIC_AUTHOR_BIO PUBLIC_AUTHOR_URL=$PUBLIC_AUTHOR_URL \
    PUBLIC_ANALYTICS_SRC=$PUBLIC_ANALYTICS_SRC PUBLIC_ANALYTICS_SITE=$PUBLIC_ANALYTICS_SITE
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
# campos do perfil e limites das contribuições, compartilhados com o site (ADR 0020)
COPY src/lib/profileFields.ts ./src/lib/profileFields.ts
COPY src/course/order.ts ./src/course/order.ts
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
CMD ["node", "server/main.ts"]
