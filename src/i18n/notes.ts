import type { Lang } from './index';

/**
 * O motor de simulação escreve, em português, a linha de estado de alguns nós ("12 na fila · DLQ 3",
 * "líder · época 2"). O motor não sabe de idioma (e não deve: é o mesmo nos testes); aqui a linha é
 * traduzida na hora de desenhar. Cada parte separada por " · " passa pelas regras abaixo.
 */
const EXACT_EN: Record<string, string> = {
  assumindo: 'taking over',
  'deposto, acha que é líder': 'deposed, thinks it is leader',
  reserva: 'standby',
  'pausado (GC)': 'paused (GC)',
  isolado: 'isolated',
  'isolado com o líder antigo': 'isolated with the old leader',
  reiniciando: 'restarting',
  drenando: 'draining',
  canário: 'canary',
  deploy: 'deploy',
  revertendo: 'rolling back',
  'ligando reserva': 'starting the spare',
};

const RULES_EN: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(.+) conexões$/, (m) => `${m[1]} connections`],
  [/^(\d+)% ocupado$/, (m) => `${m[1]}% busy`],
  [/^(.+) na fila$/, (m) => `${m[1]} queued`],
  [/^pior partição (.+)$/, (m) => `worst partition ${m[1]}`],
  [/^líder$/, () => 'leader'],
  [/^época (\d+)$/, (m) => `term ${m[1]}`],
  [/^onda (.+)$/, (m) => `wave ${m[1]}`],
  [/^(\d+) instâncias quentes$/, (m) => `${m[1]} warm instances`],
  [/^(\d+) em uso$/, (m) => `${m[1]} in use`],
  [/^erros (.+)$/, (m) => `errors ${m[1]}`],
];

function part(p: string): string {
  const hit = EXACT_EN[p];
  if (hit) return hit;
  for (const [re, fn] of RULES_EN) {
    const m = re.exec(p);
    if (m) return fn(m);
  }
  return p;
}

export function localizeNote(note: string, lang: Lang): string {
  if (lang === 'pt') return note;
  // decimais do motor saem com vírgula ("1,2k")
  return note
    .split(' · ')
    .map((p) => part(p).replace(/(\d),(\d)/g, '$1.$2'))
    .join(' · ');
}
