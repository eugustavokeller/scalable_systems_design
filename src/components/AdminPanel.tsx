import { useEffect, useState } from 'react';
import { api } from '@/lib/account';
import AdminFunnel, { type LessonInfo } from './AdminFunnel';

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
  courtesy: number;
  revenue: { currency: string; total: number; n: number }[];
  suggestionsOpen: number;
  suggestions: Suggestion[];
  purchases: { created_at: string; email: string; amount: number | null; currency: string | null; status: string }[];
}

const STATUS = ['nova', 'aceita', 'feita', 'descartada'];
const money = (cents: number | null, cur: string | null) =>
  cents === null ? '—' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: (cur ?? 'brl').toUpperCase() });
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Painel de gestão: vendas e sugestões dos alunos. Acesso pela sessão de um e-mail de ADMIN_EMAILS:
 * o Caddy só entrega a página a quem é admin e cada /api/admin/* checa de novo (401 sem sessão, 403 sem ser admin).
 */
export default function AdminPanel({ titles, lessons }: { titles: Record<string, string>; lessons: LessonInfo[] }) {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [filter, setFilter] = useState<'abertas' | 'todas'>('abertas');
  const [grantMsg, setGrantMsg] = useState('');

  // a sessão (cookie) diz quem é: só e-mails de ADMIN_EMAILS passam
  const load = async () => {
    try {
      setData(await api<Summary>('/api/admin/resumo'));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falhou.');
      setData(null);
    } finally {
      setChecked(true);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (!data) {
    if (!checked) return <div className="form" aria-busy="true" />;
    return (
      <div className="form">
        <h2>Painel restrito</h2>
        <p>Entre com um e-mail de administrador (lista ADMIN_EMAILS no .env do servidor).</p>
        {error && error !== 'Não autorizado.' && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="suggest__actions">
          <a className="btn btn--primary" href="/entrar?volta=%2Fadmin">
            Entrar
          </a>
        </div>
      </div>
    );
  }

  const setStatus = async (id: number, status: string) => {
    await api(`/api/admin/sugestoes/${id}`, { status });
    await load();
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
          <dt>Compraram</dt>
          <dd>{data.paying}</dd>
        </div>
        <div className="dash__kpi">
          <dt>Cortesias</dt>
          <dd>{data.courtesy}</dd>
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

      <AdminFunnel lessons={lessons} />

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

      <section className="admin__section" aria-labelledby="adm-grant">
        <header>
          <h2 id="adm-grant">Acesso manual</h2>
        </header>
        <form
          className="admin__grant"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const access = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'liberar';
            try {
              await api('/api/admin/acesso', { email: f.get('email'), access });
              setGrantMsg(`Acesso ${access ? 'liberado' : 'revogado'} para ${f.get('email')}.`);
              await load();
            } catch (err) {
              setGrantMsg(err instanceof Error ? err.message : 'Falhou.');
            }
          }}
        >
          <input name="email" type="email" required placeholder="e-mail do aluno" aria-label="E-mail do aluno" />
          <button className="btn btn--sm btn--primary" type="submit" value="liberar">
            Liberar curso
          </button>
          <button className="btn btn--sm" type="submit" value="revogar">
            Revogar
          </button>
        </form>
        <p className="muted admin__hint">Para cortesias, parcerias ou testar sem Stripe. {grantMsg}</p>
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

    </div>
  );
}
