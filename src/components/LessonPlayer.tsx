import { useCallback, useEffect, useRef, useState } from 'react';
import { chaptersIn, getLesson, lessonsIn, neighbors } from '@/course/curriculum';
import { decimal, dict, lessonPath, path, type Lang } from '@/i18n';
import { growth } from '@/i18n/growth';
import { label } from '@/i18n/labels';
import { missionForLesson } from '@/course/practice';
import { withLang, useLang } from '@/i18n/react';
import { playerHoldMs, type Challenge, type Lesson, type StepKind } from '@/course/types';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';
import { PAYWALL, PREVIEW_STEPS, stepLocked } from '@/lib/paywall';
import { computeGame, gameDelta } from '@/lib/gamification';
import { toLessonInfo } from '@/lib/lessonInfo';
import { MISSIONS, getMission } from '@/course/missions';
import '@/styles/game.css';
import '@/styles/growth.css';

const gameNow = (lang: Lang) =>
  computeGame(progress.get(), lessonsIn(lang).map(toLessonInfo), {
    chapters: chaptersIn(lang).map(({ id, title }) => ({ id, title })),
    missionIds: MISSIONS.map((m) => m.id),
    lang,
  });
import { Paywall } from './Paywall';
import type { Snapshot } from '@/lib/sim/types';
import { ControlList } from './Controls';
import { Icon } from './Icon';
import { MetricStrip } from './Metrics';
import { metricDef, metricValue } from '@/lib/metrics';
import { track } from '@/lib/track';
import { Quiz } from './Quiz';
import { rich } from './RichText';
import { SimView } from './SimView';
import { ResourceBars } from './Resources';
import { SPEEDS, useSimulation } from './useSimulation';

/** Ícone de cada tipo de passo (o nome vem do dicionário: t.lesson.kind). */
export const KIND: Record<StepKind, { icon: string }> = {
  problema: { icon: 'alert' },
  solucao: { icon: 'sparkles' },
  tecnica: { icon: 'wrench' },
  experimento: { icon: 'flask' },
  desafio: { icon: 'target' },
};

const CALLOUT = {
  alerta: { icon: 'alert' },
  dica: { icon: 'bulb' },
  ideia: { icon: 'sparkles' },
};

