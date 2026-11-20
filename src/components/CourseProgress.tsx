import { useEffect } from 'react';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';
import { Icon } from './Icon';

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
export default function CourseProgress({
  total,
  lessons,
  chapters,
}: {
  total: number;
  lessons: ResumeLesson[];
  chapters: { id: string; title: string; slugs: string[] }[];
}) {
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
  const href = `/licoes/${next.slug}${stepNow > 0 ? `#passo-${stepNow + 1}` : ''}`;
  const pct = Math.round((done / total) * 100);
  const fresh = done === 0 && Object.keys(p.seen).length === 0;

  const status = (slugs: string[]) => {
    const d = slugs.filter((s) => p.done[s]).length;
    if (d === slugs.length) return { text: 'Completo', cls: 'is-done' };
    if (d > 0 || slugs.some((s) => p.seen[s] !== undefined)) return { text: `${d}/${slugs.length} lições`, cls: 'is-on' };
    return { text: 'Não iniciado', cls: '' };
  };

  return (
    <section className="nextstep" aria-labelledby="nextstep-title">
      <div className="section-head">
        <div>
          <h2 id="nextstep-title">{fresh ? 'Comece por aqui' : 'Seu próximo passo'}</h2>
          <p>{fresh ? 'A primeira lição é inteira e grátis, sem conta.' : 'Retome de onde você parou.'}</p>
        </div>
        <a className="btn btn--sm" href="#curso">
          Ver trilha completa <Icon name="arrow" size={14} />
        </a>
      </div>
      <div className="nextstep__grid">
        <a className="resume-card" href={href}>
          <span className="tag">
            {next.chapter} · {next.minutes} min
          </span>
          <h3>{next.title}</h3>
          <p>{next.summary}</p>
          <span className="resume-card__foot">
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${stepPct}%` }} />
            </span>
            <small>{stepNow < 0 ? `${next.steps} passos` : `passo ${stepNow + 1} de ${next.steps}`}</small>
            <span className="btn btn--primary btn--sm">
              {stepNow < 0 ? 'Começar' : 'Retomar'} <Icon name="arrow" size={14} />
            </span>
          </span>
        </a>

        <div className="skillmap card">
          <div className="skillmap__top">
            <div>
              <p className="skillmap__kicker">Progresso no curso</p>
              <h3>Seu mapa de capítulos</h3>
              <p className="skillmap__count">
                {done}/{total} lições concluídas
              </p>
            </div>
            <div
              className="ring"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              aria-label="Progresso no curso"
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
              onClick={() => confirm('Apagar todo o progresso? Se você entrou na conta, ele é apagado lá também.') && progress.reset()}
            >
              zerar progresso
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
