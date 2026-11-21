import { COL, spread } from '@/course/builders';
import { DEFAULTS } from '@/lib/sim/engine';
import { machineParams } from '@/lib/sim/machines';
import type { NodeKind, NodeParams, NodeSpec, Scenario } from '@/lib/sim/types';
import { pt } from '@/i18n/pt';

/**
 * Edição livre de topologias no Laboratório (roteiro, item 6). Funções puras sobre `Scenario`:
 * adicionar, remover, ligar e reposicionar nós. As arestas continuam derivadas dos parâmetros.
 */

export const KIND_LABEL: Record<NodeKind, string> = {
  client: 'Usuários',
  lb: 'Load balancer',
  limiter: 'Rate limiter',
  server: 'Servidor',
  cache: 'Cache',
  queue: 'Fila',
  db: 'Banco',
  worker: 'Workers',
};

/** Ordem da paleta de "adicionar". */
export const ADDABLE: NodeKind[] = ['client', 'lb', 'limiter', 'server', 'cache', 'queue', 'worker', 'db'];

const COLUMN: Record<NodeKind, number> = {
  client: COL.client,
  lb: COL.edge,
  limiter: COL.edge,
  server: COL.app,
  cache: COL.cache,
  queue: COL.cache,
  db: COL.data,
  worker: COL.data,
};

/** Ligações que cada tipo de nó tem, com o rótulo e os tipos aceitos do outro lado. */
export interface LinkField {
  param: 'target' | 'targets' | 'downstream' | 'worker' | 'replicaOf';
  label: string;
  multi: boolean;
  accepts: NodeKind[];
}

const FORWARD: NodeKind[] = ['lb', 'limiter', 'server', 'cache', 'queue', 'db'];

export function linkFields(kind: NodeKind): LinkField[] {
  switch (kind) {
    case 'client':
      return [{ param: 'target', label: 'Envia para', multi: false, accepts: FORWARD }];
    case 'lb':
      return [{ param: 'targets', label: 'Distribui entre', multi: true, accepts: ['server', 'limiter', 'cache'] }];
    case 'limiter':
    case 'cache':
      return [{ param: 'downstream', label: 'Encaminha para', multi: false, accepts: ['lb', 'server', 'cache', 'db', 'queue'] }];
    case 'server':
      return [{ param: 'downstream', label: 'Chama', multi: false, accepts: ['lb', 'server', 'cache', 'db', 'queue', 'limiter'] }];
    case 'queue':
      return [{ param: 'worker', label: 'Consumida por', multi: false, accepts: ['worker'] }];
    case 'db':
      return [{ param: 'replicaOf', label: 'Réplica de', multi: false, accepts: ['db'] }];
    case 'worker':
      return [];
  }
}

/** Todos os parâmetros que apontam para outros nós (para limpar ao remover). */
const REF_SINGLE = ['target', 'downstream', 'worker', 'replicaOf', 'writeTo'] as const;
const REF_MULTI = ['targets', 'readFrom', 'shards', 'replicas', 'fanout'] as const;

const clone = (s: Scenario): Scenario => ({ ...s, nodes: s.nodes.map((n) => ({ ...n, params: { ...n.params } })) });

/** Reposiciona os nós por coluna (tipo), empilhados e centrados. */
export function layout(s: Scenario): Scenario {
  const out = clone(s);
  const byCol = new Map<number, NodeSpec[]>();
  for (const n of out.nodes) {
    const x = COLUMN[n.kind];
    byCol.set(x, [...(byCol.get(x) ?? []), n]);
  }
  for (const [x, nodes] of byCol) {
    const ys = spread(nodes.length, nodes.length > 4 ? Math.max(46, 420 / (nodes.length - 1)) : 130);
    nodes.forEach((n, i) => {
      n.x = x;
      n.y = ys[i];
    });
  }
  return out;
}

/** Id e rótulo livres para um nó novo do tipo `kind`. */
function nextName(s: Scenario, kind: NodeKind, kinds: Record<string, string>) {
  const used = new Set(s.nodes.map((n) => n.id));
  for (let i = 1; ; i++) {
    const id = `${kind}-${i}`;
    if (!used.has(id)) return { id, label: `${kinds[kind] ?? KIND_LABEL[kind]} ${i}` };
  }
}

/** Parâmetros iniciais razoáveis de cada tipo (o resto vem dos padrões do motor). */
const STARTER: Record<NodeKind, NodeParams> = {
  client: { rps: 60 },
  lb: { targets: [], healthChecks: true },
  limiter: { enabled: true },
  server: {},
  cache: {},
  queue: {},
  db: {},
  worker: {},
};

/** `kinds`: nome de cada tipo no idioma da página (o rótulo do nó novo: "Servidor 4", "Server 4"). */
export function addNode(s: Scenario, kind: NodeKind, kinds: Record<string, string> = KIND_LABEL): { scenario: Scenario; id: string } {
  const { id, label } = nextName(s, kind, kinds);
  const node: NodeSpec = { id, kind, label, x: COLUMN[kind], y: 280, params: { ...STARTER[kind] } };
  return { scenario: layout({ ...s, nodes: [...s.nodes, node] }), id };
}

export function removeNode(s: Scenario, id: string): Scenario {
  const out = clone(s);
  out.nodes = out.nodes.filter((n) => n.id !== id);
  for (const n of out.nodes) {
    const p = n.params as Record<string, unknown>;
    for (const k of REF_SINGLE) if (p[k] === id) delete p[k];
    for (const k of REF_MULTI) if (Array.isArray(p[k])) p[k] = (p[k] as string[]).filter((t) => t !== id);
  }
  return layout(out);
}

