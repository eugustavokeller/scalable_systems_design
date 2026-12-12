import { useEffect, useRef, useState } from "react";
import { progress, useProgress } from "@/lib/progress";
import { api, useAccount } from "@/lib/account";
import { courseStats, type LessonInfo } from "@/lib/stats";
import { computeGame } from "@/lib/gamification";
import "@/styles/game.css";
import { hoursOf, path } from "@/i18n";
import { withLang, useLang, useT } from "@/i18n/react";
import { CertificateSheet, topicsOf } from "./CertificateSheet";

interface Props {
  lessons: LessonInfo[];
  chapters: { id: string; title: string }[];
}

interface Issued {
  code: string;
  name: string;
  issuedAt: string;
  url: string;
}

/**
 * Certificado de conclusão verificável (ADR 0021). Com o curso inteiro concluído, a página pede à API
 * a emissão: ela confere o progresso salvo na conta, usa o nome do perfil e devolve um código único.
 * O código e o QR code levam à verificação pública. Quem apoia o projeto ganha o selo no certificado.
 */
function Certificate({ lessons, chapters }: Props) {
  const lang = useLang();
  const T = useT();
  const t = T.cert;
  const p = useProgress();
  const s = courseStats(p, lessons);
  const game = computeGame(p, lessons, { chapters, lang });
  const acct = useAccount();
  const [hydrated, setHydrated] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const tries = useRef(0);

  const profileName = acct.profile?.name?.trim() ?? "";
  const minutes = lessons.reduce((a, l) => a + l.minutes, 0);
  const quizPct = s.quizRate === null ? null : Math.round(s.quizRate * 100);

  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (s.complete) progress.certify();
  }, [s.complete]);

  const issue = async () => {
    setError(null);
    try {
      const r = await api<Issued>("/api/certificado", {
        lang,
        quizPct,
        challengesDone: s.challengesDone,
        challengesTotal: s.challengesTotal,
        level: game.level.name,
        mastery: game.mastery,
        minutes,
      });
      setIssued(r);
    } catch (err) {
      // o progresso pode ainda estar indo para a conta: tenta de novo algumas vezes
      if (tries.current++ < 3) setTimeout(issue, 2500);
      else setError(err instanceof Error ? err.message : String(err));
    }
  };

  // emite (ou atualiza) quando o curso está completo e a conta tem nome; o nome segue o perfil
  useEffect(() => {
    if (
      !hydrated ||
      !s.complete ||
      acct.status !== "ok" ||
      !acct.email ||
      !profileName
    )
      return;
    tries.current = 0;
    issue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hydrated,
    s.complete,
    acct.status,
    acct.email,
    profileName,
    quizPct,
    game.mastery,
  ]);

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

  if (acct.status === "ok" && !profileName) {
    return (
      <div className="cert-locked">
        <h2>{t.needName}</h2>
        <a
          className="btn btn--primary"
          href={`${path(lang, "account")}#perfil`}
        >
          {t.editName}
        </a>
      </div>
    );
  }

  const supporter = acct.supporter?.level ?? 0;
  return (
    <>
      <div className="cert-controls">
        <div className="cert-name">
          <span>{t.nameLabel}</span>
          <b>{issued?.name ?? profileName}</b>
          <a href={`${path(lang, "account")}#perfil`}>{t.editName}</a>
        </div>
        <div className="cert-actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={!issued}
            onClick={() => window.print()}
          >
            {issued ? t.print : t.issuing}
          </button>
          {issued && (
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(issued.url);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  /* sem permissão de área de transferência */
                }
              }}
            >
              {copied ? t.copied : t.copyLink}
            </button>
          )}
        </div>
      </div>
      <p className="muted cert-about">{t.about}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}{" "}
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              tries.current = 3;
              issue();
            }}
          >
            {t.retry}
          </button>
        </p>
      )}

      <CertificateSheet
        lang={lang}
        data={{
          code: issued?.code ?? null,
          name: issued?.name ?? profileName,
          issuedAt:
            issued?.issuedAt ?? p.certifiedAt ?? new Date().toISOString(),
          lessons: s.total,
          hours: hoursOf(lang, minutes),
          topics: topicsOf(chapters, t.and),
          quizPct,
          challenges: `${s.challengesDone}/${s.challengesTotal}`,
          level: game.level.name,
          mastery: game.mastery,
          supporter,
          verifyUrl: issued?.url ?? null,
        }}
      />
    </>
  );
}

export default withLang(Certificate);
