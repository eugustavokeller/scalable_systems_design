import { useEffect, useState } from "react";
import { progress, useProgress } from "@/lib/progress";
import { useAccount } from "@/lib/account";
import { courseStats, type LessonInfo } from "@/lib/stats";
import { computeGame } from "@/lib/gamification";
import "@/styles/game.css";
import { hoursOf, intl, path, type Lang } from "@/i18n";
import { withLang, useLang, useT } from "@/i18n/react";

interface Props {
  lessons: LessonInfo[];
  chapters: { id: string; title: string }[];
}

const fmtDate = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleDateString(intl(lang), {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/**
 * Certificado de conclusão gerado no navegador a partir do progresso local.
 * É um comprovante pessoal, não uma credencial verificável (o nome vem do perfil da conta, se houver).
 */
function Certificate({ lessons, chapters }: Props) {
  const lang = useLang();
  const T = useT();
  const t = T.cert;
  const p = useProgress();
  const s = courseStats(p, lessons);
  const game = computeGame(p, lessons, { chapters, lang });
  const [name, setName] = useState("");
  const [hydrated, setHydrated] = useState(false);

  const acct = useAccount();
  const profileName = acct.profile?.name;
  // extra de apoiador (ADR 0020): selo no certificado
  const supporter = acct.supporter?.level ?? 0;
  useEffect(() => {
    setHydrated(true);
    setName(progress.get().name ?? "");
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
        <h2>{t.locked(s.total)}</h2>
        <p className="muted">{t.lockedText(s.done, s.total)}</p>
        <a className="btn btn--primary" href={path(lang, "progress")}>
          {t.missing}
        </a>
      </div>
    );
  }

  const hours = hoursOf(
    lang,
    lessons.reduce((a, l) => a + l.minutes, 0),
  );
  const shown = name.trim() || t.yourName;
  const topics = chapters
    // minúscula só na primeira letra: siglas (IA, API) continuam maiúsculas
    .map((c) =>
      /^[A-ZÀ-Ú][a-zà-ú]/.test(c.title)
        ? c.title[0].toLowerCase() + c.title.slice(1)
        : c.title,
    )
    .join(", ")
    .replace(/, ([^,]*)$/, `${t.and}$1`);

  return (
    <>
      <div className="cert-controls">
        <label className="cert-name">
          <span>{t.nameLabel}</span>
          <input
            type="text"
            value={name}
            maxLength={80}
            autoComplete="name"
            placeholder={t.namePh}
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
          {t.print}
        </button>
      </div>
      <p className="muted cert-about">{t.about}</p>

      <article className="cert" aria-label={t.aria}>
        <div className="cert__frame">
          <p className="cert__eyebrow">{t.heading}</p>
          <p className="cert__lead">{t.certify}</p>
          <h2
            className={`cert__name${name.trim() ? "" : " cert__name--empty"}`}
          >
            {shown}
          </h2>
          {supporter > 0 && (
            <p className="cert__supporter">
              <span
                className={`chip ${supporter === 2 ? "chip--accent" : "chip--good"}`}
              >
                {lang === "en"
                  ? supporter === 2
                    ? "Gold supporter"
                    : "Supporter"
                  : supporter === 2
                    ? "Apoiador ouro"
                    : "Apoiador"}
              </span>
            </p>
          )}
          <p className="cert__lead">
            {t.body1}
            <b>{T.brand}</b>
            {t.body2({ total: s.total, hours, topics })}
          </p>
          <dl className="cert__facts">
            <div>
              <dt>{t.challenges}</dt>
              <dd>
                {s.challengesDone}/{s.challengesTotal}
              </dd>
            </div>
            <div>
              <dt>{t.quiz}</dt>
              <dd>
                {s.quizRate === null ? "—" : `${Math.round(s.quizRate * 100)}%`}
              </dd>
            </div>
            <div>
              <dt>{t.date}</dt>
              <dd>
                {fmtDate(p.certifiedAt ?? new Date().toISOString(), lang)}
              </dd>
            </div>
            <div>
              <dt>{t.level}</dt>
              <dd>{game.level.name}</dd>
            </div>
          </dl>
          {game.mastery && (
            <p className="cert__seal" aria-label={t.seal}>
              <span aria-hidden="true">★</span>
              {t.sealText}
            </p>
          )}
          <p className="cert__note">{t.note}</p>
        </div>
      </article>
    </>
  );
}

export default withLang(Certificate);
