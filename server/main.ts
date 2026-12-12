import { createServer } from 'node:http';
import { openDb } from './db.ts';
import { createApp } from './app.ts';
import { stripePayments } from './stripe.ts';
import { createMailer } from './mailer.ts';
import { openCache } from './cache.ts';
import { googleOAuth } from './google.ts';
import { turnstile } from './turnstile.ts';
import { telegram } from './telegram.ts';
import { applyRetention } from './retention.ts';

const env = process.env;
const baseUrl = (env.SITE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
// contribuições em dólar (ADR 0020): o valor vem do site; basta a chave e o segredo do webhook
const payments =
  env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET
    ? stripePayments({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, productName: env.STRIPE_PRODUCT_NAME || undefined })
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
  // anti-robô no pedido de link de login; sem a chave, só os limites por IP e por e-mail
  verifyHuman: env.TURNSTILE_SECRET ? turnstile(env.TURNSTILE_SECRET) : null,
  // aviso de inscrição no Telegram do dono (ADR 0022)
  notify: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? telegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID) : null,
});

// retenção (ADR 0020): apaga o que venceu ao subir e depois uma vez por dia
const retain = () =>
  applyRetention(db)
    .then((r) => console.log(`retenção: ${JSON.stringify(r)}`))
    .catch((e) => console.error(`retenção falhou: ${e instanceof Error ? e.message : String(e)}`));
void retain();
setInterval(retain, 24 * 3600_000).unref();

const port = Number(env.PORT ?? 8787);
const server = createServer(app).listen(port, () => {
  console.log(
    `API em :${port} (site ${baseUrl}; banco ${db.engine}; cache ${cache.kind}; pagamentos ${payments ? 'ligados' : 'desligados'}; google ${env.GOOGLE_CLIENT_ID ? 'ligado' : 'desligado'}; turnstile ${env.TURNSTILE_SECRET ? 'ligado' : 'desligado'}; telegram ${env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? 'ligado' : 'desligado'}; admins ${(env.ADMIN_EMAILS ?? '').split(',').filter((e) => e.trim()).length})`,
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
