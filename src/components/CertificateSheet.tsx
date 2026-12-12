import { useMemo } from "react";
import qrcode from "qrcode-generator";
import { intl, type Lang } from "@/i18n";
import { useT } from "@/i18n/react";
import { AUTHOR_NAME, AUTHOR_URL, SELLER_NAME } from "@/lib/site";

/** Dados impressos no certificado (os mesmos que a verificação pública devolve, ADR 0021). */
export interface CertData {
  code: string | null;
  name: string;
  issuedAt: string;
  lessons: number;
  hours: string;
  topics: string;
  quizPct: number | null;
  challenges: string | null;
  level: string | null;
  mastery: boolean;
  /** 0: não apoia; 1: apoiador; 2: apoiador ouro. */
  supporter: number;
  verifyUrl: string | null;
}

const fmtDate = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleDateString(intl(lang), {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** QR code em SVG (um único path), para a tela e para a impressão. */
function Qr({ text, label }: { text: string; label: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return { d, n };
  }, [text]);
  return (
    <svg
      className="cert__qr"
      viewBox={`-2 -2 ${n + 4} ${n + 4}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" />
      <path d={d} fill="#111" />
    </svg>
  );
}

/** Medalha: borda serrilhada, anel e ícone. `tone` escolhe a cor pelo token do tema. */
function Seal({
  tone,
  icon,
  title,
  text,
}: {
  tone: "mastery" | "supporter" | "gold";
  icon: "star" | "heart";
  title: string;
  text: string;
}) {
  const points = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i < 48; i++) {
      const r = i % 2 ? 44 : 48;
      const a = (Math.PI * 2 * i) / 48;
      pts.push(
        `${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`,
      );
    }
    return pts.join(" ");
  }, []);
  return (
    <figure className={`cert-seal cert-seal--${tone}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <polygon className="cert-seal__edge" points={points} />
        <circle className="cert-seal__ring" cx="50" cy="50" r="36" />
        <circle className="cert-seal__core" cx="50" cy="50" r="31" />
        {icon === "star" ? (
          <path
            className="cert-seal__icon"
            d="M50 31l5.6 11.4 12.6 1.8-9.1 8.9 2.1 12.5L50 59.7l-11.2 5.9 2.1-12.5-9.1-8.9 12.6-1.8z"
          />
        ) : (
          <path
            className="cert-seal__icon"
            d="M50 66s-16-9.6-16-21.2C34 38.3 38.6 34 44 34c2.8 0 4.9 1.3 6 3.2 1.1-1.9 3.2-3.2 6-3.2 5.4 0 10 4.3 10 10.8C66 56.4 50 66 50 66z"
          />
        )}
      </svg>
      <figcaption>
        <b>{title}</b>
        <span>{text}</span>
      </figcaption>
    </figure>
  );
}

/**
 * A folha do certificado (A4 deitado). Usada na página do aluno e na verificação pública, para as
 * duas mostrarem exatamente o mesmo documento.
 */
export function CertificateSheet({
  data,
  lang,
}: {
  data: CertData;
  lang: Lang;
}) {
  const T = useT();
  const t = T.cert;
  const supporterTitle = data.supporter === 2 ? t.sealGold : t.sealSupporter;
  // endereço curto em duas linhas: a página e o código (a quebra no meio do código confundia)
  const verifyPage = data.verifyUrl
    ?.replace(/^https?:\/\//, "")
    .replace(/\?.*$/, "");
  return (
    <article className="cert" aria-label={t.aria}>
      <div className="cert__sheet">
        <div className="cert__frame">
          <span className="cert__corner cert__corner--tl" aria-hidden="true" />
          <span className="cert__corner cert__corner--tr" aria-hidden="true" />
          <span className="cert__corner cert__corner--bl" aria-hidden="true" />
          <span className="cert__corner cert__corner--br" aria-hidden="true" />

          <header className="cert__top">
            <span className="cert__brand">
              <span className="cert__mark" aria-hidden="true">
                <svg viewBox="0 0 32 32">
                  <circle cx="8" cy="16" r="3.6" fill="currentColor" />
                  <circle cx="24" cy="8" r="3.6" fill="currentColor" />
                  <circle cx="24" cy="24" r="3.6" fill="currentColor" />
                  <path
                    d="M11 14.5l9.5-5M11 17.5l9.5 5"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <span>
                <b>{T.brand}</b>
                <small>breakthesystems.com</small>
              </span>
            </span>
            {data.code && (
              <span className="cert__no">
                {t.number} <b>{data.code}</b>
              </span>
            )}
          </header>

          <div className="cert__body">
            <p className="cert__eyebrow">{t.heading}</p>
            <p className="cert__lead">{t.certify}</p>
            <h2 className="cert__name">{data.name}</h2>
            <span className="cert__rule" aria-hidden="true" />
            <p className="cert__text">
              {t.body1}
              <b>{T.brand}</b>
              {t.body2({
                total: data.lessons,
                hours: data.hours,
                topics: data.topics,
              })}
            </p>
            <dl className="cert__facts">
              <div>
                <dt>{t.date}</dt>
                <dd>{fmtDate(data.issuedAt, lang)}</dd>
              </div>
              <div>
                <dt>{t.quiz}</dt>
                <dd>{data.quizPct === null ? "—" : `${data.quizPct}%`}</dd>
              </div>
              <div>
                <dt>{t.challenges}</dt>
                <dd>{data.challenges ?? "—"}</dd>
              </div>
              {data.level && (
                <div>
                  <dt>{t.level}</dt>
                  <dd>{data.level}</dd>
                </div>
              )}
            </dl>
          </div>

          <footer className="cert__bottom">
            <div className="cert__sign">
              <span className="cert__signature">{AUTHOR_NAME}</span>
              <span className="cert__signline" aria-hidden="true" />
              <b>
                {AUTHOR_URL ? (
                  <a href={AUTHOR_URL} rel="noopener" target="_blank">
                    {AUTHOR_NAME}
                  </a>
                ) : (
                  AUTHOR_NAME
                )}
              </b>
              <small>
                {t.author} · {t.issuer} {SELLER_NAME}
              </small>
            </div>
            <div className="cert__seals">
              {data.mastery && (
                <Seal
                  tone="mastery"
                  icon="star"
                  title={t.sealMastery}
                  text={t.sealMasteryText}
                />
              )}
              {data.supporter > 0 && (
                <Seal
                  tone={data.supporter === 2 ? "gold" : "supporter"}
                  icon="heart"
                  title={supporterTitle}
                  text={t.sealSupporterText}
                />
              )}
            </div>
            <div className="cert__verify">
              {data.verifyUrl ? (
                <Qr text={data.verifyUrl} label={t.verifyTitle} />
              ) : (
                <span className="cert__qr cert__qr--empty" />
              )}
              <span>
                <b>{t.verifyTitle}</b>
                {verifyPage && <small>{verifyPage}</small>}
                {data.code && <small>{data.code}</small>}
              </span>
            </div>
          </footer>
        </div>
      </div>
    </article>
  );
}

/** Capítulos em texto corrido: "fundamentos, escala e estudos de caso" (siglas continuam maiúsculas). */
export const topicsOf = (chapters: { title: string }[], and: string) =>
  chapters
    .map((c) =>
      /^[A-ZÀ-Ú][a-zà-ú]/.test(c.title)
        ? c.title[0].toLowerCase() + c.title.slice(1)
        : c.title,
    )
    .join(", ")
    .replace(/, ([^,]*)$/, `${and}$1`);
