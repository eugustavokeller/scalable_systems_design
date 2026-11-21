import type { Sim } from '@/lib/sim/engine';
import type { NodeParams, Scenario, Snapshot, WatchKey } from '@/lib/sim/types';

/**
 * Modelo de conteúdo de uma lição.
 *
 * Regras (verificadas em `lessons.test.ts`):
 *  - todo passo tem um cenário que roda sem erro;
 *  - todo desafio NÃO pode começar resolvido e TEM que ser resolvível com `solution`;
 *  - todo quiz tem exatamente uma alternativa correta.
 */

export type StepKind = 'problema' | 'solucao' | 'tecnica' | 'experimento' | 'desafio';

export type Control =
  | {
      type: 'slider';
      node: string;
      param: keyof NodeParams;
      label: string;
      min: number;
      max: number;
      step: number;
      unit?: string;
    }
  | {
      type: 'select';
      node: string;
      param: keyof NodeParams;
      label: string;
      options: { value: string; label: string }[];
    }
  | { type: 'toggle'; node: string; param: keyof NodeParams; label: string }
  /** Liga/desliga um nó (simula falha). */
  | { type: 'down'; node: string; label: string };

export interface Condition {
  label: string;
  test: (s: Snapshot) => boolean;
}

/** Um conjunto de valores de controle aplicados juntos (uma "resposta" do aluno). */
export type Answer = { node: string; param: keyof NodeParams | 'down'; value: unknown }[];

/**
 * Por quanto tempo (ms de simulação) o player exige que as condições valham: ele limita o
 * `holdMs` a este teto para o aluno não esperar. Os testes julgam com o mesmo valor.
 */
export const PLAYER_HOLD_MS = 2500;

export interface Challenge {
  goal: string;
  conditions: Condition[];
  /** Por quanto tempo (ms de simulação) todas as condições devem valer. */
  holdMs?: number;
  /** Valores de controle que resolvem o desafio — usado nos testes e no botão "ver resposta". */
  solution: Answer;
  /**
   * Respostas plausíveis que NÃO podem resolver o desafio (incluindo o estado inicial, `[]`).
   * Os testes conferem que nenhuma passa pela regra do player.
   */
  wrong?: Answer[];
}

/** O hold que o player realmente aplica a um desafio. */
export const playerHoldMs = (ch: Pick<Challenge, 'holdMs'>) => Math.min(ch.holdMs ?? 3000, PLAYER_HOLD_MS);

export interface ScriptEvent {
  /** ms de simulação após o início do passo (depois do aquecimento). */
  at: number;
  label: string;
  run: (sim: Sim) => void;
}

export interface Callout {
  kind: 'alerta' | 'dica' | 'ideia';
  text: string;
}

export interface Step {
  kind: StepKind;
  title: string;
  /** Parágrafos. Suporta **negrito**, `código` e [[termo do glossário]]. */
  body: string[];
  callout?: Callout;
  scenario: Scenario;
  /** Métricas em destaque neste passo (ordem importa); `métrica@grupo` mostra só um grupo de clientes (ex.: `errorRate@catalogo`). */
  watch: WatchKey[];
  controls?: Control[];
  challenge?: Challenge;
  script?: ScriptEvent[];
  /** Velocidade inicial (tempo de simulação por tempo real). */
  speed?: number;
  /** Simula este tanto antes de mostrar, para as métricas já começarem estáveis. */
  warmupMs?: number;
  /** Nós a destacar no diagrama. */
  highlight?: string[];
  /**
   * Passo pago fora do bundle público (gerado por scripts/split-lessons.mjs): só tipo e título.
   * O conteúdo vem de /conteudo/<slug>.js para quem tem acesso.
   */
  locked?: boolean;
  /** Passo pago que tem desafio (para contagens sem o desafio em si). */
  lockedChallenge?: boolean;
  /** Nós cujo uso de CPU, RAM, rede e disco aparece na narrativa (ADR 0009). */
  resources?: string[];
}

export interface QuizQuestion {
  q: string;
  options: string[];
  answer: number;
  why: string;
}

export interface Lesson {
  slug: string;
  chapter: ChapterId;
  title: string;
  summary: string;
  minutes: number;
  level: 'iniciante' | 'intermediário' | 'avançado';
  goals: string[];
  steps: Step[];
  quiz: QuizQuestion[];
  /** Só na versão pública de uma lição paga (quiz vazio): quantas perguntas o quiz completo tem. */
  quizCount?: number;
  /** Fora do português, sem tradução ainda: a página mostra o original com um aviso (ADR 0017). */
  untranslated?: boolean;
}

export type ChapterId = 'fundamentos' | 'escala' | 'dados' | 'comunicacao' | 'arquitetura' | 'confiabilidade' | 'ia' | 'casos';

export interface Chapter {
  id: ChapterId;
  num: string;
  title: string;
  blurb: string;
  hue: string;
}
