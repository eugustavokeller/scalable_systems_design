import { PRESETS, controlsFor } from './Lab';
import { MACHINES } from '@/lib/sim/machines';

/** Rótulos curtos do Laboratório: nomes e descrições dos modelos, nós e controles do inspetor. */
export function labLabels(): string[] {
  const out: string[] = [];
  for (const p of PRESETS) {
    out.push(p.name, p.blurb);
    for (const n of p.scenario.nodes) {
      out.push(n.label);
      for (const c of controlsFor(n, true)) {
        out.push(c.label);
        if (c.type === 'select') for (const o of c.options) if (!MACHINES.some((m) => m.label === o.label)) out.push(o.label);
      }
    }
  }
  return out;
}
