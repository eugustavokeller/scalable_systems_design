import { describe, expect, it } from 'vitest';
import { turnstile } from './turnstile.ts';

describe('Turnstile', () => {
  it('confere o token no Cloudflare e trata erro de rede como não confirmado', async () => {
    const sent: URLSearchParams[] = [];
    const ok = turnstile('segredo', (async (_u: unknown, init?: RequestInit) => {
      sent.push(init!.body as URLSearchParams);
      return new Response(JSON.stringify({ success: (init!.body as URLSearchParams).get('response') === 'bom' }));
    }) as typeof fetch);
    expect(await ok('bom', '1.2.3.4')).toBe(true);
    expect(sent[0].get('secret')).toBe('segredo');
    expect(sent[0].get('remoteip')).toBe('1.2.3.4');
    expect(await ok('ruim', '?')).toBe(false);
    expect(await ok('', '1.2.3.4')).toBe(false);
    const down = turnstile('s', (async () => {
      throw new Error('rede');
    }) as typeof fetch);
    expect(await down('bom', '1.2.3.4')).toBe(false);
  });
});
