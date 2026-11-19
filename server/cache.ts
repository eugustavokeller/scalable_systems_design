import { createClient } from 'redis';

/**
 * Cache e contadores da API (ADR 0010):
 *
 * - memória: o padrão sem Docker e nos testes. Vale para um processo só.
 * - Redis (REDIS_URL=redis://...): no Docker local e na produção. Compartilhado entre instâncias,
 *   então o limite por IP e o cache de sessão continuam certos com mais de uma API.
 *
 * O Redis é um acelerador, nunca a fonte da verdade: se ele cair, a API segue lendo do banco
 * e conta tentativas em memória (lição de cache: o sistema tem de funcionar com o cache frio ou fora).
 */
export interface Cache {
  readonly kind: 'redis' | 'memoria';
  /** Para o health check: 'fora' quer dizer API degradada (sem cache compartilhado), não fora do ar. */
  status(): 'ok' | 'fora';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  /** Soma 1 no contador da janela fixa de `windowSec` e devolve o total. */
  hit(key: string, windowSec: number): Promise<number>;
  close(): Promise<void>;
}

export function memoryCache(maxEntries = 10_000, clock: () => number = Date.now): Cache {
  const m = new Map<string, { v: string; exp: number }>();
  const live = (key: string) => {
    const e = m.get(key);
    if (e && e.exp <= clock()) m.delete(key);
    return e && e.exp > clock() ? e : undefined;
  };
  const put = (key: string, v: string, ttlSec: number) => {
    if (m.size >= maxEntries) m.clear();
    m.set(key, { v, exp: clock() + ttlSec * 1000 });
  };
  return {
    kind: 'memoria',
    status: () => 'ok',
    async get(key) {
      return live(key)?.v ?? null;
    },
    async set(key, value, ttlSec) {
      put(key, value, ttlSec);
    },
    async del(...keys) {
      for (const k of keys) m.delete(k);
    },
    async hit(key, windowSec) {
      const e = live(key);
      if (!e) {
        put(key, '1', windowSec);
        return 1;
      }
      e.v = String(Number(e.v) + 1);
      return Number(e.v);
    },
    async close() {
      m.clear();
    },
  };
}

export function redisCache(url: string, log: (m: string) => void = console.log): Cache {
  const client = createClient({
    url,
    // sem fila offline: com o Redis fora, o comando falha na hora e caímos no plano B, em vez de esperar
    disableOfflineQueue: true,
    socket: { connectTimeout: 2_000, reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, 5_000) },
  });
  let lastError = 0;
  client.on('error', (e: Error) => {
    // um aviso a cada 30 s, para não inundar o log enquanto ele reconecta
    if (Date.now() - lastError > 30_000) log(`redis: ${e.message} (usando o banco e contadores em memória até voltar)`);
    lastError = Date.now();
  });
  client.connect().catch(() => {});

  const fallback = memoryCache();
  const safe = async <T>(op: () => Promise<T>, plano_b: () => Promise<T>) => {
    if (!client.isReady) return plano_b();
    try {
      return await op();
    } catch {
      return plano_b();
    }
  };
  return {
    kind: 'redis',
    status: () => (client.isReady ? 'ok' : 'fora'),
    get: (key) => safe(() => client.get(key), async () => null),
    set: (key, value, ttlSec) =>
      safe(
        async () => void (await client.set(key, value, { expiration: { type: 'EX', value: ttlSec } })),
        async () => {},
      ),
    del: (...keys) => safe(async () => void (keys.length && (await client.del(keys))), async () => {}),
    hit: (key, windowSec) =>
      safe(
        async () => {
          const [n] = await client.multi().incr(key).expire(key, windowSec, 'NX').exec();
          return Number(n);
        },
        () => fallback.hit(key, windowSec),
      ),
    async close() {
      // conectado: fecha com educação; reconectando: corta, senão quit() espera a conexão que não vem
      if (client.isReady) await client.quit().catch(() => {});
      else if (client.isOpen) client.destroy();
    },
  };
}

/** `REDIS_URL` liga o Redis; sem ela, cache em memória. */
export const openCache = (url: string | undefined, log?: (m: string) => void): Cache => (url ? redisCache(url, log) : memoryCache());
