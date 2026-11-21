import { metricDef, metricValue, type Level } from '@/lib/metrics';
import type { Snapshot, WatchKey } from '@/lib/sim/types';
import { useLang, useT } from '@/i18n/react';

function Sparkline({ values, tone }: { values: (number | null)[]; tone: Level }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 2) return <svg className="spark" viewBox="0 0 100 28" aria-hidden="true" />;
  const n = values.length - 1 || 1;
  const max = Math.max(...pts.map((p) => p[1]));
  const min = Math.min(0, ...pts.map((p) => p[1]));
  const span = max - min || 1;
  const xy = pts.map(([i, v]) => [(i / n) * 100, 26 - ((v - min) / span) * 23] as const);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const area = `${d}L${xy[xy.length - 1][0].toFixed(1)},28L${xy[0][0].toFixed(1)},28Z`;
  return (
    <svg className={`spark spark--${tone}`} viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <path d={area} className="spark__area" />
      <path d={d} className="spark__line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function MetricCard({ k, snap, history }: { k: WatchKey; snap: Snapshot | null; history: Snapshot[] }) {
  const def = metricDef(k, useLang());
  const v = snap ? metricValue(snap, k) : null;
  const level: Level = def.level?.(v) ?? 'none';
  return (
    <div className={`metric metric--${level}`} title={def.hint}>
      <div className="metric__top">
        <span className="metric__label">{def.label}</span>
        {level !== 'none' && <span className="metric__dot" aria-hidden="true" />}
      </div>
      <div className="metric__value" aria-live="off">
        {def.fmt(v)}
      </div>
      <Sparkline values={history.map((s) => metricValue(s, k))} tone={level} />
    </div>
  );
}

export function MetricStrip({ keys, snap, history }: { keys: WatchKey[]; snap: Snapshot | null; history: Snapshot[] }) {
  const t = useT();
  return (
    <div className="metrics" role="group" aria-label={t.sim.metricsAria}>
      {keys.map((k) => (
        <MetricCard key={k} k={k} snap={snap} history={history} />
      ))}
    </div>
  );
}
