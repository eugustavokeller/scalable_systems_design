import { useEffect } from 'react';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';

/**
 * Ilha mínima: hidrata o estado de progresso nos cartões estáticos da home
 * (marcando data-state nos elementos [data-lesson]) e mostra o "continuar de onde parou".
 */
export default function CourseProgress({ total, titles }: { total: number; titles: Record<string, string> }) {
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

  const last = p.last && titles[p.last.slug] ? p.last : null;

  return (
    <div className="resume">
      <div className="resume__bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Progresso no curso">
        <span style={{ width: `${(done / total) * 100}%` }} />
      </div>
      <span className="resume__text">
        {done}/{total} lições concluídas
      </span>
      {last && (
        <a className="btn btn--sm" href={`/licoes/${last.slug}#passo-${last.step + 1}`}>
          Continuar: {titles[last.slug]}
        </a>
      )}
      {done > 0 && (
        <button type="button" className="linkbtn" onClick={() => confirm('Apagar todo o progresso? Se você entrou na conta, ele é apagado lá também.') && progress.reset()}>
          zerar
        </button>
      )}
    </div>
  );
}
