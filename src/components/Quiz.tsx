import { useState } from 'react';
import type { QuizQuestion } from '@/course/types';
import { Icon } from './Icon';
import { rich } from './RichText';
import { useLang, useT } from '@/i18n/react';

/** Prática de recuperação: o original não tinha nenhuma forma de checar o que foi aprendido. */
export function Quiz({ questions, onFinish }: { questions: QuizQuestion[]; onFinish: (score: number) => void }) {
  const lang = useLang();
  const t = useT().quiz;
  const [picked, setPicked] = useState<(number | null)[]>(() => questions.map(() => null));
  const answered = picked.filter((p) => p !== null).length;
  const score = picked.filter((p, i) => p === questions[i].answer).length;
  const done = answered === questions.length;

  return (
    <div className="quiz">
      {questions.map((q, qi) => {
        const pick = picked[qi];
        return (
          <fieldset key={qi} className="quiz__q" disabled={pick !== null}>
            <legend>
              <span className="quiz__num">{qi + 1}</span>
              {rich(q.q, lang)}
            </legend>
            <div className="quiz__opts">
              {q.options.map((o, oi) => {
                const state = pick === null ? '' : oi === q.answer ? 'is-right' : oi === pick ? 'is-wrong' : 'is-dim';
                return (
                  <button
                    key={oi}
                    type="button"
                    className={`quiz__opt ${state}`}
                    onClick={() => setPicked((p) => p.map((v, i) => (i === qi ? oi : v)))}
                  >
                    <span className="quiz__letter">{String.fromCharCode(65 + oi)}</span>
                    <span>{rich(o, lang)}</span>
                    {state === 'is-right' && <Icon name="check" size={16} stroke={2.4} />}
                    {state === 'is-wrong' && <Icon name="x" size={16} stroke={2.4} />}
                  </button>
                );
              })}
            </div>
            {pick !== null && (
              <p className={`quiz__why ${pick === q.answer ? 'is-right' : 'is-wrong'}`}>
                <b>{pick === q.answer ? t.right : t.wrong}</b> {rich(q.why, lang)}
              </p>
            )}
          </fieldset>
        );
      })}
      <div className="quiz__foot">
        <span className="quiz__score">
          {t.answered(answered, questions.length)}
          {done ? t.correct(score) : ''}
        </span>
        <button type="button" className="btn btn--primary" disabled={!done} onClick={() => onFinish(score)}>
          {t.finish} <Icon name="check" size={16} stroke={2.2} />
        </button>
      </div>
    </div>
  );
}
