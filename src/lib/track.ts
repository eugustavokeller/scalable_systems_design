/**
 * Eventos de funil para o analytics sem cookie (Plausible ou Umami, se configurado em site.ts).
 * Sem analytics no build, não faz nada. Nunca manda e-mail nem nada que identifique a pessoa.
 */
type W = Window & { plausible?: (e: string, o?: { props?: Record<string, string> }) => void; umami?: { track: (e: string, d?: Record<string, string>) => void } };

export type FunnelEvent = 'paywall visto' | 'checkout aberto' | 'compra';

export function track(event: FunnelEvent, props?: Record<string, string>) {
  if (typeof window === 'undefined') return;
  const w = window as W;
  try {
    if (w.plausible) w.plausible(event, props ? { props } : undefined);
    else if (w.umami) w.umami.track(event, props);
  } catch {
    /* analytics nunca quebra a página */
  }
}
