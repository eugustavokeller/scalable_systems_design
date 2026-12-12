import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { edgesOf, type Edge } from '@/lib/sim/engine';
import type { Sim } from '@/lib/sim/engine';
import type { NodeSpec, Scenario, SlotStats, Snapshot } from '@/lib/sim/types';
import { fmtMs, fmtNum } from '@/lib/metrics';
import { iconPath } from './Icon';
import { resourceLabel } from './Resources';
import { dict, type Lang } from '@/i18n';
import { useLang } from '@/i18n/react';
import { localizeNote } from '@/i18n/notes';
import { label as tr } from '@/i18n/labels';

export const VIEW_W = 1000;
export const VIEW_H = 560;
const NW = 200;
const NH = 82;
const MAX_PARTICLES = 170;
/** Coordenadas de autoria são abstratas; esticamos o eixo x para dar respiro às arestas. */
const SX = 1.1;
const PAD = 36;
const ASPECT = VIEW_W / VIEW_H;

const px = (n: NodeSpec) => n.x * SX;

/** viewBox ajustado ao conteúdo, mantendo a proporção (o palco não muda de altura entre passos). */
function fitBox(nodes: NodeSpec[], compact = false) {
  if (!nodes.length) return { x: 0, y: 0, w: VIEW_W, h: VIEW_H };
  if (compact) {
    // celular: só o retângulo do conteúdo, sem completar a proporção do palco (que vira faixa vazia)
    const x0 = Math.min(...nodes.map((n) => px(n) - NW / 2)) - PAD / 2;
    const x1 = Math.max(...nodes.map((n) => px(n) + NW / 2)) + PAD / 2;
    const y0 = Math.min(...nodes.map((n) => n.y - NH / 2)) - PAD;
    const y1 = Math.max(...nodes.map((n) => n.y + NH / 2)) + PAD;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  let x0 = Math.min(...nodes.map((n) => px(n) - NW / 2)) - PAD;
  let x1 = Math.max(...nodes.map((n) => px(n) + NW / 2)) + PAD;
  let y0 = Math.min(...nodes.map((n) => n.y - NH / 2)) - PAD;
  let y1 = Math.max(...nodes.map((n) => n.y + NH / 2)) + PAD;
  let w = x1 - x0;
  let h = y1 - y0;
  // nunca aproximar demais: topologias pequenas não viram cards gigantes
  const minW = 760;
  if (w < minW) {
    x0 -= (minW - w) / 2;
    w = minW;
  }
  if (w / h > ASPECT) {
    const nh = w / ASPECT;
    y0 -= (nh - h) / 2;
    h = nh;
  } else {
    const nw = h * ASPECT;
    x0 -= (nw - w) / 2;
    w = nw;
  }
  x1 = x0 + w;
  y1 = y0 + h;
  return { x: x0, y: y0, w, h };
}

/**
 * Colunas densas (ex.: 10 serviços num fan-out) ficariam com cards sobrepostos. Se dois nós da
 * mesma coluna estão mais perto que a altura de um card, estica o eixo y em volta do centro
 * (o enquadramento depois aproxima o conjunto). Só afeta o desenho.
 */
function spaced(nodes: NodeSpec[]): NodeSpec[] {
  const byX = new Map<number, number[]>();
  for (const n of nodes) byX.set(n.x, [...(byX.get(n.x) ?? []), n.y]);
  let minGap = Infinity;
  for (const ys of byX.values()) {
    ys.sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) minGap = Math.min(minGap, ys[i] - ys[i - 1]);
  }
  const need = NH + 16;
  if (!(minGap < need) || minGap <= 0) return nodes;
  const k = need / minGap;
  const cy = (Math.min(...nodes.map((n) => n.y)) + Math.max(...nodes.map((n) => n.y))) / 2;
  return nodes.map((n) => ({ ...n, y: cy + (n.y - cy) * k }));
}

const clip = (s: string, n = 24) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Nome em até duas linhas, quebrando entre palavras; o resto vira reticências. */
function wrap(s: string, n = 18): string[] {
  if (s.length <= n) return [s];
  const words = s.split(' ');
  let a = '';
  let i = 0;
  while (i < words.length && (a ? `${a} ${words[i]}` : words[i]).length <= n) a = a ? `${a} ${words[i++]}` : words[i++];
  if (!a) return [clip(s, n)];
  return [a, clip(words.slice(i).join(' '), n)];
}

