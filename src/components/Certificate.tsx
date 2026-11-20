import { useEffect, useState } from 'react';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';
import { courseStats, type LessonInfo } from '@/lib/stats';
import { computeGame } from '@/lib/gamification';
import '@/styles/game.css';

interface Props {
  lessons: LessonInfo[];
  chapters: { id: string; title: string }[];
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Certificado de conclusão gerado no navegador a partir do progresso local.
 * É um comprovante pessoal, não uma credencial verificável (o nome vem do perfil da conta, se houver).
 */
export default function Certificate({ lessons, chapters }: Props) {
  const p = useProgress();
  const s = courseStats(p, lessons);
  const game = computeGame(p, lessons, { chapters });
  const [name, setName] = useState('');
  const [hydrated, setHydrated] = useState(false);

  const profileName = useAccount().profile?.name;
  useEffect(() => {
    setHydrated(true);
    setName(progress.get().name ?? '');
  }, []);
  // sem nome escolhido aqui, usa o do perfil da conta
  useEffect(() => {
    if (profileName && !progress.get().name) setName(profileName);
  }, [profileName]);
  useEffect(() => {
    if (s.complete) progress.certify();
  }, [s.complete]);

  if (!hydrated) return <div className="cert-wait" aria-busy="true" />;

  if (!s.complete) {
    return (
      <div className="cert-locked">
        <h2>O certificado aparece quando você concluir as {s.total} lições.</h2>
        <p className="muted">
          Você concluiu {s.done} de {s.total}. Uma lição conta como concluída quando você responde o quiz no fim dela.
        </p>
        <a className="btn btn--primary" href="/progresso">
          Ver o que falta
        </a>
      </div>
    );
  }

  const hours = String(Math.round(lessons.reduce((t, l) => t + l.minutes, 0) / 6) / 10).replace('.', ',');
  const shown = name.trim() || 'Seu nome aqui';

  return (
    <>
      <div className="cert-controls">
        <label className="cert-name">
          <span>Nome no certificado</span>
          <input
            type="text"
            value={name}
            maxLength={80}
            autoComplete="name"
            placeholder="Como você quer ser chamado(a)"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => progress.setName(name)}
          />
        </label>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!name.trim()}
          onClick={() => {
            progress.setName(name);
            window.print();
          }}
        >
          Imprimir ou salvar em PDF
        </button>
      </div>
      <p className="muted cert-about">
        O certificado é montado aqui no navegador a partir do seu progresso (o mesmo que fica salvo na conta). Ele atesta que você concluiu as lições
        neste site, mas não é uma credencial verificável por terceiros.
      </p>

      <article className="cert" aria-label="Certificado de conclusão">
        <div className="cert__frame">
          <p className="cert__eyebrow">Certificado de conclusão</p>
          <p className="cert__lead">Certificamos que</p>
          <h2 className={`cert__name${name.trim() ? '' : ' cert__name--empty'}`}>{shown}</h2>
          <p className="cert__lead">
            concluiu o curso interativo <b>Sistemas que Escalam</b>, com {s.total} lições simuladas (cerca de {hours} h), cobrindo{' '}
            {chapters.map((c) => c.title.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' e $1')}.
          </p>
          <dl className="cert__facts">
            <div>
              <dt>Desafios resolvidos</dt>
              <dd>
                {s.challengesDone}/{s.challengesTotal}
              </dd>
            </div>
            <div>
              <dt>Acertos no quiz</dt>
              <dd>{s.quizRate === null ? '—' : `${Math.round(s.quizRate * 100)}%`}</dd>
            </div>
            <div>
              <dt>Concluído em</dt>
              <dd>{fmtDate(p.certifiedAt ?? new Date().toISOString())}</dd>
            </div>
            <div>
              <dt>Nível</dt>
              <dd>{game.level.name}</dd>
            </div>
          </dl>
          {game.mastery && (
            <p className="cert__seal" aria-label="Selo de domínio">
              <span aria-hidden="true">★</span> Com domínio: 90% ou mais de acertos nos quizzes
            </p>
          )}
          <p className="cert__note">Gerado a partir do progresso registrado no curso. Não é uma credencial verificável.</p>
        </div>
      </article>
    </>
  );
}
