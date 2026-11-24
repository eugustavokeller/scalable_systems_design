import { useEffect, useState } from 'react';
import Lab from './Lab';
import { Icon } from './Icon';
import { getMission } from '@/course/missions';
import { weeklyMission } from '@/course/practice';
import { growth } from '@/i18n/growth';
import { label } from '@/i18n/labels';
import { path } from '@/i18n';
import { withLang, useLang } from '@/i18n/react';
import { track } from '@/lib/track';

const bestKey = (week: string) => `dss:desafio:${week}`;
const readBest = (week: string) => {
  try {
    const v = Number(localStorage.getItem(bestKey(week)));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
};

/**
 * Desafio da semana (ADR 0018): a missão da semana, aberta sem conta. Cumpriu, o resultado é o custo
 * mensal da arquitetura, e o link de compartilhar (/r/<semana>/<missão>/<custo>) é respondido pela API
 * com as tags Open Graph do resultado ("Resolvi com US$ 840").
 * A semana depende da data, então é calculada no navegador (o HTML estático não sabe o dia).
 */
function WeeklyChallenge() {
  const lang = useLang();
  const g = growth(lang).challenge;
  const [w, setW] = useState<ReturnType<typeof weeklyMission> | null>(null);
  const [result, setResult] = useState<{ cost: number; valid: boolean } | null>(null);
  const [best, setBest] = useState<number | null>(null);
  const [friend, setFriend] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const cur = weeklyMission();
    setW(cur);
    setBest(readBest(cur.week));
    const q = new URLSearchParams(location.search);
    const de = Number(q.get('de'));
    if (q.get('m') === cur.mission && Number.isInteger(de) && de > 0) setFriend(de);
  }, []);
  if (!w) return <div className="challenge-page__loading" aria-busy="true" />;
  const m = getMission(w.mission)!;
  const title = label(m.title, lang);
  const days = Math.max(1, Math.ceil((w.endsAt - Date.now()) / 86400_000));
  const shareUrl = result ? `${location.origin}${lang === 'en' ? '/en' : ''}/r/${w.week}/${m.id}/${result.cost}` : '';
  const shareText = result ? g.shareText(growth(lang).usd(result.cost), title) : '';
  const copy = async () => {
    track('desafio_link', `copiar:${m.id}`);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setNotice(g.copied);
    } catch {
      setNotice(shareUrl);
    }
  };
  const share = async () => {
    track('desafio_link', `nativo:${m.id}`);
    try {
      await navigator.share({ title: g.title, text: shareText, url: shareUrl });
    } catch {
      /* cancelou */
    }
  };

  return (
    <div className="challenge-page">
      <div className="challenge-page__meta">
        <p className="eyebrow">{g.eyebrow(w.week)}</p>
        <span className="chip">{g.endsIn(days)}</span>
        {best !== null && <span className="chip chip--good">{g.best(growth(lang).usd(best))}</span>}
      </div>
      {friend !== null && <p className="dash__msg dash__msg--good">{g.friend(growth(lang).usd(friend))}</p>}

      {result && (
        <section className={`card challenge-result${result.valid ? '' : ' is-void'}`} aria-live="polite">
          {result.valid ? (
            <>
              <p className="challenge-result__cost">{g.solved(growth(lang).usd(result.cost))}</p>
              <p className="muted">{g.solvedLead}</p>
              <div className="challenge-result__share">
                <button type="button" className="btn btn--primary" onClick={copy}>
                  {g.copy}
                </button>
                {typeof navigator !== 'undefined' && 'share' in navigator && (
                  <button type="button" className="btn" onClick={share}>
                    {g.share}
                  </button>
                )}
                <a
                  className="btn"
                  target="_blank"
                  rel="noopener"
                  onClick={() => track('desafio_link', `linkedin:${m.id}`)}
                  href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`}
                >
                  {g.linkedin}
                </a>
                <a
                  className="btn"
                  target="_blank"
                  rel="noopener"
                  onClick={() => track('desafio_link', `x:${m.id}`)}
                  href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`}
                >
                  {g.x}
                </a>
              </div>
              {notice && (
                <p className="muted challenge-result__notice" role="status">
                  {notice}
                </p>
              )}
              <p className="challenge-result__next">
                {g.next}{' '}
                <a href={`${path(lang, 'home')}#programa`}>
                  {g.nextCta} <Icon name="right" size={14} />
                </a>
              </p>
            </>
          ) : (
            <p>{g.sawSolution}</p>
          )}
        </section>
      )}

      <Lab
        lang={lang}
        where="desafio"
        missions={[m.id]}
        initial={m.id}
        onSolved={(_, cost, sawSolution) => {
          if (sawSolution) return setResult({ cost, valid: false });
          setResult({ cost, valid: true });
          track('desafio_ok', m.id);
          const prev = readBest(w.week);
          if (prev === null || cost < prev) {
            try {
              localStorage.setItem(bestKey(w.week), String(cost));
            } catch {
              /* sem storage: vale só nesta visita */
            }
            setBest(cost);
          }
        }}
      />

      <section className="challenge-page__rules">
        <h2 className="h3">{g.rules}</h2>
        <ul>
          {g.rulesList.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default withLang(WeeklyChallenge);
