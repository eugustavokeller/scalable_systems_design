import { useId } from 'react';
import type { Control } from '@/course/types';
import type { Sim } from '@/lib/sim/engine';
import type { NodeParams } from '@/lib/sim/types';
import { intl } from '@/i18n';
import { useLang, useT } from '@/i18n/react';

interface Api {
  sim: Sim | null;
  setParam: <K extends keyof NodeParams>(id: string, key: K, value: NodeParams[K]) => void;
  setDown: (id: string, down: boolean) => void;
}

export function Switch({ checked, onChange, label, tone }: { checked: boolean; onChange: (v: boolean) => void; label: string; tone?: 'danger' }) {
  return (
    <label className={`switch${tone ? ` switch--${tone}` : ''}`}>
      <span className="switch__label">{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
    </label>
  );
}

function Slider({ c, api }: { c: Extract<Control, { type: 'slider' }>; api: Api }) {
  const id = useId();
  const lang = useLang();
  const v = Number(api.sim?.getParam(c.node, c.param) ?? c.min);
  const pct = ((v - c.min) / (c.max - c.min)) * 100;
  return (
    <div className="ctl ctl--slider">
      <label htmlFor={id} className="ctl__row">
        <span className="ctl__label">{c.label}</span>
        <output className="ctl__value">
          {v.toLocaleString(intl(lang))}
          {c.unit ? <small>{c.unit}</small> : null}
        </output>
      </label>
      <input
        id={id}
        type="range"
        min={c.min}
        max={c.max}
        step={c.step}
        value={v}
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => api.setParam(c.node, c.param, Number(e.target.value) as never)}
      />
    </div>
  );
}

function Select({ c, api }: { c: Extract<Control, { type: 'select' }>; api: Api }) {
  const t = useT();
  const raw = api.sim?.getParam(c.node, c.param);
  // muitas opções (ex.: o catálogo de máquinas): lista suspensa, sem fingir uma escolha quando não há valor
  if (c.options.length > 4) {
    return (
      <label className="ctl">
        <span className="ctl__label">{c.label}</span>
        <select
          className="ctl__select"
          value={raw == null ? '' : String(raw)}
          onChange={(e) => e.target.value && api.setParam(c.node, c.param, e.target.value as never)}
        >
          {raw == null && <option value="">{t.sim.notDeclared}</option>}
          {c.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const v = String(raw ?? c.options[0].value);
  return (
    <div className="ctl">
      <span className="ctl__label">{c.label}</span>
      <div className="segmented" role="radiogroup" aria-label={c.label}>
        {c.options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={v === o.value}
            className={v === o.value ? 'is-on' : ''}
            onClick={() => api.setParam(c.node, c.param, o.value as never)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ControlList({ controls, api }: { controls: Control[]; api: Api }) {
  const t = useT();
  const downs = controls.filter((c) => c.type === 'down');
  const rest = controls.filter((c) => c.type !== 'down');
  return (
    <div className="controls">
      {rest.map((c, i) => {
        if (c.type === 'slider') return <Slider key={i} c={c} api={api} />;
        if (c.type === 'select') return <Select key={i} c={c} api={api} />;
        if (c.type === 'toggle')
          return (
            <Switch
              key={i}
              label={c.label}
              checked={!!api.sim?.getParam(c.node, c.param)}
              onChange={(v) => api.setParam(c.node, c.param, v as never)}
            />
          );
        return null;
      })}
      {downs.length > 0 && (
        <div className="ctl">
          <span className="ctl__label">{t.sim.failure}</span>
          <div className="chaos">
            {downs.map((c) => {
              const down = !!api.sim?.isDown(c.node);
              return (
                <button
                  key={c.node}
                  type="button"
                  className={`chaos__btn${down ? ' is-down' : ''}`}
                  aria-pressed={down}
                  onClick={() => api.setDown(c.node, !down)}
                >
                  <span className="chaos__dot" aria-hidden="true" />
                  {c.label}
                  <small>{down ? t.sim.down : t.sim.up}</small>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
