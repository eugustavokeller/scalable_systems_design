import { describe, expect, it } from 'vitest';
import { openDb } from './db.ts';
import { applyRetention } from './retention.ts';

describe('retenção (ADR 0020)', () => {
  it('apaga eventos com mais de 13 meses e links e sessões vencidos', async () => {
    const db = await openDb(':memory:');
    const now = Date.parse('2026-12-12T12:00:00Z');
    await db.run("insert into events (day, name, created_at) values ('2025-10-01', 'landing', 'x'), ('2026-12-01', 'landing', 'y')");
    await db.run("insert into users (email, created_at) values ('a@e.co', 'x')");
    await db.run('insert into sessions (hash, user_id, expires_at) values (?, 1, ?), (?, 1, ?)', 'velha', now - 1, 'nova', now + 1000);
    await db.run('insert into login_links (hash, email, expires_at) values (?, ?, ?)', 'l', 'a@e.co', now - 1);
    expect(await applyRetention(db, now)).toEqual({ events: 1, loginLinks: 1, sessions: 1, stripeEvents: 0 });
    expect(await db.get('select count(*) as n from events')).toEqual({ n: 1 });
    expect(await db.get('select hash from sessions')).toEqual({ hash: 'nova' });
  });
});
