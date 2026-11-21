/**
 * Ferramenta de tradução (ADR 0017): `npm run i18n:extract`.
 * Escreve em i18n-work/ (fora do git):
 *   - labels.json: todos os rótulos curtos e se já têm tradução;
 *   - <slug>.pt.json: o texto em português de cada lição sem tradução ou com tradução velha, já com o
 *     `source` certo. Traduzir = copiar para src/course/i18n/en/<slug>.json e trocar os textos.
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { modules } from '../src/course/lesson-modules.full';
import { extractText, sourceHash } from '../src/course/localize';
import { translateLabel } from '../src/i18n/labels';
import { allLabels } from '../src/i18n/collect';
import { labLabels } from '../src/components/labLabels';

const out = 'i18n-work';
mkdirSync(out, { recursive: true });
const labels = allLabels(labLabels());
const missing = labels.filter((l) => translateLabel(l) === null);
writeFileSync(`${out}/labels.json`, JSON.stringify({ total: labels.length, missing }, null, 1));
let todo = 0;
for (const { lesson } of Object.values(modules)) {
  const f = `src/course/i18n/en/${lesson.slug}.json`;
  const hash = sourceHash(lesson);
  if (existsSync(f) && JSON.parse(readFileSync(f, 'utf8')).source === hash) continue;
  todo++;
  writeFileSync(`${out}/${lesson.slug}.pt.json`, JSON.stringify({ source: hash, ...extractText(lesson) }, null, 2));
}
console.log(`${labels.length} rótulos, ${missing.length} sem tradução; ${todo} lições para traduzir (i18n-work/)`);
