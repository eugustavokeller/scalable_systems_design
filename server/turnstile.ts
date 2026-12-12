/**
 * Cloudflare Turnstile (ADR 0020): prova de que quem pede o link de login é uma pessoa, sem cookie de
 * rastreamento. O widget roda na página /entrar e manda um token; aqui ele é conferido no Cloudflare.
 * Falha de rede conta como "não confirmado": melhor pedir de novo do que abrir a porta para robôs.
 */
export function turnstile(secret: string, fetchImpl: typeof fetch = fetch) {
  return async (token: string, ip: string): Promise<boolean> => {
    if (!token || token.length > 2048) return false;
    try {
      const body = new URLSearchParams({ secret, response: token });
      if (ip && ip !== '?') body.set('remoteip', ip);
      const r = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5_000),
      });
      const j = (await r.json()) as { success?: boolean };
      return j.success === true;
    } catch {
      return false;
    }
  };
}
