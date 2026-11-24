/**
 * Funil do site (ADR 0018). O analytics próprio fica na API (/api/evento, tabela events): sem cookie,
 * sem IP guardado, sem e-mail. A visita é um id aleatório que só vive nesta aba (sessionStorage).
 * Se o build também tiver Plausible ou Umami (site.ts), o evento vai para lá também.
 * Nunca quebra a página: sem API (dev sem `npm run api`), o envio falha em silêncio.
 */
type W = Window & { plausible?: (e: string, o?: { props?: Record<string, string> }) => void; umami?: { track: (e: string, d?: Record<string, string>) => void } };

/** Os mesmos nomes de EVENT_NAMES em server/app.ts (checkout e desafio_visto são gravados pela API). */
export type FunnelEvent = 'landing' | 'precos' | 'missao' | 'missao_ok' | 'paywall' | 'desafio_ok' | 'desafio_link' | 'entrevista';

const VISIT_KEY = 'dss:visita';

/** Id da visita: aleatório, por aba, nunca ligado à conta. */
export function visitId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    let v = sessionStorage.getItem(VISIT_KEY);
    if (!v || !/^[a-z0-9]{8,32}$/.test(v)) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join('');
      sessionStorage.setItem(VISIT_KEY, v);
    }
    return v;
  } catch {
    return undefined;
  }
}

export function track(event: FunnelEvent, ref?: string) {
  if (typeof window === 'undefined') return;
  try {
    void fetch('/api/evento', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ e: event, ref: ref ?? '', v: visitId() }),
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {});
  } catch {
    /* sem fetch: segue */
  }
  const w = window as W;
  const props = ref ? { ref } : undefined;
  try {
    if (w.plausible) w.plausible(event, props ? { props } : undefined);
    else if (w.umami) w.umami.track(event, props);
  } catch {
    /* analytics nunca quebra a página */
  }
}
