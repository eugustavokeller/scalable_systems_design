import { useEffect, useRef } from 'react';

/**
 * Widget anti-robô do Cloudflare (Turnstile), na página de entrar (ADR 0020). Só aparece com
 * PUBLIC_TURNSTILE_SITEKEY no build; a API confere o token (TURNSTILE_SECRET). Não usa cookie de
 * rastreamento. O script vem de challenges.cloudflare.com, liberado na CSP (deploy/site.caddy).
 */
export const TURNSTILE_SITEKEY = (import.meta.env.PUBLIC_TURNSTILE_SITEKEY as string | undefined) || null;

interface TurnstileApi {
  render(el: HTMLElement, o: { sitekey: string; callback: (t: string) => void; 'expired-callback': () => void; language?: string; theme?: string }): string;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<void> | null = null;
function load() {
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('turnstile'));
    document.head.appendChild(s);
  });
  return loading;
}

export function Turnstile({ onToken, lang }: { onToken: (t: string | null) => void; lang: 'pt' | 'en' }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!TURNSTILE_SITEKEY) return;
    let id: string | null = null;
    let alive = true;
    load()
      .then(() => {
        if (!alive || !box.current || !window.turnstile) return;
        id = window.turnstile.render(box.current, {
          sitekey: TURNSTILE_SITEKEY!,
          callback: (t) => onToken(t),
          'expired-callback': () => onToken(null),
          language: lang === 'en' ? 'en' : 'pt-br',
          theme: 'auto',
        });
      })
      .catch(() => onToken(null));
    return () => {
      alive = false;
      if (id) window.turnstile?.remove(id);
    };
  }, []);
  if (!TURNSTILE_SITEKEY) return null;
  return <div className="turnstile" ref={box} />;
}
