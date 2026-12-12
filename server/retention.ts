import type { DB } from './db.ts';

/**
 * Retenção (ADR 0020, LGPD art. 15 e 16): o que não precisa mais ficar é apagado uma vez por dia.
 * - eventos do analytics: 13 meses (dá para comparar o mesmo mês do ano anterior);
 * - links de login e sessões vencidos: na hora;
 * - eventos do Stripe já aplicados: 2 anos (só servem para não aplicar duas vezes um reenvio).
 * Contas, progresso e contribuições ficam enquanto a conta existir (excluir a conta apaga o pessoal).
 */
export async function applyRetention(db: DB, now = Date.now()) {
  const day = (ms: number) => new Date(now - ms).toISOString();
  const D = 86_400_000;
  const r = {
    events: (await db.run('delete from events where day < ?', day(400 * D).slice(0, 10))).changes,
    loginLinks: (await db.run('delete from login_links where expires_at < ?', now)).changes,
    sessions: (await db.run('delete from sessions where expires_at < ?', now)).changes,
    stripeEvents: (await db.run('delete from stripe_events where received_at < ?', day(730 * D))).changes,
  };
  return r;
}