/** Liga (ou desliga, com `undefined`) um parâmetro de referência. Listas recebem o array inteiro. */
export function setLink(s: Scenario, id: string, param: LinkField['param'], value: string | string[] | undefined): Scenario {
  const out = clone(s);
  const n = out.nodes.find((x) => x.id === id);
  if (!n) return out;
  const p = n.params as Record<string, unknown>;
  if (value === undefined || value === '') delete p[param];
  else p[param] = value;
  return out;
}

/** Nós que podem ficar do outro lado da ligação (exclui o próprio nó). */
export function candidates(s: Scenario, id: string, f: LinkField) {
  return s.nodes.filter((n) => n.id !== id && f.accepts.includes(n.kind));
}

/** Avisos sobre a topologia: nós soltos que não recebem nem mandam nada útil. */
export function warnings(s: Scenario, w: typeof pt.lab.warn = pt.lab.warn, name: (n: NodeSpec) => string = (n) => n.label): string[] {
  const out: string[] = [];
  const pointed = new Set<string>();
  for (const n of s.nodes) {
    const p = n.params as Record<string, unknown>;
    for (const k of REF_SINGLE) if (typeof p[k] === 'string') pointed.add(p[k] as string);
    for (const k of REF_MULTI) for (const t of (p[k] as string[] | undefined) ?? []) pointed.add(t);
  }
  if (!s.nodes.some((n) => n.kind === 'client')) out.push(w.noUsers);
  for (const n of s.nodes) {
    if (n.kind === 'client' && !n.params.target) out.push(w.noTarget(name(n)));
    if (n.kind === 'lb' && !(n.params.targets ?? []).length) out.push(w.noTargets(name(n)));
    if ((n.kind === 'cache' || n.kind === 'limiter') && !n.params.downstream) out.push(w.noDownstream(name(n)));
    if (n.kind === 'queue' && !n.params.worker) out.push(w.noWorker(name(n)));
    if (n.kind !== 'client' && !pointed.has(n.id) && !n.params.replicaOf) out.push(w.noTraffic(name(n)));
  }
  return out;
}

// ---- guardar e compartilhar (roteiro 2, item 2) --------------------------------------------


const KINDS = new Set<NodeKind>(['client', 'lb', 'limiter', 'server', 'cache', 'queue', 'db', 'worker']);
const MAX_NODES = 40;
/** Versão do formato do arquivo/link. */
const FORMAT = 1;

type Plain = string | number | boolean | string[];
const isPlain = (v: unknown): v is Plain =>
  typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

/** Só o que difere dos padrões do motor e da máquina: arquivos e links pequenos. */
export function serialize(s: Scenario): { v: number; nodes: NodeSpec[] } {
  return {
    v: FORMAT,
    nodes: s.nodes.map((n) => {
      const base = { ...DEFAULTS[n.kind], ...machineParams(n.params.machine) } as Record<string, unknown>;
      const params: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(n.params)) {
        if (v === undefined || !isPlain(v)) continue;
        if (JSON.stringify(base[k]) === JSON.stringify(v)) continue;
        params[k] = v;
      }
      const out: NodeSpec = { id: n.id, kind: n.kind, label: n.label, x: Math.round(n.x), y: Math.round(n.y), params: params as NodeParams };
      if (n.down) out.down = true;
      if (n.group) out.group = n.group;
      return out;
    }),
  };
}

/**
 * Lê uma topologia de fora (arquivo ou link). Conteúdo de terceiros: valida tipos, limita o
 * tamanho e descarta o que não for dado simples. Devolve null se não der para usar.
 */
export function parseScenario(raw: unknown): Scenario | null {
  if (!raw || typeof raw !== 'object') return null;
  const nodes = (raw as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes) || nodes.length === 0 || nodes.length > MAX_NODES) return null;
  const out: NodeSpec[] = [];
  const ids = new Set<string>();
  for (const n of nodes) {
    if (!n || typeof n !== 'object') return null;
    const { id, kind, label, x, y, params, down, group } = n as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || ids.has(id)) return null;
    if (typeof kind !== 'string' || !KINDS.has(kind as NodeKind)) return null;
    ids.add(id);
    const clean: Record<string, unknown> = {};
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
        if (/^\w{1,40}$/.test(k) && isPlain(v)) clean[k] = v;
      }
    }
    out.push({
      id,
      kind: kind as NodeKind,
      label: typeof label === 'string' ? label.slice(0, 40) : id,
      x: typeof x === 'number' && Number.isFinite(x) ? x : COLUMN[kind as NodeKind],
      y: typeof y === 'number' && Number.isFinite(y) ? y : 280,
      params: clean as NodeParams,
      ...(down === true ? { down: true } : {}),
      ...(typeof group === 'string' ? { group: group.slice(0, 30) } : {}),
    });
  }
  return { nodes: out };
}

/** base64url de UTF-8 (para o link). */
const b64url = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** Trecho do link (`#t=…`) que carrega a topologia. */
export const encodeScenario = (s: Scenario) => `t=${b64url(JSON.stringify(serialize(s)))}`;

export function decodeScenario(hash: string): Scenario | null {
  const m = /(?:^#?|&)t=([\w-]{1,20000})/.exec(hash);
  if (!m) return null;
  try {
    return parseScenario(JSON.parse(unb64url(m[1])));
  } catch {
    return null;
  }
}
