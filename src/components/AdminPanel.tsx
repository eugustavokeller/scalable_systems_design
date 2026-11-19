import { useEffect, useState } from 'react';
import { api } from '@/lib/account';

interface Suggestion {
  id: number;
  created_at: string;
  lesson: string;
  step: number | null;
  kind: string;
  text: string;
  email: string | null;
  status: string;
}
interface Summary {
  users: number;
  paying: number;
  revenue: { currency: string; total: number; n: number }[];
  suggestionsOpen: number;
  suggestions: Suggestion[];
  purchases: { created_at: string; email: string; amount: number | null; currency: string | null; status: string }[];
}

const KEY = 'dss:admin';
const STATUS = ['nova', 'aceita', 'feita', 'descartada'];
const money = (cents: number | null, cur: string | null) =>
  cents === null ? '—' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: (cur ?? 'brl').toUpperCase() });
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** Painel de gestão: vendas e sugestões dos alunos. A senha (ADMIN_TOKEN) fica só nesta aba. */
export default function AdminPanel({ titles }: { titles: Record<string, string> }) {
  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'abertas' | 'todas'>('abertas');

  const load = async (t: string) => {
    try {
      setData(await api<Summary>('/api/admin/resumo', undefined, { authorization: `Bearer ${t}` }));
      setToken(t);
      setError(null);
      try {
        sessionStorage.setItem(KEY, t);
      } catch {
        /* ignore */
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falhou.');
      setToken(null);
    }
  };

  useEffect(() => {
    try {
      const t = sessionStorage.getItem(KEY);
      if (t) void load(t);
    } catch {
      /* ignore */
    }
  }, []);

  if (!token || !data) {
    return (
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void load(String(new FormData(e.currentTarget).get('token') ?? ''));
        }}
      >
        <h2>Entrar no painel</h2>
        <label htmlFor="admin-token">Senha (ADMIN_TOKEN do servidor)</label>
        <input id="admin-token" name="token" type="password" autoComplete="current-password" required />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="suggest__actions">
          <button className="btn btn--primary" type="submit">
            Entrar
          </button>
        </div>
      </form>
    );
  }

  const setStatus = async (id: number, status: string) => {
    await api(`/api/admin/sugestoes/${id}`, { status }, { authorization: `Bearer ${token}` });
    await load(token);
  };
  const list = data.suggestions.filter((s) => filter === 'todas' || s.status === 'nova' || s.status === 'aceita');

  return (
    <div className="dash">
      <dl className="dash__kpis">
        <div className="dash__kpi">
          <dt>Contas</dt>
          <dd>{data.users}</dd>
        </div>
        <div className="dash__kpi">
          <dt>Com acesso pago</dt>
          <dd>{data.paying}</dd>
        </div>
        <div className="dash__kpi">
          <dt>Receita</dt>
          <dd>{data.revenue.length ? data.revenue.map((r) => money(r.total, r.currency)).join(' + ') : '—'}</dd>
        </div>
        <div className="dash__kpi">
          <dt>Sugestões abertas</dt>
          <dd>{data.suggestionsOpen}</dd>
        </div>
      </dl>

      <section className="admin__section" aria-labelledby="adm-sug">
        <header>
          <h2 id="adm-sug">Sugestões dos alunos</h2>
          <div className="segmented segmented--sm" role="radiogroup" aria-label="Filtro">
            {(['abertas', 'todas'] as const).map((f) => (
              <button key={f} type="button" role="radio" aria-checked={filter === f} className={filter === f ? 'is-on' : ''} onClick={() => setFilter(f)}>
                {f}
              </button>
            ))}
          </div>
        </header>
        {list.length === 0 ? (
          <p className="muted">Nenhuma sugestão {filter === 'abertas' ? 'aberta' : ''}.</p>
        ) : (
          <ul className="admin__list">
            {list.map((s) => (
              <li key={s.id}>
                <div className="admin__meta">
                  <a href={`/licoes/${s.lesson}${s.step !== null ? `#passo-${s.step + 1}` : ''}`} target="_blank" rel="noopener">
                    {titles[s.lesson] ?? s.lesson}
                    {s.step !== null && ` · passo ${s.step + 1}`}
                  </a>
                  <span className="chip">{s.kind}</span>
                  <span>{when(s.created_at)}</span>
                  {s.email && <span>{s.email}</span>}
                </div>
                <p>{s.text}</p>
                <select value={s.status} aria-label="Status" onChange={(e) => void setStatus(s.id, e.target.value)}>
                  {STATUS.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="admin__section" aria-labelledby="adm-buy">
        <header>
          <h2 id="adm-buy">Compras</h2>
        </header>
        {data.purchases.length === 0 ? (
          <p className="muted">Nenhuma compra ainda.</p>
        ) : (
          <div className="admin__table">
            <table>
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>E-mail</th>
                  <th>Valor</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.purchases.map((p, i) => (
                  <tr key={i}>
                    <td>{when(p.created_at)}</td>
                    <td>{p.email}</td>
                    <td>{money(p.amount, p.currency)}</td>
                    <td>{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div>
        <button
          type="button"
          className="linkbtn"
          onClick={() => {
            try {
              sessionStorage.removeItem(KEY);
            } catch {
              /* ignore */
            }
            setToken(null);
            setData(null);
          }}
        >
          sair do painel
        </button>
      </div>
    </div>
  );
}
