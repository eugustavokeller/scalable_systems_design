import { useEffect, useState } from "react";
import { hoursOf, path } from "@/i18n";
import { withLang, useLang, useT } from "@/i18n/react";
import { CertificateSheet, topicsOf, type CertData } from "./CertificateSheet";

interface Verified {
  valid: true;
  code: string;
  name: string;
  lessons: number;
  minutes: number;
  quizPct: number | null;
  challenges: string | null;
  level: string | null;
  mastery: boolean;
  issuedAt: string;
  supporter: number;
}

const CODE = /^BTS-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
const normalize = (v: string) => {
  const c = v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^BTS/, "");
  return c.length === 8
    ? `BTS-${c.slice(0, 4)}-${c.slice(4)}`
    : v.trim().toUpperCase();
};

/** Verificação pública (ADR 0021): /verificar?c=BTS-XXXX-XXXX mostra o certificado como está no registro. */
function VerifyCertificate({ chapters }: { chapters: { title: string }[] }) {
  const lang = useLang();
  const T = useT();
  const t = T.verify;
  const [code, setCode] = useState("");
  const [state, setState] = useState<"idle" | "checking" | "invalid" | "fail">(
    "idle",
  );
  const [cert, setCert] = useState<Verified | null>(null);

  const check = async (raw: string) => {
    const c = normalize(raw);
    setCode(c);
    setCert(null);
    if (!CODE.test(c)) return setState("invalid");
    setState("checking");
    history.replaceState(null, "", `${location.pathname}?c=${c}`);
    try {
      const r = await fetch(`/api/certificado/${encodeURIComponent(c)}`);
      if (r.status === 404) return setState("invalid");
      if (!r.ok) return setState("fail");
      setCert(await r.json());
      setState("idle");
    } catch {
      setState("fail");
    }
  };

  useEffect(() => {
    const c = new URLSearchParams(location.search).get("c");
    if (c) check(c);
  }, []);

  const data: CertData | null = cert && {
    code: cert.code,
    name: cert.name,
    issuedAt: cert.issuedAt,
    lessons: cert.lessons,
    hours: hoursOf(lang, cert.minutes),
    topics: topicsOf(chapters, T.cert.and),
    quizPct: cert.quizPct,
    challenges: cert.challenges,
    level: cert.level,
    mastery: cert.mastery,
    supporter: cert.supporter,
    verifyUrl: `${location.origin}${path(lang, "verify")}?c=${cert.code}`,
  };

  return (
    <div className="verify">
      <form
        className="form verify__form"
        onSubmit={(e) => {
          e.preventDefault();
          check(code);
        }}
      >
        <label htmlFor="verify-code">{t.code}</label>
        <div className="verify__row">
          <input
            id="verify-code"
            value={code}
            placeholder="BTS-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setCode(e.target.value.slice(0, 20))}
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={state === "checking" || !code.trim()}
          >
            {state === "checking" ? t.checking : t.check}
          </button>
        </div>
      </form>
      {state === "invalid" && (
        <p className="dash__msg dash__msg--bad" role="alert">
          {t.invalid}
        </p>
      )}
      {state === "fail" && (
        <p className="dash__msg dash__msg--bad" role="alert">
          {t.fail}
        </p>
      )}
      {cert && data && (
        <>
          <div className="dash__msg dash__msg--good verify__ok" role="status">
            <b>✓ {t.valid(cert.name)}</b>
            <span>{t.validNote}</span>
          </div>
          <CertificateSheet data={data} lang={lang} />
        </>
      )}
    </div>
  );
}

export default withLang(VerifyCertificate);
