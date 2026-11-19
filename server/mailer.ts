import nodemailer from 'nodemailer';
import type { Mailer } from './app.ts';

/** SMTP (ex.: o e-mail da Hostinger). Sem SMTP_HOST, o link vai para o log: útil em desenvolvimento. */
export function createMailer(env: NodeJS.ProcessEnv): Mailer {
  if (!env.SMTP_HOST) {
    return {
      async send(m) {
        console.log(`[e-mail para ${m.to}] ${m.subject}\n${m.text}`);
      },
    };
  }
  const t = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT ?? 465),
    secure: Number(env.SMTP_PORT ?? 465) === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    // SMTP lento não pode segurar o pedido de login por minutos
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  const from = env.MAIL_FROM ?? env.SMTP_USER;
  return {
    async send(m) {
      await t.sendMail({ from, to: m.to, subject: m.subject, text: m.text });
    },
  };
}
