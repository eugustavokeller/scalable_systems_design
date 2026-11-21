import { useEffect } from 'react';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';
import { Icon } from './Icon';
import { lessonPath } from '@/i18n';
import { withLang, useLang, useT } from '@/i18n/react';

export interface ResumeLesson {
  slug: string;
  title: string;
  summary: string;
  minutes: number;
  steps: number;
  /** "03 · Dados" */
  chapter: string;
}

/**
 * Ilha da home: hidrata o estado de progresso nos cartões estáticos (data-state em [data-lesson],
 * barras e contagens dos capítulos) e mostra "Seu próximo passo" com o mapa dos capítulos.
 */
function CourseProgress({
  total,
  lessons,
  chapters,
}: {
  total: number;
  lessons: ResumeLesson[];
  chapters: { id: string; title: string; slugs: string[] }[];
}) {
  const lang = useLang();
  const T = useT();
  const t = T.appHome;
  const p = useProgress();
  const a = useAccount();
  // quem tem o curso completo não precisa ver o cadeado de "prévia" nos cartões
  useEffect(() => {
    document.documentElement.dataset.access = a.access ? '1' : '0';
  }, [a.access]);
  const done = Object.keys(p.done).length;

  useEffect(() => {
    document.querySelectorAll<HTMLElement>('[data-lesson]').forEach((el) => {
      const slug = el.dataset.lesson!;
      el.dataset.state = p.done[slug] ? 'done' : p.seen[slug] !== undefined ? 'started' : 'new';
    });
    // mapa do curso: lições concluídas por capítulo
    const count = (slugs: string) => {
      const list = slugs.split(',');
      return { d: list.filter((s) => p.done[s]).length, n: list.length };
    };
    document.querySelectorAll<HTMLElement>('[data-chapter-progress]').forEach((el) => {
      const { d, n } = count(el.dataset.chapterProgress!);
      el.textContent = `${d}/${n}`;
    });
    document.querySelectorAll<HTMLElement>('[data-chapter-bar]').forEach((el) => {
      const { d, n } = count(el.dataset.chapterBar!);
      el.style.width = `${(d / n) * 100}%`;
    });
  }, [p]);

  const bySlug = Object.fromEntries(lessons.map((l) => [l.slug, l]));
  const last = p.last && bySlug[p.last.slug] && !p.done[p.last.slug] ? p.last : null;
  // próxima lição: a última aberta e não concluída; senão, a primeira que falta
  const next = last ? bySlug[last.slug] : (lessons.find((l) => !p.done[l.slug]) ?? lessons[0]);
  const seen = p.seen[next.slug];
  const stepNow = last ? last.step : (seen ?? -1);
  const stepPct = stepNow < 0 ? 0 : Math.min(100, Math.round(((stepNow + 1) / next.steps) * 100));
  const href = `${lessonPath(lang, next.slug)}${stepNow > 0 ? `#passo-${stepNow + 1}` : ''}`;
  const pct = Math.round((done / total) * 100);
  const fresh = done === 0 && Object.keys(p.seen).length === 0;

  const status = (slugs: string[]) => {
    const d = slugs.filter((s) => p.done[s]).length;
    if (d === slugs.length) return { text: t.complete, cls: 'is-done' };
    if (d > 0 || slugs.some((s) => p.seen[s] !== undefined)) return { text: t.chapterLessons(d, slugs.length), cls: 'is-on' };
    return { text: t.notStarted, cls: '' };
  };

  return (
    <section className="nextstep" aria-labelledby="nextstep-title">
      <div className="section-head">
        <div>
          <h2 id="nextstep-title">{fresh ? t.startHere : t.next}</h2>
          <p>{fresh ? t.firstFree : t.resume}</p>
        </div>
        <a className="btn btn--sm" href="#curso">
          {t.seeTrack} <Icon name="arrow" size={14} />
        </a>
      </div>
      <div className="nextstep__grid">
        <a className="resume-card" href={href}>
          <span className="tag">
            {next.chapter} · {T.minutes(next.minutes)}
          </span>
          <h3>{next.title}</h3>
          <p>{next.summary}</p>
          <span className="resume-card__foot">
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${stepPct}%` }} />
            </span>
            <small>{stepNow < 0 ? T.stepsCount(next.steps) : t.stepOf(stepNow + 1, next.steps)}</small>
            <span className="btn btn--primary btn--sm">
              {stepNow < 0 ? t.start : t.resumeBtn} <Icon name="arrow" size={14} />
            </span>
          </span>
        </a>

        <div className="skillmap card">
          <div className="skillmap__top">
            <div>
              <p className="skillmap__kicker">{t.kicker}</p>
              <h3>{t.chapters}</h3>
              <p className="skillmap__count">{t.doneCount(done, total)}</p>
            </div>
            <div
              className="ring"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              aria-label={t.kicker}
              style={{ ['--p' as string]: `${pct}%` }}
            >
              <span>{pct}%</span>
            </div>
          </div>
          <ul className="skillmap__list">
            {chapters.map((c) => {
              const s = status(c.slugs);
              return (
                <li key={c.id}>
                  <span>{c.title}</span>
                  <span className={s.cls}>{s.text}</span>
                </li>
              );
            })}
          </ul>
          {done > 0 && (
            <button
              type="button"
              className="linkbtn"
              onClick={() => confirm(t.resetConfirm) && progress.reset()}
            >
              {t.reset}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export default withLang(CourseProgress);