/** Largura útil dentro do card (barra de vagas e de uso). */
const INNER_W = NW - 28;
const QUEUE_DOTS = 10;

const KIND_HUE: Record<NodeSpec['kind'], string> = {
  client: 'var(--hue-slate)',
  lb: 'var(--hue-blue)',
  server: 'var(--hue-teal)',
  cache: 'var(--hue-amber)',
  db: 'var(--hue-violet)',
  queue: 'var(--hue-sand)',
  worker: 'var(--hue-green)',
  limiter: 'var(--hue-rose)',
};

const KIND_ICON: Record<NodeSpec['kind'], string> = {
  client: 'users',
  lb: 'lb',
  server: 'server',
  cache: 'cache',
  db: 'db',
  queue: 'queue',
  worker: 'worker',
  limiter: 'limiter',
};


function edgePath(a: NodeSpec, b: NodeSpec): string {
  const ax = px(a);
  const bx = px(b);
  const dx = bx - ax;
  const dy = b.y - a.y;
  if (Math.abs(dx) > NW * 0.75) {
    const s = Math.sign(dx);
    const x1 = ax + (s * NW) / 2;
    const x2 = bx - (s * NW) / 2;
    const m = (x1 + x2) / 2;
    return `M${x1},${a.y} C${m},${a.y} ${m},${b.y} ${x2},${b.y}`;
  }
  const s = Math.sign(dy) || 1;
  const y1 = a.y + (s * NH) / 2;
  const y2 = b.y - (s * NH) / 2;
  const bend = 46;
  return `M${ax + 30},${y1} C${ax + 30 + bend},${(y1 + y2) / 2} ${bx + 30 + bend},${(y1 + y2) / 2} ${bx + 30},${y2}`;
}

function subtitle(n: NodeSpec, snap: Snapshot | null, sim: Sim | null, lang: Lang): string {
  const m = snap?.nodes[n.id];
  if (!m) return '';
  const t = dict(lang).sim;
  // números no formato do idioma (fmtNum/fmtMs saem com vírgula)
  const N = (v: number | null) => (lang === 'pt' ? fmtNum(v) : fmtNum(v).replace(',', '.'));
  const MS = (v: number | null) => (lang === 'pt' ? fmtMs(v) : fmtMs(v).replace(',', '.'));
  if (m.note) return localizeNote(m.note, lang);
  if (m.down) return t.down;
  if (m.inactive) return t.idle;
  if (m.bottleneck) return t.bottleneck(resourceLabel(m.bottleneck, lang));
  const p = (k: keyof NodeSpec['params']) => sim?.getParam(n.id, k) ?? n.params[k];
  switch (n.kind) {
    case 'client':
      return `${N(p('rps') as number)} req/s`;
    case 'lb':
      return m.scaled
        ? `${t.on(m.scaled.on)}${m.scaled.booting ? t.booting(m.scaled.booting) : ''}`
        : `${t.strategy[p('strategy') as string] ?? t.strategy['round-robin']}${p('healthChecks') ? ' · health' : ''}`;
    case 'cache':
      return t.hit(Math.round((m.hitRate ?? 0) * 100), N(m.queue));
    case 'queue':
      return `${t.queued(N(m.backlog ?? 0))}${m.jobP95 != null ? ` · ${MS(m.jobP95)}` : ''}`;
    case 'limiter':
      return p('enabled') ? t.perClient(p('perClientRps') as number) : t.off;
    case 'db':
      return `${N(m.rps)}/s${m.stale ? t.stale(Math.round(m.stale * 100)) : ''}${m.queue ? t.queue(m.queue) : ''}`;
    default: {
      const br = m.breaker && m.breaker !== 'closed' ? t.breaker(m.breaker === 'open') : '';
      const sl = sim?.slots(n.id);
      // com vagas desenhadas, o texto diz quantas estão em uso e quantas só esperam; a fila tem desenho próprio
      if (sl) return `${sl.wait ? `${sl.work + sl.wait}/${sl.cap}${t.waitingDep(sl.wait)}` : t.slotsUsed(sl.work, sl.cap)}${br}`;
      return `${t.busy(Math.round(m.util * 100))}${m.queue ? t.queue(m.queue) : ''}${br}`;
    }
  }
}