function useChallenge(ch: Challenge | undefined, snap: Snapshot | null, resetKey: unknown, onSolve: () => void) {
  const since = useRef<number | null>(null);
  const [solved, setSolved] = useState(false);
  const [held, setHeld] = useState(0);
  useEffect(() => {
    since.current = null;
    setSolved(false);
    setHeld(0);
  }, [resetKey]);
  const pass = ch && snap ? ch.conditions.map((c) => c.test(snap)) : [];
  useEffect(() => {
    if (!ch || !snap || solved) return;
    if (pass.every(Boolean)) {
      since.current ??= snap.t;
      // O hold do player vem de `playerHoldMs` (src/course/types.ts): o holdMs do desafio
      // limitado a PLAYER_HOLD_MS, a mesma regra que os testes usam para julgar os desafios.
      const h = Math.min(1, (snap.t - since.current) / playerHoldMs(ch));
      setHeld(h);
      if (h >= 1) {
        setSolved(true);
        onSolve();
      }
    } else {
      since.current = null;
      setHeld(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap]);
  return { pass, solved, held };
}

/**
 * Acesso pago: no site público, os passos pagos chegam como stubs (só título). Para quem tem acesso,
 * a lição completa é carregada de /conteudo/<slug>.js, que o servidor só entrega com sessão válida.
 */
function useFullLesson(base: Lesson, access: boolean, lang: Lang): { lesson: Lesson | null; failed: boolean } {
  const needsFull = base.steps.some((s) => s.locked);
  const [state, setState] = useState<{ lesson: Lesson | null; failed: boolean }>({ lesson: null, failed: false });
  useEffect(() => {
    if (!needsFull || !access || state.lesson) return;
    let alive = true;
    // a versão traduzida vem pronta de /conteudo/<idioma>/<slug>.js (scripts/split-lessons.mjs)
    const file = lang === 'pt' || base.untranslated ? `/conteudo/${base.slug}.js` : `/conteudo/${lang}/${base.slug}.js`;
    import(/* @vite-ignore */ file)
      .then((m: { lesson?: Lesson }) => alive && m.lesson && setState({ lesson: m.lesson, failed: false }))
      .catch(() => alive && setState({ lesson: null, failed: true }));
    return () => {
      alive = false;
    };
  }, [needsFull, access, base.slug, base.untranslated, lang, state.lesson]);
  return state;
}

function LessonPlayer({ slug }: { slug: string }) {
  const lang = useLang();
  const T = dict(lang);
  const t = T.lesson;
  const base = getLesson(slug, lang)!;
  const account = useAccount();
  const full = useFullLesson(base, account.access, lang);
  const lesson = full.lesson ?? base;
  const chapter = chaptersIn(lang).find((c) => c.id === lesson.chapter)!;
  const { next } = neighbors(slug, lang);
  const all = lessonsIn(lang);
  const total = lesson.steps.length;
  const [index, setIndex] = useState(0); // total = quiz
  const [runs, setRuns] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(lesson.steps[0].speed ?? 0.4);
  const [finished, setFinished] = useState<number | null>(null);
  const [gained, setGained] = useState<ReturnType<typeof gameDelta> | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const prog = useProgress();
  // bloqueado pela regra (sem acesso) ou porque o conteúdo pago ainda não chegou (stub)
  const isLocked = (i: number) =>
    stepLocked({ paywall: PAYWALL, access: account.access, slug: lesson.slug, index: i }) ||
    (i >= total ? base.steps.some((s) => s.locked) && !full.lesson : !!lesson.steps[i]?.locked);
  const loadingFull = account.access && base.steps.some((st) => st.locked) && !full.lesson && !full.failed;
  const locked = isLocked(index);

  const onQuiz = index >= total;
  const step = lesson.steps[Math.min(index, total - 1)];
  const resetKey = `${index}:${runs}`;

  const sim = useSimulation({
    scenario: step.scenario,
    speed,
    playing,
    warmupMs: step.warmupMs,
    script: step.script,
    resetKey,
  });

  const ch = useChallenge(step.challenge, sim.snap, resetKey, () => progress.challenge(slug, index));

  const go = useCallback(
    (i: number) => {
      const n = Math.max(0, Math.min(total, i));
      setIndex(n);
      const s = lesson.steps[n];
      if (s) setSpeed(s.speed ?? 0.4);
      setPlaying(true);
      const hash = n >= total ? '#quiz' : `#passo-${n + 1}`;
      if (location.hash !== hash) history.replaceState(null, '', hash);
      if (n < total) progress.visit(slug, n);
    },
    [lesson, slug, total],
  );

  // passo inicial a partir da URL (deep link compartilhável)
  useEffect(() => {
    const fromHash = (initial: boolean) => {
      const m = location.hash.match(/^#passo-(\d+)$/);
      if (m) go(Number(m[1]) - 1);
      else if (location.hash === '#quiz') go(total);
      else if (initial) progress.visit(slug, 0);
      else return;
      if (!initial) window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    fromHash(true);
    const onHash = () => fromHash(false);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // atalhos de teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable], .palette') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === ' ' && !onQuiz && !t.closest('button')) setPlaying((p) => !p);
      else if (e.key.toLowerCase() === 'r' && !onQuiz) setRuns((r) => r + 1);
      else if (e.key.toLowerCase() === 'f' && !onQuiz) toggleFullscreen();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.().catch(() => {});
  };

  const applySolution = () => {
    for (const s of step.challenge?.solution ?? []) {
      if (s.param === 'down') sim.setDown(s.node, s.value as boolean);
      else sim.setParam(s.node, s.param, s.value as never);
    }
  };

  // paywall: conta no funil e leva o foco para o cartão (quem usa teclado ou leitor de tela fica sabendo)
  const showPaywall = locked && !(account.status === 'loading' || loadingFull);
  useEffect(() => {
    if (!showPaywall) return;
    track('paywall', slug);
    document.getElementById('paywall-title')?.focus({ preventScroll: true });
  }, [showPaywall, slug]);

  // resumo das métricas para leitor de tela: a cada 20 s e quando um desafio é cumprido
  const [spoken, setSpoken] = useState('');
  const summary = () =>
    sim.snap
      ? step.watch
          .slice(0, 3)
          .map((k) => `${metricDef(k, lang).label}: ${metricDef(k, lang).fmt(metricValue(sim.snap!, k))}`)
          .join(', ')
      : '';
  const summaryRef = useRef(summary);
  summaryRef.current = summary;
  useEffect(() => {
    if (locked || onQuiz) return;
    const t = setInterval(() => setSpoken(summaryRef.current()), 20_000);
    return () => clearInterval(t);
  }, [locked, onQuiz, index]);

  const api = { sim: sim.simRef.current, setParam: sim.setParam, setDown: sim.setDown };
  const challengeDone = !!prog.challenges[`${slug}:${index}`];

  return (
    <div className="player" style={{ ['--chapter' as string]: chapter.hue }}>
      <nav className="steps" aria-label={t.stepsNav}>
        {lesson.steps.map((s, i) => {
          const seen = (prog.seen[slug] ?? -1) >= i;
          return (
            <button
              key={i}
              type="button"
              className={`steps__item${i === index ? ' is-current' : ''}${seen ? ' is-seen' : ''}${isLocked(i) ? ' is-locked' : ''}`}
              onClick={() => go(i)}
              aria-current={i === index ? 'step' : undefined}
              title={`${i + 1}. ${s.title}`}
            >
              <span className="steps__bar" />
              <span className="steps__label">
                <Icon name={isLocked(i) ? 'lock' : KIND[s.kind].icon} size={13} stroke={2} />
                {s.title}
                {isLocked(i) && <span className="sr-only">{t.lockedSr}</span>}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          className={`steps__item steps__item--quiz${onQuiz ? ' is-current' : ''}${prog.done[slug] ? ' is-seen' : ''}${isLocked(total) ? ' is-locked' : ''}`}
          onClick={() => go(total)}
          title={isLocked(total) ? t.quizLocked : t.quizTitle}
        >
          <span className="steps__bar" />
          <span className="steps__label">
            <Icon name={isLocked(total) ? 'lock' : 'check'} size={13} stroke={2.2} />
            {t.quiz}
          </span>
        </button>
      </nav>

      {locked ? (
        <Paywall remaining={total - PREVIEW_STEPS} email={account.email} loading={account.status === 'loading' || loadingFull} />
      ) : onQuiz ? (
        <section className="card quizcard">
          <p className="eyebrow">{t.review(lesson.quiz.length)}</p>
          <h2 className="h2">{t.whatStuck}</h2>
          <p className="lead">{t.quizLead}</p>
          {finished === null ? (
            <Quiz
              questions={lesson.quiz}
              onFinish={(score) => {
                const before = gameNow(lang);
                progress.finish(slug, score);
                setGained(gameDelta(before, gameNow(lang)));
                setFinished(score);
              }}
            />
          ) : (
            <div className="finish">
              <div className="finish__badge">
                <Icon name="check" size={28} stroke={2.4} />
              </div>
              <h3>{t.done}</h3>
              <p>
                {t.score(finished, lesson.quiz.length)}
                {gained && gained.xp > 0 ? ` +${gained.xp} XP.` : ''}
              </p>
              {gained && (gained.levelUp || gained.badges.length > 0) && (
                <ul className="game-gain" aria-label={t.newBadges}>
                  {gained.levelUp && (
                    <li className="game-gain__level">
                      {t.newLevel}
                      <b>{gained.levelUp}</b>
                    </li>
                  )}
                  {gained.badges.map((b) => (
                    <li key={b.id}>
                      <span className="game-badge__mark" aria-hidden="true">
                        <Icon name="check" size={12} stroke={2.6} />
                      </span>
                      <b>{b.title}</b> <span className="muted">{b.description}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="finish__actions">
                {all.every((l) => prog.done[l.slug]) && (
                  <a className="btn btn--primary" href={path(lang, 'certificate')}>
                    {t.certificate}
                  </a>
                )}
                {next ? (
                  <a className="btn btn--primary" href={lessonPath(lang, next.slug)}>
                    {t.nextLesson}
                    {next.title} <Icon name="right" size={16} />
                  </a>
                ) : (
                  <a className="btn btn--primary" href={path(lang, 'lab')}>
                    {t.openLab} <Icon name="flask" size={16} />
                  </a>
                )}
                <a className="btn" href={`${path(lang, 'app')}#curso`}>
                  {t.seeCourse}
                </a>
              </div>
            </div>
          )}
          <Practice slug={slug} lang={lang} />
        </section>
      ) : (
        <div className="player__grid">
          <section className="card stage" ref={stageRef} aria-label={t.simulation}>
            <div className="stage__bar">
              <div className="stage__status">
                <span className={`live${playing ? ' is-on' : ''}`} />
                {playing ? t.simulating : t.paused}
                {sim.snap && <span className="stage__clock">t = {decimal(lang, sim.snap.t / 1000, 1)} s</span>}
              </div>
              <div className="stage__tools">
                <button type="button" className="iconbtn" onClick={() => setPlaying((p) => !p)} title={playing ? t.pause : t.resume}>
                  <Icon name={playing ? 'pause' : 'play'} size={15} />
                </button>
                <div className="segmented segmented--sm" role="radiogroup" aria-label={t.speed}>
                  {SPEEDS.map((s, i) => (
                    <button key={s.v} type="button" role="radio" aria-checked={speed === s.v} className={speed === s.v ? 'is-on' : ''} title={T.sim.speeds[i] ?? s.title} onClick={() => setSpeed(s.v)}>
                      {lang === 'pt' ? s.label : s.label.replace(',', '.')}
                    </button>
                  ))}
                </div>
                <button type="button" className="iconbtn" onClick={() => sim.fastForward(10_000)} title={t.skip}>
                  <Icon name="zap" size={15} />
                </button>
                <button type="button" className="iconbtn" onClick={() => setRuns((r) => r + 1)} title={t.restart}>
                  <Icon name="reset" size={15} />
                </button>
                <button type="button" className="iconbtn" onClick={toggleFullscreen} title={t.fullscreen}>
                  <Icon name="expand" size={15} />
                </button>
              </div>
            </div>
            <p className="sr-only" aria-live="polite">
              {spoken}
            </p>
            <div className="stage__canvas">
              <SimView
                scenario={step.scenario}
                simRef={sim.simRef}
                snap={sim.snap}
                epoch={sim.epoch}
                speed={speed}
                highlight={step.highlight}
                ariaLabel={t.diagram(step.title)}
                compactOnMobile
              />
            </div>
            <p className="stage__hint" aria-hidden="true">
              {t.scrollHint}
            </p>
            {sim.events.length > 0 && (
              <ol className="ticker" aria-live="polite">
                {sim.events.slice(-3).map((e, i) => (
                  <li key={`${e.at}-${i}`}>
                    <span>t+{decimal(lang, e.at / 1000, 1)} s</span> {e.label}
                  </li>
                ))}
              </ol>
            )}
            <div className="legend" aria-hidden="true">
              <span><i className="lg lg--read" />{t.legend.req}</span>
              <span><i className="lg lg--write" />{t.legend.write}</span>
              <span><i className="lg lg--heavy" />{t.legend.heavy}</span>
              <span><i className="lg lg--ok" />{t.legend.ok}</span>
              <span><i className="lg lg--fail" />{t.legend.fail}</span>
              <span><i className="lg lg--work" />{t.legend.work}</span>
              <span><i className="lg lg--wait" />{t.legend.wait}</span>
              <span><i className="lg lg--queued" />{t.legend.queued}</span>
            </div>
          </section>

          <aside className="card narrative" key={index}>
            <p className={`kind kind--${step.kind}`}>
              <Icon name={KIND[step.kind].icon} size={14} stroke={2} />
              {t.kind[step.kind]}
              <span className="kind__count">
                {index + 1} / {total}
              </span>
            </p>
            <h2 className="narrative__title">{step.title}</h2>
            <div className="prose">
              {step.body.map((p, i) => (
                <p key={i}>{rich(p, lang)}</p>
              ))}
            </div>
            {step.callout && (
              <div className={`callout callout--${step.callout.kind}`}>
                <Icon name={CALLOUT[step.callout.kind].icon} size={16} />
                <div>
                  <b>{t.callout[step.callout.kind]}</b>
                  <p>{rich(step.callout.text, lang)}</p>
                </div>
              </div>
            )}

            {step.challenge && (
              <div className={`challenge${ch.solved ? ' is-solved' : ''}`}>
                <div className="challenge__head">
                  <Icon name={ch.solved ? 'check' : 'target'} size={16} stroke={2.2} />
                  <b role={ch.solved ? 'status' : undefined}>{ch.solved ? t.challengeDone : t.challenge}</b>
                  {challengeDone && !ch.solved && <span className="chip chip--good">{t.alreadyDone}</span>}
                </div>
                <p>{rich(step.challenge.goal, lang)}</p>
                <ul className="challenge__conds">
                  {step.challenge.conditions.map((c, i) => (
                    <li key={i} className={ch.pass[i] ? 'is-pass' : ''}>
                      <Icon name={ch.pass[i] ? 'check' : 'x'} size={13} stroke={2.4} />
                      {c.label}
                    </li>
                  ))}
                </ul>
                {!ch.solved && (
                  <div className="challenge__hold" aria-label={t.hold}>
                    <span style={{ width: `${ch.held * 100}%` }} />
                  </div>
                )}
                {!ch.solved && (
                  <button type="button" className="linkbtn" onClick={applySolution}>
                    {t.showSolution}
                  </button>
                )}
              </div>
            )}

            {step.resources?.map((id) => {
              const node = step.scenario.nodes.find((n) => n.id === id);
              return (
                <div key={id} className="tryit">
                  <ResourceBars
                    title={t.resources(node?.label ?? id)}
                    metrics={sim.snap?.nodes[id]}
                    params={sim.simRef.current?.node(id)?.p ?? node?.params ?? {}}
                  />
                </div>
              );
            })}

            {step.controls && step.controls.length > 0 && (
              <div className="tryit">
                <p className="eyebrow">{t.tryIt}</p>
                <ControlList controls={step.controls} api={api} />
              </div>
            )}

            <div className="narrative__nav">
              <button type="button" className="btn" onClick={() => go(index - 1)} disabled={index === 0}>
                <Icon name="left" size={16} /> {t.back}
              </button>
              <button type="button" className="btn btn--primary" onClick={() => go(index + 1)}>
                {index === total - 1 ? t.toQuiz : t.forward} <Icon name="right" size={16} />
              </button>
            </div>
          </aside>

          <div className="player__metrics">
            <MetricStrip keys={step.watch} snap={sim.snap} history={sim.history} />
          </div>
        </div>
      )}
    </div>
  );
}

export default withLang(LessonPlayer);

/** Fim da lição: a missão do Laboratório que aplica o que a lição ensinou (ADR 0018). */
function Practice({ slug, lang }: { slug: string; lang: Lang }) {
  const g = growth(lang).practice;
  const id = missionForLesson(slug);
  const m = id ? getMission(id) : undefined;
  return (
    <aside className="practice" aria-label={g.title}>
      <span className="icon-tile">
        <Icon name="flask" size={18} />
      </span>
      <div>
        <b>{g.title}</b>
        <p>{m ? g.text(label(m.title, lang)) : g.generic}</p>
      </div>
      <a className="btn btn--primary" href={m ? `${path(lang, 'lab')}?missao=${m.id}` : path(lang, 'lab')}>
        {m ? g.go : g.goLab} <Icon name="right" size={16} />
      </a>
    </aside>
  );
}
