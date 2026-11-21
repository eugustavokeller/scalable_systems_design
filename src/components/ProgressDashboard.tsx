import { useRef, useState } from 'react';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';
import { courseStats, type LessonInfo } from '@/lib/stats';
import { computeGame, XP } from '@/lib/gamification';
import '@/styles/game.css';
import { hoursOf, intl, lessonPath, path, signinPath } from '@/i18n';
import { withLang, useLang, useT } from '@/i18n/react';

interface ChapterInfo {
  id: string;
  num: string;
  title: string;
  hue: string;
}

interface Props {
  chapters: ChapterInfo[];
  lessons: LessonInfo[];
  missionIds: string[];
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** Painel do aluno: calculado do progresso (no navegador e, com conta, também na conta), com backup em arquivo. */
function ProgressDashboard({ chapters, lessons, missionIds }: Props) {
  const lang = useLang();
  const t = useT().dash;
  const loc = intl(lang);
  const p = useProgress();
  // usar a conta aqui também liga a sincronização do progresso
  const signedIn = !!useAccount().email;
  const s = courseStats(p, lessons, missionIds);
  const g = computeGame(p, lessons, { chapters, missionIds, lang });
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  const byLesson = new Map(lessons.map((l, i) => [l.slug, { info: l, stats: s.lessons[i] }]));
  const hours = hoursOf(lang, s.minutesDone);

  const download = () => {
    const blob = new Blob([progress.export()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${t.backupFile}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg({ kind: 'good', text: t.downloaded });
  };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      if (f.size > 1_000_000) throw new Error(t.tooBig);
      progress.import(await f.text());
      setMsg({ kind: 'good', text: t.imported });
    } catch (e) {
      setMsg({ kind: 'bad', text: e instanceof Error ? e.message : t.readFail });
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  const next = lessons.find((l) => byLesson.get(l.slug)!.stats.state !== 'done');

  return (
    <div className="dash">
      <section className="game card" aria-labelledby="game-level">
        <div className="game__level">
          <p className="eyebrow">{t.level(g.level.index + 1)}</p>
          <h2 id="game-level">{g.level.name}</h2>
          <p className="game__xp">
            <b>{g.xp.toLocaleString(loc)} XP</b>
            {g.level.next ? t.toNext((g.level.next.min - g.xp).toLocaleString(loc), g.level.next.name) : t.maxLevel}
          </p>
          <span className="dash__bar game__bar" aria-hidden="true">
            <i style={{ width: `${Math.round(g.toNext * 100)}%` }} />
          </span>
        </div>
        <div className="game__streak" title={t.streakTitle}>
          <b>{g.streak.current}</b>
          <span>{t.streakDays(g.streak.current)}</span>
          <small className="muted">{g.streak.activeToday ? t.todayCounted : g.streak.current ? t.studyToday : t.totalDays(g.streak.totalDays)}</small>
        </div>
        <ul className="game__badges" aria-label={t.badges}>
          {g.badges.map((b) => (
            <li key={b.id} className={b.earned ? 'is-earned' : ''} title={b.description}>
              <span className="game-badge__mark" aria-hidden="true" />
              <span>{b.title}</span>
              <span className="sr-only">
                {b.earned ? t.earned : t.notYet}: {b.description}
              </span>
            </li>
          ))}
        </ul>
        <details className="game__rules">
          <summary>{t.howXp}</summary>
          <p className="muted">{t.xpRules(XP)}</p>
        </details>
      </section>

      <dl className="dash__kpis">
        <div className="dash__kpi">
          <dt>{t.lessons}</dt>
          <dd>
            {s.done}
            <small>/{s.total}</small>
          </dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${pct(s.done, s.total)}%` }} />
          </span>
        </div>
        <div className="dash__kpi">
          <dt>{t.challenges}</dt>
          <dd>
            {s.challengesDone}
            <small>/{s.challengesTotal}</small>
          </dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${pct(s.challengesDone, s.challengesTotal)}%` }} />
          </span>
        </div>
        <div className="dash__kpi">
          <dt>{t.quizRate}</dt>
          <dd>{s.quizRate === null ? '—' : `${Math.round(s.quizRate * 100)}%`}</dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${Math.round((s.quizRate ?? 0) * 100)}%` }} />
          </span>
        </div>
        <div className="dash__kpi">
          <dt>{t.missions}</dt>
          <dd>
            {s.missionsDone}
            <small>/{missionIds.length}</small>
          </dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${pct(s.missionsDone, missionIds.length)}%` }} />
          </span>
        </div>
      </dl>

