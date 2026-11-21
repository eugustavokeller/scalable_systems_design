import { lb, pool, users } from '@/course/builders';
import type { Scenario } from '@/lib/sim/types';
import { Icon } from './Icon';
import { MetricStrip } from './Metrics';
import { SimView } from './SimView';
import { useSimulation } from './useSimulation';
import { withLang, useT } from '@/i18n/react';

const SCENARIO: Scenario = {
  nodes: [
    users('users', { target: 'lb', rps: 140 }, { x: 130 }),
    lb('lb', { targets: ['a', 'b', 'c'], strategy: 'least-conn', healthChecks: true }, { x: 470 }),
    ...pool(3).map((n) => ({ ...n, x: 830 })),
  ],
};

/** Demonstração viva na home: em 5 segundos o visitante já mexeu em algo. */
function HeroDemo() {
  const t = useT().demo;
  const sim = useSimulation({ scenario: SCENARIO, speed: 0.4, playing: true, resetKey: 0 });
  const rps = Number(sim.simRef.current?.getParam('users', 'rps') ?? 140);
  const bDown = !!sim.simRef.current?.isDown('b');

  return (
    <div className="hero-demo card">
      <div className="hero-demo__canvas">
        <SimView scenario={SCENARIO} simRef={sim.simRef} snap={sim.snap} epoch={sim.epoch} speed={0.4} />
      </div>
      <div className="hero-demo__controls">
        <label className="hero-demo__slider">
          <span>
            {t.traffic} <b>{rps} req/s</b>
          </span>
          <input
            type="range"
            min={20}
            max={420}
            step={10}
            value={rps}
            style={{ ['--pct' as string]: `${((rps - 20) / 400) * 100}%` }}
            onChange={(e) => sim.setParam('users', 'rps', Number(e.target.value))}
          />
        </label>
        <button type="button" className={`chaos__btn${bDown ? ' is-down' : ''}`} aria-pressed={bDown} onClick={() => sim.setDown('b', !bDown)}>
          <span className="chaos__dot" aria-hidden="true" />
          {bDown ? t.up : t.down}
          <Icon name={bDown ? 'reset' : 'zap'} size={14} />
        </button>
      </div>
      <MetricStrip keys={['p95', 'errorRate', 'throughput']} snap={sim.snap} history={sim.history} />
    </div>
  );
}

export default withLang(HeroDemo);
