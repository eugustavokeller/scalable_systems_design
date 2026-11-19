import { COL, spread } from '@/course/builders';
import type { NodeKind, NodeParams, NodeSpec, Scenario } from '@/lib/sim/types';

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
function nextName(s: Scenario, kind: NodeKind) {
  const used = new Set(s.nodes.map((n) => n.id));
  for (let i = 1; ; i++) {
    const id = `${kind}-${i}`;
    if (!used.has(id)) return { id, label: `${KIND_LABEL[kind]} ${i}` };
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

export function addNode(s: Scenario, kind: NodeKind): { scenario: Scenario; id: string } {
  const { id, label } = nextName(s, kind);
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
export function warnings(s: Scenario): string[] {
  const out: string[] = [];
  const pointed = new Set<string>();
  for (const n of s.nodes) {
    const p = n.params as Record<string, unknown>;
    for (const k of REF_SINGLE) if (typeof p[k] === 'string') pointed.add(p[k] as string);
    for (const k of REF_MULTI) for (const t of (p[k] as string[] | undefined) ?? []) pointed.add(t);
  }
  if (!s.nodes.some((n) => n.kind === 'client')) out.push('Sem usuários, ninguém manda pedidos.');
  for (const n of s.nodes) {
    if (n.kind === 'client' && !n.params.target) out.push(`${n.label} não envia para ninguém.`);
    if (n.kind === 'lb' && !(n.params.targets ?? []).length) out.push(`${n.label} não tem para quem distribuir.`);
    if ((n.kind === 'cache' || n.kind === 'limiter') && !n.params.downstream) out.push(`${n.label} não encaminha para ninguém: tudo vira erro.`);
    if (n.kind === 'queue' && !n.params.worker) out.push(`${n.label} não tem workers: as mensagens só acumulam.`);
    if (n.kind !== 'client' && !pointed.has(n.id) && !n.params.replicaOf) out.push(`${n.label} não recebe tráfego.`);
  }
  return out;
}