      <div className={`dash__cert${s.complete ? ' dash__cert--ok' : ''}`}>
        {s.complete ? (
          <>
            <div>
              <b>{t.complete}</b>
              {t.completeText(hours, s.challengesDone)}
            </div>
            <a className="btn btn--primary" href={path(lang, 'certificate')}>
              {t.seeCert}
            </a>
          </>
        ) : (
          <>
            <div>
              <b>{t.certLabel}</b>
              {t.left(s.total - s.done)}
              {t.leftEnd}
            </div>
            {next && (
              <a className="btn" href={`${lessonPath(lang, next.slug)}${p.last?.slug === next.slug ? `#passo-${p.last.step + 1}` : ''}`}>
                {t.follow(next.title)}
              </a>
            )}
          </>
        )}
      </div>

      {chapters.map((ch) => {
        const ls = lessons.filter((l) => l.chapter === ch.id);
        if (!ls.length) return null;
        const d = ls.filter((l) => byLesson.get(l.slug)!.stats.state === 'done').length;
        return (
          <section className="dash__chapter" key={ch.id} style={{ ['--chapter' as string]: ch.hue }} aria-labelledby={`dc-${ch.id}`}>
            <header>
              <span className="chapter__num">{ch.num}</span>
              <h2 id={`dc-${ch.id}`}>{ch.title}</h2>
              <span className="dash__count">
                {d}/{ls.length}
              </span>
            </header>
            <ul>
              {ls.map((l) => {
                const st = byLesson.get(l.slug)!.stats;
                return (
                  <li key={l.slug} data-state={st.state}>
                    <a href={lessonPath(lang, l.slug)}>
                      <span className="dash__dot" aria-hidden="true" />
                      <span className="dash__title">{l.title}</span>
                      <span className="sr-only">{t.state[st.state]}</span>
                    </a>
                    <span className="dash__meta">
                      {st.challengesTotal > 0 && (
                        <span title={t.challengesTitle}>{t.challengesN(st.challengesDone, st.challengesTotal)}</span>
                      )}
                      <span title={t.bestQuiz}>{st.quiz === null ? t.quizPending : t.quizScore(st.quiz, st.quizTotal)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className="dash__backup" aria-labelledby="dash-backup">
        <h2 id="dash-backup">{t.backup}</h2>
        <p className="muted">
          {signedIn ? (
            t.backupSigned
          ) : (
            <>
              {t.backupLocal1}
              <a href={signinPath(lang, path(lang, 'progress'))}>{t.backupLocalLink}</a>
              {t.backupLocal2}
            </>
          )}
        </p>
        <div className="dash__actions">
          <button type="button" className="btn" onClick={download}>
            {t.download}
          </button>
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            {t.import}
          </button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => upload(e.target.files?.[0])} />
          <button
            type="button"
            className="linkbtn"
            onClick={() => confirm(signedIn ? t.resetSigned : t.resetLocal) && progress.reset()}
          >
            {t.reset}
          </button>
        </div>
        {msg && (
          <p className={`dash__msg dash__msg--${msg.kind}`} role="status">
            {msg.text}
          </p>
        )}
      </section>
    </div>
  );
}

export default withLang(ProgressDashboard);
