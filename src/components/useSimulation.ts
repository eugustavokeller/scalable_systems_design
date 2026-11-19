import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScriptEvent } from '@/course/types';
import { Sim } from '@/lib/sim/engine';
import type { NodeParams, Scenario, Snapshot } from '@/lib/sim/types';

export interface SimOptions {
  scenario: Scenario;
  /** ms de simulação por ms real. */
  speed: number;
  playing: boolean;
  warmupMs?: number;
  script?: ScriptEvent[];
  /** Muda → recria a simulação do zero. */
  resetKey: unknown;
  /** Aplicado logo após criar a simulação (ex.: estado salvo dos controles). */
  init?: (sim: Sim) => void;
}

export interface SimEvent {
  label: string;
  at: number;
}

export const SPEEDS = [
  { v: 0.12, label: '0,1×', title: 'Câmera lenta' },
  { v: 0.4, label: '0,4×', title: 'Normal' },
  { v: 1.5, label: '1,5×', title: 'Rápido' },
];

const SNAPSHOT_EVERY_MS = 250;
const HISTORY = 90;

/**
 * Dono do ciclo de vida da simulação: cria, aquece, roda no rAF,
 * dispara eventos do roteiro e publica snapshots + histórico para as sparklines.
 */
export function useSimulation({ scenario, speed, playing, warmupMs = 3000, script, resetKey, init }: SimOptions) {
  const simRef = useRef<Sim | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [events, setEvents] = useState<SimEvent[]>([]);
  const [epoch, setEpoch] = useState(0);
  const [rev, setRev] = useState(0);
  const live = useRef({ speed, playing });
  live.current = { speed, playing };
  /** Avança a simulação até `target` disparando, em ordem e no instante certo, os eventos do roteiro. */
  const runTo = useRef<((target: number) => void) | null>(null);

  useEffect(() => {
    const sim = new Sim(structuredClone(scenario));
    init?.(sim);
    sim.advance(warmupMs);
    sim.drainHops();
    const t0 = sim.now;
    const pending = [...(script ?? [])].sort((a, b) => a.at - b.at);
    simRef.current = sim;
    setEpoch((e) => e + 1);
    setEvents([]);
    const first = sim.snapshot();
    setSnap(first);
    setHistory([first]);

    const advanceScripted = (target: number) => {
      while (pending.length && t0 + pending[0].at <= target) {
        const ev = pending.shift()!;
        sim.advanceTo(t0 + ev.at);
        ev.run(sim);
        setEvents((es) => [...es, { label: ev.label, at: ev.at }]);
        setRev((r) => r + 1);
      }
      sim.advanceTo(target);
    };
    runTo.current = advanceScripted;

    let raf = 0;
    let last = performance.now();
    let sinceSnap = 0;
    const frame = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const { speed: sp, playing: pl } = live.current;
      if (pl) {
        advanceScripted(sim.now + dt * sp);
        sinceSnap += dt;
        if (sinceSnap >= SNAPSHOT_EVERY_MS) {
          sinceSnap = 0;
          const s = sim.snapshot();
          setSnap(s);
          setHistory((h) => (h.length >= HISTORY ? [...h.slice(1), s] : [...h, s]));
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      runTo.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const setParam = useCallback(<K extends keyof NodeParams>(id: string, key: K, value: NodeParams[K]) => {
    simRef.current?.setParam(id, key, value);
    setRev((r) => r + 1);
  }, []);

  const setDown = useCallback((id: string, down: boolean) => {
    simRef.current?.setDown(id, down);
    setRev((r) => r + 1);
  }, []);

  /**
   * Avança rápido (sem animação) para ver o regime estável. Os eventos do roteiro que caem no
   * intervalo disparam cada um no seu instante, como se o relógio tivesse corrido.
   */
  const fastForward = useCallback((ms: number) => {
    const sim = simRef.current;
    if (!sim) return;
    if (runTo.current) runTo.current(sim.now + ms);
    else sim.advance(ms);
    sim.drainHops();
    const s = sim.snapshot();
    setSnap(s);
    setHistory((h) => [...h.slice(-(HISTORY - 1)), s]);
  }, []);

  return { simRef, snap, history, events, epoch, rev, setParam, setDown, fastForward };
}