const utilTone = (u: number) => (u < 0.7 ? 'var(--good)' : u < 0.9 ? 'var(--warn)' : 'var(--bad)');

interface Particle {
  el: SVGElement;
  /** Pacote andando numa aresta; sem `path`, é um sinal parado em `at` (ex.: ✕ de recusa). */
  path?: SVGPathElement;
  at?: { x: number; y: number };
  len: number;
  reverse: boolean;
  start: number;
  dur: number;
}

/** Vagas em fila de células: verde trabalhando, âmbar presa esperando o próximo salto, cinza livre. */
function SlotBar({ sl }: { sl: SlotStats }) {
  const gap = sl.cap <= 16 ? 2 : sl.cap <= 32 ? 1.5 : 1;
  const w = (INNER_W - gap * (sl.cap - 1)) / sl.cap;
  return (
    <g className="slots">
      {Array.from({ length: sl.cap }, (_, i) => (
        <rect
          key={i}
          x={i * (w + gap)}
          width={w}
          height="8"
          rx={Math.min(2, w / 2)}
          className={i < sl.work ? 'slot slot--work' : i < sl.work + sl.wait ? 'slot slot--wait' : 'slot'}
        />
      ))}
    </g>
  );
}

/** Fila na entrada do nó, acima do card: um ponto por pedido esperando vaga, com o limite em contorno. */
function QueueTray({ queued, max, label }: { queued: number; max: number; label: string }) {
  const slots = Math.min(QUEUE_DOTS, Math.max(queued, max));
  if (!slots) return null;
  const step = 10;
  const dotsW = slots * step;
  const textW = label.length * 7 + 12;
  const w = dotsW + textW + 8;
  return (
    <g className="qtray" transform={`translate(${NW - 10 - w},-26)`}>
      <rect className="qtray__bg" width={w} height="18" rx="9" />
      <text className="qtray__label" x="9" y="12.5">
        {label}
      </text>
      {Array.from({ length: slots }, (_, i) => (
        <circle
          key={i}
          cx={textW + 4 + i * step}
          cy="9"
          r="3.4"
          className={i < queued ? 'qdot' : 'qdot qdot--free'}
        />
      ))}
    </g>
  );
}

interface Props {
  scenario: Scenario;
  simRef: RefObject<Sim | null>;
  snap: Snapshot | null;
  epoch: number;
  speed: number;
  highlight?: string[];
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  ariaLabel?: string;
  /** Em telas estreitas, enquadra só o conteúdo (o palco da lição rola de lado; veja global.css). */
  compactOnMobile?: boolean;
}

const NARROW = '(max-width: 720px)';
function useNarrow(enabled: boolean) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const mq = matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [enabled]);
  return enabled && narrow;
}

