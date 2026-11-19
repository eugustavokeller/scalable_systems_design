import { useSyncExternalStore } from 'react';

/**
 * Progresso do aluno: só no navegador (localStorage), versionado.
 * Leitura/escrita sempre protegidas: modo privado ou storage bloqueado não quebram o site.
 */
export interface Progress {
  v: 1;
  /** slug → passo mais avançado visto (0-based) */
  seen: Record<string, number>;
  /** "slug:passo" → desafio concluído */
  challenges: Record<string, true>;
  /** slug → acertos no quiz */
  quiz: Record<string, number>;
  /** slug → lição concluída */
  done: Record<string, true>;
  last?: { slug: string; step: number };
  /** Nome escolhido pelo aluno para o certificado. */
  name?: string;
  /** Quando o aluno viu o curso completo pela primeira vez (ISO). Data do certificado. */
  certifiedAt?: string;
}

const KEY = 'dss:progress';
const EMPTY: Progress = { v: 1, seen: {}, challenges: {}, quiz: {}, done: {} };

let state: Progress = EMPTY;
let loaded = false;
const subs = new Set<() => void>();

function load() {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw?.v === 1) state = { ...EMPTY, ...raw };
  } catch {
    /* storage indisponível */
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    loaded = false;
    load();
    subs.forEach((f) => f());
  });
}

function save(next: Progress) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  subs.forEach((f) => f());
}

export const progress = {
  get(): Progress {
    load();
    return state;
  },
  subscribe(f: () => void) {
    load();
    subs.add(f);
    return () => subs.delete(f);
  },
  visit(slug: string, step: number) {
    const s = progress.get();
    save({ ...s, seen: { ...s.seen, [slug]: Math.max(s.seen[slug] ?? 0, step) }, last: { slug, step } });
  },
  challenge(slug: string, step: number) {
    const s = progress.get();
    const k = `${slug}:${step}`;
    if (!s.challenges[k]) save({ ...s, challenges: { ...s.challenges, [k]: true } });
  },
  /** Missão do Laboratório cumprida (guardada junto dos desafios, como `lab:<id>`). */
  mission(id: string) {
    const s = progress.get();
    const k = `lab:${id}`;
    if (!s.challenges[k]) save({ ...s, challenges: { ...s.challenges, [k]: true } });
  },
  finish(slug: string, score: number) {
    const s = progress.get();
    save({ ...s, quiz: { ...s.quiz, [slug]: Math.max(s.quiz[slug] ?? 0, score) }, done: { ...s.done, [slug]: true } });
  },
  reset() {
    save(EMPTY);
  },
  setName(name: string) {
    const s = progress.get();
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    save({ ...s, name: clean || undefined });
  },
  /** Registra a data de conclusão uma única vez. */
  certify() {
    const s = progress.get();
    if (!s.certifiedAt) save({ ...s, certifiedAt: new Date().toISOString() });
  },
  /** Backup do progresso (JSON legível), para levar a outro navegador. */
  export(): string {
    return JSON.stringify({ ...progress.get(), exportedAt: new Date().toISOString() }, null, 2);
  },
  /**
   * Importa um backup e SOMA ao progresso atual (nunca apaga o que já existe aqui).
   * Lança erro com mensagem para o aluno se o arquivo não for um backup válido.
   */
  import(text: string): Progress {
    const next = mergeProgress(progress.get(), parseProgress(text));
    save(next);
    return next;
  },
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Valida um backup. Ignora chaves com valor de tipo errado em vez de confiar no arquivo. */
export function parseProgress(text: string): Progress {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('O arquivo não é um JSON válido.');
  }
  if (!isObj(raw) || raw.v !== 1) throw new Error('Este arquivo não é um backup de progresso do curso.');
  const pick = <T>(o: unknown, ok: (v: unknown) => v is T): Record<string, T> => {
    const out: Record<string, T> = {};
    if (isObj(o)) for (const [k, v] of Object.entries(o)) if (k.length <= 120 && ok(v)) out[k] = v;
    return out;
  };
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const yes = (v: unknown): v is true => v === true;
  const last =
    isObj(raw.last) && typeof raw.last.slug === 'string' && num(raw.last.step) ? { slug: raw.last.slug, step: raw.last.step } : undefined;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : undefined;
  const certifiedAt = typeof raw.certifiedAt === 'string' && !Number.isNaN(Date.parse(raw.certifiedAt)) ? raw.certifiedAt : undefined;
  return { v: 1, seen: pick(raw.seen, num), challenges: pick(raw.challenges, yes), quiz: pick(raw.quiz, num), done: pick(raw.done, yes), last, name, certifiedAt };
}

/** União dos dois progressos: o maior passo visto, a maior nota, tudo que foi concluído em qualquer um. */
export function mergeProgress(a: Progress, b: Progress): Progress {
  const max = (x: Record<string, number>, y: Record<string, number>) => {
    const out = { ...x };
    for (const [k, v] of Object.entries(y)) out[k] = Math.max(out[k] ?? 0, v);
    return out;
  };
  return {
    v: 1,
    seen: max(a.seen, b.seen),
    quiz: max(a.quiz, b.quiz),
    challenges: { ...a.challenges, ...b.challenges },
    done: { ...a.done, ...b.done },
    last: a.last ?? b.last,
    name: a.name ?? b.name,
    certifiedAt: [a.certifiedAt, b.certifiedAt].filter(Boolean).sort()[0],
  };
}

export function useProgress(): Progress {
  return useSyncExternalStore(progress.subscribe, progress.get, () => EMPTY);
}
