import { useEffect, useState } from 'react';
import { api, useAccount } from '@/lib/account';
import { TEAM_MAX_SEATS, TEAM_MIN_SEATS, teamSeat } from '@/lib/paywall';
import { SUPPORT_EMAIL } from '@/lib/site';
import { path } from '@/i18n';
import { growth } from '@/i18n/growth';
import { useLang } from '@/i18n/react';
import { visitId } from '@/lib/track';
import '@/styles/growth.css';

/**
 * Plano para times (ADR 0019). `TeamBuy` fica na página de compra: escolhe os assentos e abre o
 * checkout com quantidade. `TeamAdmin` fica em /conta para o dono: assentos, convites e remoção.
 */
export function TeamBuy() {
  const lang = useLang();
  const g = growth(lang).team;
  const a = useAccount();
  const price = teamSeat(lang);
  const [seats, setSeats] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // sem preço no build ou sem o preço por assento na API: a seção não aparece
  if (!price || (a.status === 'ok' && !a.teams)) return null;
  const valid = Number.isInteger(seats) && seats >= TEAM_MIN_SEATS && seats <= TEAM_MAX_SEATS;
  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/api/checkout', { lang, plan: 'time', seats, v: visitId() });
      location.href = url;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <section className="card team-buy" id="times" aria-labelledby="times-title">
      <p className="eyebrow">{g.eyebrow}</p>
      <h2 id="times-title">{g.title}</h2>
      <p className="muted">{g.lead}</p>
      <p className="buy__price">{g.perSeat(price.label)}</p>
      <div className="team-buy__packs" role="group" aria-label={g.seatsLabel}>
        {g.packs.map((n) => (
          <button key={n} type="button" className={`btn btn--sm${seats === n ? ' btn--primary' : ''}`} aria-pressed={seats === n} onClick={() => setSeats(n)}>
            {g.pack(n)}
          </button>
        ))}
        <label className="muted">
          {g.seatsLabel}{' '}
          <input
            type="number"
            min={TEAM_MIN_SEATS}
            max={TEAM_MAX_SEATS}
            value={Number.isNaN(seats) ? '' : seats}
            onChange={(e) => setSeats(Math.floor(Number(e.target.value)))}
          />
        </label>
      </div>
      <p className="team-buy__total">{valid ? g.total(price.total(seats)) : g.min(TEAM_MIN_SEATS)}</p>
      <ul className="buy__list">
        {g.list.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <button type="button" className="btn btn--primary btn--lg" disabled={!valid || busy || a.status === 'loading'} onClick={buy}>
        {busy ? g.opening : g.buy(valid ? seats : TEAM_MIN_SEATS)}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="muted buy__fine">{g.contact(SUPPORT_EMAIL)}</p>
    </section>
  );
}

interface TeamView {
  seats: number;
  used: number;
  members: { email: string; you: boolean; joined: boolean; lessonsDone: number }[];
}

export function TeamAdmin() {
  const lang = useLang();
  const g = growth(lang).teamAdmin;
  const [team, setTeam] = useState<TeamView | null>(null);
  const [emails, setEmails] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  useEffect(() => {
    api<{ team: TeamView | null }>('/api/time')
      .then((r) => setTeam(r.team))
      .catch(() => setTeam(null));
  }, []);
  if (!team) return null;
  const run = async (fn: () => Promise<{ team: TeamView | null; added?: number }>, ok: (r: { added?: number }) => string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setTeam(r.team);
      setMsg({ kind: 'good', text: ok(r) });
    } catch (e) {
      setMsg({ kind: 'bad', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="form team-admin" aria-labelledby="time-title">
      <h2 id="time-title">{g.title}</h2>
      <p className="muted">{g.seats(team.used, team.seats)}</p>
      {msg && <p className={`dash__msg dash__msg--${msg.kind}`}>{msg.text}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => api('/api/time/convites', { emails, lang }),
            (r) => {
              setEmails('');
              return g.sent(r.added ?? 0);
            },
          );
        }}
      >
        <label className="ctl__label" htmlFor="time-emails">
          {g.invite}
        </label>
        <textarea id="time-emails" value={emails} placeholder={g.invitePlaceholder} onChange={(e) => setEmails(e.target.value)} />
        <div className="suggest__actions">
          <button type="submit" className="btn btn--primary" disabled={busy || !emails.trim() || team.used >= team.seats}>
            {g.send}
          </button>
          <a className="btn" href={`${path(lang, 'buy')}#times`}>
            {g.buyMore}
          </a>
        </div>
      </form>
      <ul className="team-admin__list">
        {team.members.map((m) => (
          <li key={m.email}>
            <span>
              {m.email}
              {m.you && <span className="muted"> ({g.you})</span>}
            </span>
            <span className={`chip${m.joined ? ' chip--good' : ''}`}>{m.joined ? g.joined : g.pending}</span>
            <span className="muted">{g.progress(m.lessonsDone)}</span>
            <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run(() => api('/api/time/remover', { email: m.email }), () => g.removed)}>
              {g.remove}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
