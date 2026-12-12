import { useEffect, useSyncExternalStore } from 'react';
import { startProgressSync } from './progress';
import { dict, langOf, signinPath } from '@/i18n';

/** Idioma da página atual (no servidor, português). */
const here = () => (typeof location === 'undefined' ? 'pt' : langOf(location.pathname));

/** Conta do aluno vista pelo navegador. A verdade está na API (/api/me); aqui é só um cache. */
export interface Profile {
  name: string | null;
  headline: string | null;
  /** null quando não há foto ou o aluno escolheu esconder */
  avatarUrl: string | null;
  hasAvatar: boolean;
  showAvatar: boolean;
  /** conta ligada ao Google */
  google: boolean;
  /** perfil exigido para liberar o curso (ADR 0020) */
  country: string | null;
  role: string | null;
  level: string | null;
  goal: string | null;
  source: string | null;
  marketing: boolean;
  onWall: boolean;
  termsAccepted: boolean;
  complete: boolean;
}

/** Contribuições da conta (ADR 0020): soma em centavos de dólar e nível (1 apoiador, 2 ouro). */
export interface Supporter {
  total: number;
  count: number;
  level: 0 | 1 | 2;
  monthly: boolean;
}

export interface Account {
  email: string | null;
  /** lê o curso inteiro: e-mail provado e perfil completo (ADR 0020) */
  access: boolean;
  emailVerified: boolean;
  profileComplete: boolean;
  payments: boolean;
  supporter: Supporter | null;
  /** a API tem o login com Google configurado */
  googleLogin: boolean;
  /** e-mail listado em ADMIN_EMAILS no servidor */
  admin: boolean;
  profile: Profile | null;
  /** false enquanto não respondeu; 'offline' se a API não existe (site estático puro, dev sem API) */
  status: 'loading' | 'ok' | 'offline';
}

const KEY = 'dss:account';
const INITIAL: Account = {
  email: null,
  access: false,
  emailVerified: false,
  profileComplete: false,
  payments: false,
  supporter: null,
  googleLogin: false,
  admin: false,
  profile: null,
  status: 'loading',
};
let state: Account = INITIAL;
let fetched = false;
const subs = new Set<() => void>();

function set(next: Account) {
  state = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  subs.forEach((f) => f());
  // o menu do topo (Base.astro) troca "Entrar" por "Minha conta"
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('dss:account'));
  // entrou: o progresso passa a ser salvo também na conta
  if (next.status === 'ok' && next.email) startProgressSync();
}

export async function refreshAccount(): Promise<Account> {
  try {
    const r = await fetch('/api/me', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) throw new Error();
    const j = await r.json();
    set({
      email: j.email ?? null,
      access: !!j.access,
      emailVerified: !!j.emailVerified,
      profileComplete: !!j.profileComplete,
      payments: !!j.payments,
      supporter: j.supporter ?? null,
      googleLogin: !!j.googleLogin,
      admin: !!j.admin,
      profile: j.profile ?? null,
      status: 'ok',
    });
  } catch {
    set({ ...INITIAL, status: 'offline' });
  }
  return state;
}

/** Link para entrar com o Google e voltar para a página atual. */
export const googleLoginUrl = (back?: string) =>
  `/api/auth/google?volta=${encodeURIComponent(back ?? (typeof location === 'undefined' ? '/app' : location.pathname + location.hash))}`;


let pending: Promise<Account> | null = null;
/** Pergunta à API uma vez por página (as ilhas React e a casca dividem a mesma resposta). */
export const loadAccount = () => (pending ??= refreshAccount());

/** Login com volta para `back` (por padrão, a página atual). */
export const loginUrl = (back?: string) =>
  signinPath(here(), back ?? (typeof location === 'undefined' ? '/app' : location.pathname + location.search + location.hash));

function get(): Account {
  if (!fetched && typeof window !== 'undefined') {
    fetched = true;
    try {
      const cached = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
      if (cached?.status === 'ok') state = cached;
    } catch {
      /* ignore */
    }
    void loadAccount();
  }
  return state;
}

export function useAccount(): Account {
  const a = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    get,
    () => INITIAL,
  );
  useEffect(() => void get(), []);
  return a;
}

export async function api<T = unknown>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    // a API responde os erros no idioma da página
    headers: { accept: 'application/json', 'x-lang': here(), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j: { error?: string } = {};
  try {
    j = await r.json();
  } catch {
    throw new Error(dict(here()).api.unavailable);
  }
  if (!r.ok) throw new Error(j.error ?? dict(here()).api.failed);
  return j as T;
}