export function SimView({ scenario, simRef, snap, epoch, speed, highlight = [], selected, onSelect, ariaLabel, compactOnMobile = false }: Props) {
  const compact = useNarrow(compactOnMobile);
  const lang = useLang();
  const t = dict(lang).sim;
  const nodes = useMemo(() => spaced(scenario.nodes), [scenario]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const edges = useMemo(() => edgesOf(scenario), [scenario]);
  const pathRefs = useRef(new Map<string, SVGPathElement>());
  const layer = useRef<SVGGElement>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const reduced = useRef(false);

  useEffect(() => {
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  // Animação dos pacotes: DOM imperativo (sem re-render do React a cada quadro).
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.replaceChildren();
    const alive: Particle[] = [];
    const lens = new Map<SVGPathElement, number>();
    const ns = 'http://www.w3.org/2000/svg';
    let raf = 0;

    const spawn = (h: ReturnType<Sim['drainHops']>[number], now: number) => {
      const fwd = pathRefs.current.get(`${h.from}>${h.to}`);
      const back = pathRefs.current.get(`${h.to}>${h.from}`);
      const path = fwd ?? back;
      if (!path) return;
      const reverse = !fwd;
      let len = lens.get(path);
      if (len === undefined) {
        len = path.getTotalLength();
        lens.set(path, len);
      }
      let el: SVGElement;
      if (h.kind === 'heavy' && h.dir === 'req') {
        el = document.createElementNS(ns, 'rect');
        el.setAttribute('width', '11');
        el.setAttribute('height', '11');
        el.setAttribute('rx', '2.5');
        el.setAttribute('x', '-5.5');
        el.setAttribute('y', '-5.5');
      } else {
        el = document.createElementNS(ns, 'circle');
        el.setAttribute('r', h.kind === 'ping' ? '4.5' : h.dir === 'res' ? '3.2' : '4.4');
      }
      el.setAttribute('class', `pkt pkt--${h.dir === 'res' ? (h.ok ? 'ok' : 'fail') : h.kind}`);
      g.appendChild(el);
      const fromClient = byId.get(h.dir === 'req' ? h.from : h.to)?.kind === 'client';
      const slow = speedRef.current < 0.3 ? 1.8 : 1;
      // duração proporcional à latência do salto (no ritmo da simulação), com piso para o olho acompanhar
      const floor = (fromClient ? 520 : 340) * slow;
      const dur = Math.min(1600, Math.max(floor, (h.ms ?? 1) / Math.max(0.05, speedRef.current)));
      alive.push({ el, path, len, reverse, start: now, dur });
    };

    // recusa (fila cheia, sem vaga, descarte): um ✕ aparece sobre a fila do nó que recusou
    const lastPop = new Map<string, number>();
    const pop = (id: string, now: number) => {
      const n = byId.get(id);
      if (!n || now - (lastPop.get(id) ?? 0) < 220) return;
      lastPop.set(id, now);
      const el = document.createElementNS(ns, 'path');
      el.setAttribute('d', 'M-4,-4 L4,4 M4,-4 L-4,4');
      el.setAttribute('class', 'pkt-x');
      g.appendChild(el);
      alive.push({ el, at: { x: px(n) + NW / 2 - 18, y: n.y - NH / 2 - 17 }, len: 0, reverse: false, start: now, dur: 700 });
    };

    const frame = (now: number) => {
      const sim = simRef.current;
      if (sim) {
        const hops = sim.drainHops();
        if (!reduced.current && hops.length) {
          const room = MAX_PARTICLES - alive.length;
          const keep = room <= 0 ? 0 : Math.min(1, room / hops.length);
          for (const h of hops) {
            if (h.dir === 'res' && !h.ok && (h.code === '503' || h.code === 'full')) pop(h.from, now);
            if (Math.random() < keep) spawn(h, now);
          }
        }
      }
      for (let i = alive.length - 1; i >= 0; i--) {
        const p = alive[i];
        const f = (now - p.start) / p.dur;
        if (f >= 1) {
          p.el.remove();
          alive.splice(i, 1);
          continue;
        }
        if (!p.path) {
          const at = p.at!;
          p.el.setAttribute('transform', `translate(${at.x},${(at.y - f * 10).toFixed(1)}) scale(${(1 + f * 0.5).toFixed(2)})`);
          p.el.setAttribute('opacity', (1 - f).toFixed(2));
          continue;
        }
        const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
        const pt = p.path.getPointAtLength(p.len * (p.reverse ? 1 - e : e));
        p.el.setAttribute('transform', `translate(${pt.x.toFixed(1)},${pt.y.toFixed(1)})`);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      g.replaceChildren();
    };
  }, [epoch, simRef, byId]);

  const sim = simRef.current;
  const box = useMemo(() => fitBox(nodes, compact), [nodes, compact]);

  return (
    <svg
      className="simview"
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      // no celular o diagrama ganha largura mínima proporcional ao conteúdo e rola de lado (global.css)
      style={{ ['--view-w' as string]: Math.round(box.w) }}
      role="img"
      aria-label={ariaLabel ?? t.diagramAria}
      onClick={(e) => {
        if (e.target === e.currentTarget) onSelect?.(null);
      }}
    >
      <defs>
        <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill="var(--bg-grid)" />
        </pattern>
      </defs>
      <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="url(#dots)" pointerEvents="none" />

      <g className="edges">
        {edges.map((e: Edge) => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b) return null;
          const dead = !!snap?.nodes[e.to]?.down || !!snap?.nodes[e.from]?.down || snap?.nodes[e.to]?.healthy === false;
          return (
            <path
              key={`${e.from}>${e.to}`}
              ref={(el) => {
                if (el) pathRefs.current.set(`${e.from}>${e.to}`, el);
                else pathRefs.current.delete(`${e.from}>${e.to}`);
              }}
              d={edgePath(a, b)}
              className={`edge edge--${e.style}${dead ? ' edge--dead' : ''}`}
            />
          );
        })}
      </g>

      <g ref={layer} className="particles" />

      <g className="nodes">
        {nodes.map((n) => {
          const m = snap?.nodes[n.id];
          const down = !!m?.down;
          const unhealthy = m?.healthy === false && !down;
          const util = n.kind === 'server' || n.kind === 'db' || n.kind === 'worker' ? (m?.util ?? 0) : null;
          const sl = util != null && !down && !m?.inactive ? (sim?.slots(n.id) ?? null) : null;
          const name = tr(n.label, lang);
          const lines = wrap(name);
          const cls = [
            'node',
            `node--${n.kind}`,
            down && 'is-down',
            unhealthy && 'is-out',
            highlight.includes(n.id) && 'is-hl',
            selected === n.id && 'is-sel',
            onSelect && 'is-clickable',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <g
              key={n.id}
              className={cls}
              transform={`translate(${px(n) - NW / 2},${n.y - NH / 2})`}
              style={{ ['--hue' as string]: KIND_HUE[n.kind] }}
              onClick={onSelect ? () => onSelect(n.id) : undefined}
              tabIndex={onSelect ? 0 : undefined}
              role={onSelect ? 'button' : undefined}
              aria-label={onSelect ? t.inspect(name) : undefined}
              onKeyDown={
                onSelect
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect(n.id);
                      }
                    }
                  : undefined
              }
            >
              <title>{`${name}: ${subtitle(n, snap, sim, lang)}`}</title>
              <rect className="node__card" width={NW} height={NH} rx="14" />
              <rect className="node__hue" x="0" y="14" width="3" height={NH - 28} rx="1.5" />
              <g transform="translate(14,15) scale(0.9)">
                <rect className="node__iconbg" x="-3" y="-3" width="30" height="30" rx="8" />
                <path d={iconPath(KIND_ICON[n.kind])} className="node__icon" />
              </g>
              {lines.length === 1 ? (
                <text className="node__label" x="52" y="31">
                  {lines[0]}
                </text>
              ) : (
                <text className="node__label node__label--2" x="52" y="24">
                  <tspan x="52">{lines[0]}</tspan>
                  <tspan x="52" dy="16">
                    {lines[1]}
                  </tspan>
                </text>
              )}
              <text className="node__sub" x="52" y={lines.length === 1 ? 50 : 57}>
                {clip(subtitle(n, snap, sim, lang), 21)}
              </text>
              {sl && (
                <g transform={`translate(14,${NH - 17})`}>
                  <SlotBar sl={sl} />
                </g>
              )}
              {util != null && !down && !sl && (
                <g transform={`translate(14,${NH - 12})`}>
                  <rect className="node__bar" width={INNER_W} height="5" rx="2.5" />
                  <rect
                    width={Math.max(2, INNER_W * util)}
                    height="5"
                    rx="2.5"
                    fill={utilTone(util)}
                    style={{ transition: 'width 300ms var(--ease-out)' }}
                  />
                </g>
              )}
              {util != null && !down && m && (m.queue > 0 || ((sl?.queueMax ?? 0) > 0 && (sl?.queueMax ?? 0) <= QUEUE_DOTS)) && (
                <QueueTray queued={m.queue} max={sl?.queueMax ?? 0} label={t.queueTray(m.queue)} />
              )}
              {down && (
                <g transform={`translate(${NW - 22},12)`} className="node__badge node__badge--down">
                  <circle r="9" cx="0" cy="0" />
                  <path d="M-3.5,-3.5 L3.5,3.5 M3.5,-3.5 L-3.5,3.5" />
                </g>
              )}
              {unhealthy && (
                <text className="node__flag" x={NW - 12} y="18" textAnchor="end">
                  {t.outOfPool}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
