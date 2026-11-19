import type { NodeMetrics, NodeParams } from '@/lib/sim/types';

const LABEL = { cpu: 'CPU', gpu: 'GPU', ram: 'RAM', net: 'Rede', disk: 'Disco' } as const;
type Res = keyof typeof LABEL;

const dec = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ','));
const mbps = (v: number) => (v >= 1000 ? `${dec(v / 1000)} Gbps` : `${dec(v)} Mbps`);

/** Capacidade declarada de cada recurso (o que a máquina tem). */
function capacity(k: Res, p: NodeParams): string {
  switch (k) {
    case 'cpu':
      return p.vcpu != null ? `${dec(p.vcpu)} vCPU` : `${p.concurrency ?? 1} vagas`;
    case 'gpu':
      return `${p.concurrency ?? 1} GPU · lote até ${p.batchMax ?? 1}`;
    case 'ram':
      return `${dec(p.ramGb ?? 0)} GB`;
    case 'net':
      return mbps(p.netMbps ?? 0);
    case 'disk':
      return `${(p.diskIops ?? 0).toLocaleString('pt-BR')} IOPS`;
  }
}

const tone = (v: number) => (v < 0.7 ? 'good' : v < 0.9 ? 'warn' : 'bad');

/**
 * Uso de CPU, RAM, rede e disco de um nó (ADR 0009). Só mostra os recursos que o motor mede:
 * CPU sempre; os outros quando a máquina os declara.
 */
export function ResourceBars({ metrics, params, title = 'Recursos' }: { metrics: NodeMetrics | undefined; params: NodeParams; title?: string }) {
  const res = metrics?.res;
  if (!res) return null;
  const keys = (Object.keys(LABEL) as Res[]).filter((k) => res[k] != null);
  const pool = metrics?.pool;
  if (!keys.length && !pool) return null;
  return (
    <div className="resbars" aria-label="Uso de recursos">
      <p className="resbars__title">
        {title}
        {metrics?.bottleneck && <span className="resbars__alert">gargalo: {LABEL[metrics.bottleneck]}</span>}
      </p>
      {keys.map((k) => {
        const v = res[k]!;
        return (
          <div key={k} className={`resbar resbar--${tone(v)}`}>
            <span className="resbar__label">{LABEL[k]}</span>
            <span className="resbar__cap">{capacity(k, params)}</span>
            <span className="resbar__track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={`${LABEL[k]} em uso`}>
              <span className="resbar__fill" style={{ width: `${Math.min(100, v * 100)}%` }} />
            </span>
            <span className="resbar__val">{Math.round(v * 100)}%</span>
          </div>
        );
      })}
      {pool && (
        <div className={`resbar resbar--${pool.size === 0 ? 'bad' : tone(pool.busy / pool.size)}`}>
          <span className="resbar__label">Conexões</span>
          <span className="resbar__cap">
            {pool.size} no pool{pool.waiting > 0 ? ` · ${pool.waiting} esperando` : ''}
          </span>
          <span className="resbar__track" aria-hidden="true">
            <span className="resbar__fill" style={{ width: `${pool.size ? Math.min(100, (pool.busy / pool.size) * 100) : 100}%` }} />
          </span>
          <span className="resbar__val">
            {pool.busy}/{pool.size}
          </span>
        </div>
      )}
    </div>
  );
}

export const RESOURCE_LABEL = LABEL;
