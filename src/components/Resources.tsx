import type { NodeMetrics, NodeParams } from '@/lib/sim/types';
import { decimal, dict, intl, type Lang } from '@/i18n';
import { useLang } from '@/i18n/react';

const LABEL = { cpu: 'CPU', gpu: 'GPU', ram: 'RAM', net: 'Rede', disk: 'Disco' } as const;
type Res = keyof typeof LABEL;

const dec = (v: number, lang: Lang) => (Number.isInteger(v) ? String(v) : decimal(lang, v, 1));
const mbps = (v: number, lang: Lang) => (v >= 1000 ? `${dec(v / 1000, lang)} Gbps` : `${dec(v, lang)} Mbps`);

/** Capacidade declarada de cada recurso (o que a máquina tem). */
function capacity(k: Res, p: NodeParams, lang: Lang): string {
  const t = dict(lang).sim;
  switch (k) {
    case 'cpu':
      return p.vcpu != null ? `${dec(p.vcpu, lang)} vCPU` : t.slots(p.concurrency ?? 1);
    case 'gpu':
      return t.gpu(p.concurrency ?? 1, p.batchMax ?? 1);
    case 'ram':
      return `${dec(p.ramGb ?? 0, lang)} GB`;
    case 'net':
      return mbps(p.netMbps ?? 0, lang);
    case 'disk':
      return `${(p.diskIops ?? 0).toLocaleString(intl(lang))} IOPS`;
  }
}

/** Nome do recurso no idioma. */
export const resourceLabel = (k: Res, lang: Lang) => dict(lang).sim.res[k] ?? LABEL[k];

const tone = (v: number) => (v < 0.7 ? 'good' : v < 0.9 ? 'warn' : 'bad');

/**
 * Uso de CPU, RAM, rede e disco de um nó (ADR 0009). Só mostra os recursos que o motor mede:
 * CPU sempre; os outros quando a máquina os declara.
 */
export function ResourceBars({ metrics, params, title }: { metrics: NodeMetrics | undefined; params: NodeParams; title?: string }) {
  const lang = useLang();
  const t = dict(lang).sim;
  const L = (k: Res) => resourceLabel(k, lang);
  const res = metrics?.res;
  if (!res) return null;
  const keys = (Object.keys(LABEL) as Res[]).filter((k) => res[k] != null);
  const pool = metrics?.pool;
  if (!keys.length && !pool) return null;
  return (
    <div className="resbars" aria-label={t.resourcesAria}>
      <p className="resbars__title">
        {title ?? t.resources}
        {metrics?.bottleneck && <span className="resbars__alert">{t.bottleneck(L(metrics.bottleneck))}</span>}
      </p>
      {keys.map((k) => {
        const v = res[k]!;
        return (
          <div key={k} className={`resbar resbar--${tone(v)}`}>
            <span className="resbar__label">{L(k)}</span>
            <span className="resbar__cap">{capacity(k, params, lang)}</span>
            <span className="resbar__track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={t.inUse(L(k))}>
              <span className="resbar__fill" style={{ width: `${Math.min(100, v * 100)}%` }} />
            </span>
            <span className="resbar__val">{Math.round(v * 100)}%</span>
          </div>
        );
      })}
      {pool && (
        <div className={`resbar resbar--${pool.size === 0 ? 'bad' : tone(pool.busy / pool.size)}`}>
          <span className="resbar__label">{t.connections}</span>
          <span className="resbar__cap">
            {t.inPool(pool.size)}
            {pool.waiting > 0 ? t.waiting(pool.waiting) : ''}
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
