import { useRef, useState } from 'react';
import { progress, useProgress } from '@/lib/progress';
import { useAccount } from '@/lib/account';
import { courseStats, type LessonInfo } from '@/lib/stats';
import { computeGame, XP } from '@/lib/gamification';
import '@/styles/game.css';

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
const STATE_LABEL = { new: 'não iniciada', started: 'em andamento', done: 'concluída' } as const;

/** Painel do aluno: calculado do progresso (no navegador e, com conta, também na conta), com backup em arquivo. */
export default function ProgressDashboard({ chapters, lessons, missionIds }: Props) {
  const p = useProgress();
  // usar a conta aqui também liga a sincronização do progresso
  const signedIn = !!useAccount().email;
  const s = courseStats(p, lessons, missionIds);
  const g = computeGame(p, lessons, { chapters, missionIds });
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  const byLesson = new Map(lessons.map((l, i) => [l.slug, { info: l, stats: s.lessons[i] }]));
  const hours = String(Math.round(s.minutesDone / 6) / 10).replace('.', ',');

  const download = () => {
    const blob = new Blob([progress.export()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `progresso-sistemas-que-escalam-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg({ kind: 'good', text: 'Backup baixado. Importe esse arquivo em outro navegador para continuar de lá.' });
  };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      if (f.size > 1_000_000) throw new Error('Arquivo grande demais para ser um backup de progresso.');
      progress.import(await f.text());
      setMsg({ kind: 'good', text: 'Progresso importado e somado ao que já estava aqui.' });
    } catch (e) {
      setMsg({ kind: 'bad', text: e instanceof Error ? e.message : 'Não consegui ler o arquivo.' });
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  const next = lessons.find((l) => byLesson.get(l.slug)!.stats.state !== 'done');

  return (
    <div className="dash">
      <section className="game card" aria-labelledby="game-level">
        <div className="game__level">
          <p className="eyebrow">Nível {g.level.index + 1}</p>
          <h2 id="game-level">{g.level.name}</h2>
          <p className="game__xp">
            <b>{g.xp.toLocaleString('pt-BR')} XP</b>
            {g.level.next ? ` · faltam ${(g.level.next.min - g.xp).toLocaleString('pt-BR')} para ${g.level.next.name}` : ' · nível máximo'}
          </p>
          <span className="dash__bar game__bar" aria-hidden="true">
            <i style={{ width: `${Math.round(g.toNext * 100)}%` }} />
          </span>
        </div>
        <div className="game__streak" title="Dias seguidos com estudo. Um dia de folga por semana não quebra a sequência.">
          <b>{g.streak.current}</b>
          <span>{g.streak.current === 1 ? 'dia seguido' : 'dias seguidos'}</span>
          <small className="muted">{g.streak.activeToday ? 'hoje já contou' : g.streak.current ? 'estude hoje para manter' : `${g.streak.totalDays} dias de estudo no total`}</small>
        </div>
        <ul className="game__badges" aria-label="Conquistas">
          {g.badges.map((b) => (
            <li key={b.id} className={b.earned ? 'is-earned' : ''} title={b.description}>
              <span className="game-badge__mark" aria-hidden="true" />
              <span>{b.title}</span>
              <span className="sr-only">{b.earned ? ' (conquistada)' : ' (ainda não)'}: {b.description}</span>
            </li>
          ))}
        </ul>
        <details className="game__rules">
          <summary>Como ganhar XP</summary>
          <p className="muted">
            {XP.step} por passo visto, {XP.lesson} por lição concluída, {XP.quizRight} por pergunta certa no quiz e mais {XP.firstTryPerfect} se gabaritar de
            primeira, {XP.challenge} por desafio e {XP.mission} por missão do Laboratório. Os pontos saem do seu progresso: refazer não conta duas vezes.
          </p>
        </details>
      </section>

      <dl className="dash__kpis">
        <div className="dash__kpi">
          <dt>Lições</dt>
          <dd>
            {s.done}
            <small>/{s.total}</small>
          </dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${pct(s.done, s.total)}%` }} />
          </span>
        </div>
        <div className="dash__kpi">
          <dt>Desafios</dt>
          <dd>
            {s.challengesDone}
            <small>/{s.challengesTotal}</small>
          </dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${pct(s.challengesDone, s.challengesTotal)}%` }} />
          </span>
        </div>
        <div className="dash__kpi">
          <dt>Acertos no quiz</dt>
          <dd>{s.quizRate === null ? '—' : `${Math.round(s.quizRate * 100)}%`}</dd>
          <span className="dash__bar" aria-hidden="true">
            <i style={{ width: `${Math.round((s.quizRate ?? 0) * 100)}%` }} />
          </span>
        </div>
        <div className="dash__kpi">
          <dt>Missões do Laboratório</dt>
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
              <b>Curso concluído.</b> {hours} h de lições, {s.challengesDone} desafios resolvidos.
            </div>
            <a className="btn btn--primary" href="/certificado">
              Ver certificado
            </a>
          </>
        ) : (
          <>
            <div>
              <b>Certificado:</b> {s.total - s.done === 1 ? 'falta 1 lição' : `faltam ${s.total - s.done} lições`} para concluir o curso.
            </div>
            {next && (
              <a className="btn" href={`/licoes/${next.slug}${p.last?.slug === next.slug ? `#passo-${p.last.step + 1}` : ''}`}>
                Seguir: {next.title}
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
                    <a href={`/licoes/${l.slug}`}>
                      <span className="dash__dot" aria-hidden="true" />
                      <span className="dash__title">{l.title}</span>
                      <span className="sr-only">{STATE_LABEL[st.state]}</span>
                    </a>
                    <span className="dash__meta">
                      {st.challengesTotal > 0 && (
                        <span title="Desafios resolvidos">
                          {st.challengesDone}/{st.challengesTotal} desafios
                        </span>
                      )}
                      <span title="Melhor nota no quiz">{st.quiz === null ? 'quiz pendente' : `quiz ${st.quiz}/${st.quizTotal}`}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className="dash__backup" aria-labelledby="dash-backup">
        <h2 id="dash-backup">Backup do progresso</h2>
        <p className="muted">
          {signedIn ? (
            'O progresso está salvo na sua conta e aparece em qualquer aparelho em que você entrar. O backup em arquivo continua disponível.'
          ) : (
            <>
              Sem conta, o progresso fica só neste navegador. <a href="/entrar?volta=%2Fprogresso">Entre</a> para salvar na conta, ou baixe um backup para não perder nada.
            </>
          )}
        </p>
        <div className="dash__actions">
          <button type="button" className="btn" onClick={download}>
            Baixar backup
          </button>
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            Importar backup
          </button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => upload(e.target.files?.[0])} />
          <button
            type="button"
            className="linkbtn"
            onClick={() => confirm(signedIn ? 'Apagar todo o progresso, neste navegador e na sua conta? Baixe um backup antes se quiser guardar.' : 'Apagar todo o progresso salvo neste navegador? Baixe um backup antes se quiser guardar.') && progress.reset()}
          >
            zerar progresso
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
