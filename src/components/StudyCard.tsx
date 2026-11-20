import { useProgress } from '@/lib/progress';
import { streakOf } from '@/lib/gamification';
import { Icon } from './Icon';

/**
 * Cartão "ritmo de estudo" da barra lateral: sequência de dias e lições concluídas.
 * Derivado do progresso local (nada novo é guardado).
 */
export default function StudyCard({ total }: { total: number }) {
  const p = useProgress();
  const done = Object.keys(p.done).length;
  const s = streakOf(p.days);
  const pct = Math.round((done / total) * 100);
  const msg =
    s.current === 0
      ? 'Comece hoje: um passo já conta.'
      : s.activeToday
        ? `${s.current} ${s.current === 1 ? 'dia seguido' : 'dias seguidos'} · continue assim!`
        : `${s.current} ${s.current === 1 ? 'dia' : 'dias'} seguidos · estude hoje para manter.`;
  return (
    <a className="study" href="/progresso" aria-label={`Ritmo de estudo: ${msg} ${done} de ${total} lições concluídas.`}>
      <span className="study__top">
        <strong>Ritmo de estudo</strong>
        <span className={s.activeToday ? 'study__flame is-on' : 'study__flame'}>
          <Icon name="flame" size={17} />
        </span>
      </span>
      <span className="study__msg">{msg}</span>
      <span className="study__bar" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="study__meta" aria-hidden="true">
        {done}/{total} lições · {pct}%
      </span>
    </a>
  );
}
