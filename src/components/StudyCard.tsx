import { useProgress } from '@/lib/progress';
import { streakOf } from '@/lib/gamification';
import { Icon } from './Icon';
import { path } from '@/i18n';
import { withLang, useLang, useT } from '@/i18n/react';

/**
 * Cartão "ritmo de estudo" da barra lateral: sequência de dias e lições concluídas.
 * Derivado do progresso local (nada novo é guardado).
 */
function StudyCard({ total }: { total: number }) {
  const lang = useLang();
  const t = useT().study;
  const p = useProgress();
  const done = Object.keys(p.done).length;
  const s = streakOf(p.days);
  const pct = Math.round((done / total) * 100);
  const msg = s.current === 0 ? t.start : s.activeToday ? t.keep(s.current) : t.today(s.current);
  return (
    <a className="study" href={path(lang, 'progress')} aria-label={t.aria(msg, done, total)}>
      <span className="study__top">
        <strong>{t.title}</strong>
        <span className={s.activeToday ? 'study__flame is-on' : 'study__flame'}>
          <Icon name="flame" size={17} />
        </span>
      </span>
      <span className="study__msg">{msg}</span>
      <span className="study__bar" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="study__meta" aria-hidden="true">
        {t.meta(done, total, pct)}
      </span>
    </a>
  );
}

export default withLang(StudyCard);
