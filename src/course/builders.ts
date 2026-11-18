import type { NodeParams, NodeSpec } from '@/lib/sim/types';

/**
 * Construtores de nós: deixam as lições curtas e com posições consistentes.
 * O viewBox do diagrama é 1000 × 560. Convenção de colunas (esquerda → direita):
 *   clientes 90 · borda 290 · app 520 · cache 720 · dados 900
 */
export const COL = { client: 90, edge: 290, app: 520, cache: 720, data: 900 } as const;

type Opts = Partial<Omit<NodeSpec, 'kind' | 'params'>> & { params?: NodeParams };

const make =
  (kind: NodeSpec['kind'], defaults: { label: string; x: number }) =>
  (id: string, params: NodeParams = {}, opts: Opts = {}): NodeSpec => ({
    id,
    kind,
    label: opts.label ?? defaults.label,
    x: opts.x ?? defaults.x,
    y: opts.y ?? 280,
    down: opts.down,
    group: opts.group,
    params: { ...params, ...opts.params },
  });

export const users = make('client', { label: 'Usuários', x: COL.client });
export const lb = make('lb', { label: 'Load balancer', x: COL.edge });
export const server = make('server', { label: 'Servidor', x: COL.app });
export const cache = make('cache', { label: 'Cache', x: COL.cache });
export const db = make('db', { label: 'Banco', x: COL.data });
export const queue = make('queue', { label: 'Fila', x: COL.cache });
export const worker = make('worker', { label: 'Workers', x: COL.data });
export const limiter = make('limiter', { label: 'Rate limiter', x: COL.edge });

/** Distribui `n` posições verticais centradas em 280. */
export const spread = (n: number, gap = 130) =>
  Array.from({ length: n }, (_, i) => 280 + (i - (n - 1) / 2) * gap);

/** N servidores (a, b, c…) empilhados verticalmente na coluna do app. */
export function pool(n: number, params: NodeParams = {}, overrides: Record<string, Partial<NodeSpec>> = {}) {
  const ys = spread(n, n > 3 ? 105 : 130);
  return Array.from({ length: n }, (_, i) => {
    const id = String.fromCharCode(97 + i);
    const base = server(id, params, { label: `Servidor ${id.toUpperCase()}`, y: ys[i] });
    const o = overrides[id];
    return o ? { ...base, ...o, params: { ...base.params, ...o.params } } : base;
  });
}

export const ids = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + i));
