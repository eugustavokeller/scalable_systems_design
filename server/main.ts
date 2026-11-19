import { createServer } from 'node:http';
import { openDb } from './db.ts';
import { createApp } from './app.ts';
import { stripePayments } from './stripe.ts';
import { createMailer } from './mailer.ts';

const env = process.env;
const baseUrl = (env.SITE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
const payments =
  env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID
    ? stripePayments({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, priceId: env.STRIPE_PRICE_ID })
    : null;

const app = createApp({
  db: openDb(env.DB_PATH ?? 'data/app.db'),
  payments,
  mailer: createMailer(env),
  baseUrl,
  adminToken: env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 24 ? env.ADMIN_TOKEN : null,
});

const port = Number(env.PORT ?? 8787);
createServer(app).listen(port, () => {
  console.log(`API em :${port} (site ${baseUrl}; pagamentos ${payments ? 'ligados' : 'desligados'}; admin ${env.ADMIN_TOKEN ? 'ligado' : 'desligado'})`);
});
