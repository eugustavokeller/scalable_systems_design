import { useEffect, useState } from 'react';
import { api } from '@/lib/account';

interface Funnel {
  days: number;
  funnel: { step: string; label: string; n: number }[];
  events: { name: string; ref: string; n: number }[];
  daily: { day: string; name: string; n: number }[];
  lessons: Record<string, { started: number; done: number; steps: Record<string, number> }>;
}
export interface LessonInfo {
  slug: string;
  title: string;
  /** passos da lição, sem contar o quiz */
  steps: number;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const PERIODS = [7, 30, 90];

/**
 * Funil e abandono (ADR 0018). Os números vêm de /api/admin/funil: eventos sem cookie do site
 * e, para as lições, o progresso salvo nas contas (passo mais avançado de cada lição).
 */
export default function AdminFunnel({ lessons }: { lessons: LessonInfo[] }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Funnel | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    api<Funnel>(`/api/admin/funil?dias=${days}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Falhou.'));
  }, [days]);

  const top = data?.funnel[0]?.n ?? 0;
  // abandono: das contas que abriram a lição, quantas passaram da metade e quantas terminaram
  const rows = lessons
    .map((l, i) => {
      const s = data?.lessons[l.slug];
      if (!s) return null;
      const half = Object.entries(s.steps).reduce((n, [step, c]) => n + (Number(step) + 1 >= l.steps / 2 ? c : 0), 0);
      return { ...l, num: i + 1, started: s.started, half, done: s.done };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const worst = rows.filter((r) => r.started >= 5).sort((a, b) => a.done / a.started - b.done / b.started)[0];

  return (
    <section className="admin__section" aria-labelledby="adm-funil">
      <header>
        <h2 id="adm-funil">Funil</h2>
        <div className="segmented segmented--sm" role="radiogroup" aria-label="Período">
          {PERIODS.map((d) => (
            <button key={d} type="button" role="radio" aria-checked={days === d} className={days === d ? 'is-on' : ''} onClick={() => setDays(d)}>
              {d} dias
            </button>
          ))}
        </div>
      </header>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        !error && <div className="form" aria-busy="true" />
      ) : (
        <>
          <ol className="funnel">
            {data.funnel.map((f, i) => (
              <li key={f.step} className="funnel__step">
                <span className="funnel__bar" style={{ width: `${top ? Math.max(2, (f.n / top) * 100) : 2}%` }} />
                <b>{f.n.toLocaleString('pt-BR')}</b>
                <span>{f.label}</span>
                {i > 0 && <small>{pct(f.n, data.funnel[i - 1].n)} da etapa anterior</small>}
              </li>
            ))}
          </ol>
          <p className="muted admin__hint">
            Visitas e missões contam abas distintas (sem cookie); contas, checkouts e compras vêm do banco. Missão inclui as públicas, o desafio da semana e o
            Laboratório.
          </p>

          <h3 className="admin__sub">Abandono por lição</h3>
          {rows.length === 0 ? (
            <p className="muted">Ninguém abriu uma lição nesse período.</p>
          ) : (
            <>
              {worst && (
                <p className="muted admin__hint">
                  Maior abandono (com 5+ contas): lição {worst.num}, {worst.title}: {pct(worst.done, worst.started)} terminam.
                </p>
              )}
              <div className="admin__table">
                <table>
                  <thead>
                    <tr>
                      <th>Lição</th>
                      <th>Abriram</th>
                      <th>Passaram da metade</th>
                      <th>Terminaram</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.slug}>
                        <td>
                          {String(r.num).padStart(2, '0')} · {r.title}
                        </td>
                        <td>{r.started}</td>
                        <td>
                          {r.half} <small className="muted">{pct(r.half, r.started)}</small>
                        </td>
                        <td>
                          {r.done} <small className="muted">{pct(r.done, r.started)}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h3 className="admin__sub">Eventos</h3>
          {data.events.length === 0 ? (
            <p className="muted">Nenhum evento nesse período.</p>
          ) : (
            <div className="admin__table">
              <table>
                <thead>
                  <tr>
                    <th>Evento</th>
                    <th>Referência</th>
                    <th>Visitas</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((e) => (
                    <tr key={`${e.name}:${e.ref}`}>
                      <td>{e.name}</td>
                      <td>{e.ref || '—'}</td>
                      <td>{e.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
