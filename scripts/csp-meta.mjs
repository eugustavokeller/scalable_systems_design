#!/usr/bin/env node
/**
 * Pós-build: deixa no <meta http-equiv="content-security-policy"> do Astro só o script-src (hashes
 * dos scripts inline). O style-src com hashes que o Astro gera bloquearia os style="--x:..." das
 * páginas; estilos ficam com a política do Caddy (deploy/site.caddy), que libera 'unsafe-inline' só
 * para CSS.
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.html') ? [join(d, f)] : []));
let n = 0;
for (const f of walk(dist)) {
  const html = readFileSync(f, 'utf8');
  const next = html.replace(/(<meta http-equiv="content-security-policy" content=")([^"]*)(")/, (_, a, policy, z) => {
    const kept = policy
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d.startsWith('script-src'));
    return a + kept.join('; ') + z;
  });
  if (next !== html) {
    writeFileSync(f, next);
    n++;
  }
}
console.log(`csp-meta: ${n} páginas com CSP só de scripts`);
