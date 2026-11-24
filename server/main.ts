import { createServer } from 'node:http';
import { openDb } from './db.ts';
import { createApp } from './app.ts';
import { stripePayments } from './stripe.ts';
import { createMailer } from './mailer.ts';
import { openCache } from './cache.ts';
import { googleOAuth } from './google.ts';

const env = process.env;
const baseUrl = (env.SITE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
const payments =
  env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID
    ? stripePayments({
        secretKey: env.STRIPE_SECRET_KEY,
        webhookSecret: env.STRIPE_WEBHOOK_SECRET,
        priceId: env.STRIPE_PRICE_ID,
        priceIdEn: env.STRIPE_PRICE_ID_EN || null,
        // plano para times (ADR 0019): preço POR ASSENTO
        teamPriceId: env.STRIPE_TEAM_PRICE_ID || null,
        teamPriceIdEn: env.STRIPE_TEAM_PRICE_ID_EN || null,
      })
    : null;

// sem Docker: SQLite em data/app.db e cache em memória. No Docker: Postgres e Redis (ADR 0010).
const db = await openDb(env.DATABASE_URL || env.DB_PATH || 'data/app.db');
const cache = openCache(env.REDIS_URL);

const app = createApp({
  db,
  cache,
  payments,
  mailer: createMailer(env),
  baseUrl,
  adminToken: env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 24 ? env.ADMIN_TOKEN : null,
  adminEmails: (env.ADMIN_EMAILS ?? '').split(','),
  google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? googleOAuth({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }) : null,
  // nunca em produção: só com DEV_LOGIN_LINK=1 e sem SMTP configurado
  exposeLoginLink: env.DEV_LOGIN_LINK === '1' && !env.SMTP_HOST && env.NODE_ENV !== 'production',
});

const port = Number(env.PORT ?? 8787);
const server = createServer(app).listen(port, () => {
  console.log(
    `API em :${port} (site ${baseUrl}; banco ${db.engine}; cache ${cache.kind}; pagamentos ${payments ? 'ligados' : 'desligados'}; google ${env.GOOGLE_CLIENT_ID ? 'ligado' : 'desligado'}; admins ${(env.ADMIN_EMAILS ?? '').split(',').filter((e) => e.trim()).length})`,
  );
});

// pedido que não termina de chegar (cliente lento ou malicioso) não prende uma conexão para sempre
server.headersTimeout = 10_000;
server.requestTimeout = 15_000;
// maior que o keepalive do Caddy, para a API não fechar uma conexão que o proxy ainda vai usar
server.keepAliveTimeout = 65_000;

// docker stop manda SIGTERM: termina os pedidos em andamento e fecha as conexões antes de sair
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    server.close(async () => {
      await Promise.allSettled([db.close(), cache.close()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
