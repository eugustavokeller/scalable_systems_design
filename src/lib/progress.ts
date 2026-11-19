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
};

export function useProgress(): Progress {
  return useSyncExternalStore(progress.subscribe, progress.get, () => EMPTY);
}
