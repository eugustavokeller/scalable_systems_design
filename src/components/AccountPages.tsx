import { useEffect, useState } from "react";
import {
  api,
  googleLoginUrl,
  refreshAccount,
  useAccount,
  type Account,
} from "@/lib/account";
import { flushProgress, stopProgressSync } from "@/lib/progress";
import "@/styles/profile.css";
import { path } from "@/i18n";
import { withLang, useLang, useT } from "@/i18n/react";
import { REPO_URL } from "@/lib/site";
import { track, visitId } from "@/lib/track";
import {
  COUNTRIES,
  GOALS,
  CONTRIBUTION,
  CURRENCIES,
  LEVELS,
  ROLES,
  SOURCES,
  toUsdCents,
  type Currency,
} from "@/lib/profileFields";
import { AuthArt } from "./AuthArt";
import { Turnstile, TURNSTILE_SITEKEY } from "./Turnstile";

const param = (k: string) =>
  typeof location === "undefined"
    ? null
    : new URLSearchParams(location.search).get(k);
/** Só caminhos do próprio site (a API confere de novo). */
const safeBack = (v: string | null) =>
  v && /^\/(?![\/\\])/.test(v) ? v : null;

function LoginForm({ title, back }: { title?: string; back?: string | null }) {
  const lang = useLang();
  const t = useT().auth;
  const [sent, setSent] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [human, setHuman] = useState<string | null>(null);
  if (sent) {
    return (
      <div className="form" role="status">
        <h2>{t.checkEmail}</h2>
        <p>
          {t.sent1}
          <b>{sent}</b>
          {t.sent2}
        </p>
        {devLink && (
          <p>
            <b>{t.devMode}</b> <a href={devLink}>{t.devLink}</a>
          </p>
        )}
      </div>
    );
  }
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        const email = String(
          new FormData(e.currentTarget).get("email") ?? "",
        ).trim();
        setBusy(true);
        setError(null);
        try {
          const r = await api<{ devLink?: string }>("/api/login", {
            email,
            volta: back ?? undefined,
            lang,
            human: human ?? undefined,
          });
          setDevLink(r.devLink ?? null);
          setSent(email);
        } catch (err) {
          setError(err instanceof Error ? err.message : t.sendFail);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="eyebrow">{t.welcome}</p>
      <h2>{title ?? t.signInTitle}</h2>
      <p>{t.noPassword}</p>
      <label htmlFor="login-email">{t.email}</label>
      <input
        id="login-email"
        name="email"
        type="email"
        required
        maxLength={200}
        autoComplete="email"
      />
      <Turnstile lang={lang} onToken={setHuman} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button
          className="btn btn--primary"
          type="submit"
          disabled={busy || (!!TURNSTILE_SITEKEY && !human)}
        >
          {busy ? t.sending : t.getLink}
        </button>
      </div>
    </form>
  );
}

/** Entrar: Google (quando configurado) e, como alternativa, o link por e-mail. */
function SignIn({ a, back }: { a: Account; back: string | null }) {
  const lang = useLang();
  const t = useT().auth;
  if (!a.googleLogin) return <LoginForm back={back} />;
  return (
    <div className="signin">
      <div className="form">
        <p className="eyebrow">{t.welcomeBack}</p>
        <h2>{t.signInAccount}</h2>
        <p>{t.googleLead}</p>
        <a
          className="btn btn--lg btn-google"
          href={googleLoginUrl(back ?? path(lang, "app"))}
        >
          <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20">
            <path
              fill="#EA4335"
              d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"
            />
            <path
              fill="#FBBC05"
              d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"
            />
          </svg>
          {t.google}
        </a>
      </div>
      <details className="signin__alt">
        <summary>{t.preferEmail}</summary>
        <LoginForm title={t.emailLink} back={back} />
      </details>
    </div>
  );
}

const initials = (name: string | null, email: string) =>
  (name ?? email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** Nome do país no idioma da página (ISO 3166-1); sem Intl.DisplayNames, o código. */
function countryNames(lang: "pt" | "en") {
  let dn: Intl.DisplayNames | null = null;
  try {
    dn = new Intl.DisplayNames([lang === "en" ? "en" : "pt-BR"], {
      type: "region",
    });
  } catch {
    dn = null;
  }
  return COUNTRIES.map((c) => ({ code: c, name: dn?.of(c) ?? c })).sort(
    (a, b) => a.name.localeCompare(b.name, lang === "en" ? "en" : "pt-BR"),
  );
}

/**
 * Perfil (ADR 0020): nome, país, área, nível e objetivo são obrigatórios para ler o curso, junto com
 * o aceite dos termos e da política de privacidade. "Como conheceu", novidades por e-mail e mural são
 * opcionais. Salvou completo e havia `?volta=`: segue para a página que a pessoa queria.
 */
function ProfileForm({
  a,
  back,
  onSaved,
}: {
  a: Account;
  back: string | null;
  onSaved: (msg: string) => void;
}) {
  const lang = useLang();
  const T = useT();
  const t = T.account;
  const f = T.profileForm;
  const p = a.profile!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countries] = useState(() => countryNames(lang));
  const select = (
    id: string,
    name: string,
    label: string,
    list: readonly string[],
    labels: Record<string, string>,
    value: string | null,
    required = true,
  ) => (
    <>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        name={name}
        defaultValue={value ?? ""}
        required={required}
      >
        <option value="">{f.choose}</option>
        {list.map((k) => (
          <option key={k} value={k}>
            {labels[k] ?? k}
          </option>
        ))}
      </select>
    </>
  );
  return (
    <form
      className="form profile-form"
      id="perfil"
      onSubmit={async (e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        setBusy(true);
        setError(null);
        try {
          await api("/api/perfil", {
            name: d.get("name"),
            headline: d.get("headline"),
            showAvatar: d.get("showAvatar") === "on",
            country: d.get("country"),
            role: d.get("role"),
            level: d.get("level"),
            goal: d.get("goal"),
            source: d.get("source") || null,
            marketing: d.get("marketing") === "on",
            onWall: d.get("onWall") === "on",
            acceptTerms: d.get("acceptTerms") === "on",
          });
          const next = await refreshAccount();
          if (next.access && back) {
            location.href = back;
            return;
          }
          onSaved(t.saved);
        } catch (err) {
          setError(err instanceof Error ? err.message : t.saveFail);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t.profile}</h2>
      <p className="muted profile__hint">{f.why}</p>
      <label htmlFor="pf-name">{t.name}</label>
      <input
        id="pf-name"
        name="name"
        defaultValue={p.name ?? ""}
        maxLength={80}
        autoComplete="name"
        required
      />
      <p className="muted profile__hint">{t.nameHint}</p>
      <label htmlFor="pf-country">{f.country}</label>
      <select
        id="pf-country"
        name="country"
        defaultValue={p.country ?? ""}
        required
      >
        <option value="">{f.countryPh}</option>
        {countries.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </select>
      <div className="profile-form__row">
        <div>{select("pf-role", "role", f.role, ROLES, f.roles, p.role)}</div>
        <div>
          {select("pf-level", "level", f.level, LEVELS, f.levels, p.level)}
        </div>
      </div>
      {select("pf-goal", "goal", f.goal, GOALS, f.goals, p.goal)}
      <label htmlFor="pf-headline">{t.headline}</label>
      <input
        id="pf-headline"
        name="headline"
        defaultValue={p.headline ?? ""}
        maxLength={120}
        placeholder={t.headlinePh}
      />
      {select(
        "pf-source",
        "source",
        f.source,
        SOURCES,
        f.sources,
        p.source,
        false,
      )}
      {p.hasAvatar && (
        <label className="profile__check">
          <input
            type="checkbox"
            name="showAvatar"
            defaultChecked={p.showAvatar}
          />{" "}
          {t.showAvatar}
        </label>
      )}
      <label className="profile__check">
        <input type="checkbox" name="marketing" defaultChecked={p.marketing} />{" "}
        {f.marketing}
      </label>
      <label className="profile__check">
        <input type="checkbox" name="onWall" defaultChecked={p.onWall} />{" "}
        {f.onWall}
      </label>
      {p.termsAccepted ? (
        <p className="muted profile__hint">{f.termsAccepted}</p>
      ) : (
        <label className="profile__check">
          <input type="checkbox" name="acceptTerms" required /> {f.terms1}
          <a href={path(lang, "terms")} target="_blank" rel="noopener">
            {f.terms2}
          </a>
          {f.terms3}
          <a href={path(lang, "privacy")} target="_blank" rel="noopener">
            {f.terms4}
          </a>
        </label>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button className="btn btn--primary" type="submit" disabled={busy}>
          {busy ? t.saving : t.save}
        </button>
      </div>
    </form>
  );
}

/** Valor em centavos de dólar como "US$ 5" ou "US$ 2.50". */
const money = (cents: number, currency: Currency, lang: "pt" | "en") =>
  `${CONTRIBUTION[currency].symbol} ${(cents / 100).toLocaleString(lang === "en" ? "en-US" : "pt-BR", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Contribuições na conta: selo, soma, gerenciar a mensal e o link para apoiar. */
function SupporterCard({ a }: { a: Account }) {
  const lang = useLang();
  const t = useT().account;
  const s = a.supporter;
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="form supporter-card">
      {s && s.level > 0 ? (
        <>
          <p>
            <span
              className={`chip ${s.level === 2 ? "chip--accent" : "chip--good"}`}
            >
              {s.level === 2 ? t.supporterGold : t.supporter}
            </span>
          </p>
          <p>{t.supportTotal(s.count)}</p>
        </>
      ) : null}
      <div className="suggest__actions">
        <a className="btn" href={path(lang, "buy")}>
          {t.support}
        </a>
        {s?.monthly && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                const { url } = await api<{ url: string }>(
                  "/api/contribuicao/gerenciar",
                  {},
                );
                location.href = url;
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
          >
            {t.manage}
          </button>
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** LGPD: baixar tudo o que a conta tem. */
function MyData() {
  const t = useT().account;
  return (
    <div className="form">
      <h2>{t.privacy}</h2>
      <p className="muted">{t.myDataHint}</p>
      <div className="suggest__actions">
        <a className="btn" href="/api/conta/dados" download="meus-dados.json">
          {t.myData}
        </a>
      </div>
    </div>
  );
}

function DeleteAccount({ email }: { email: string }) {
  const lang = useLang();
  const t = useT().account;
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="profile__danger">
      <summary>{t.delete}</summary>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("/api/conta/excluir", {
              confirm: new FormData(e.currentTarget).get("confirm"),
            });
            stopProgressSync();
            location.href = `${path(lang, "account")}?excluida=1`;
          } catch (err) {
            setError(err instanceof Error ? err.message : t.deleteFail);
          }
        }}
      >
        <p>{t.deleteText}</p>
        <label htmlFor="del-confirm">{t.deleteConfirm(email)}</label>
        <input
          id="del-confirm"
          name="confirm"
          type="email"
          required
          autoComplete="off"
        />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="suggest__actions">
          <button className="btn btn--danger" type="submit">
            {t.deleteForever}
          </button>
        </div>
      </form>
    </details>
  );
}

/** /conta: entrar, ver o acesso, editar o perfil e sair. */
function AccountPageInner() {
  const lang = useLang();
  const T = useT();
  const t = T.account;
  const a = useAccount();
  const [notice, setNotice] = useState<{
    kind: "good" | "bad";
    text: string;
  } | null>(null);
  // para onde voltar depois de entrar (ex.: a lição em que a pessoa clicou em "Já comprei: entrar")
  const [back] = useState(() => safeBack(param("volta")));
  const [completing] = useState(() => !!param("completar"));
  useEffect(() => {
    if (param("completar")) setNotice({ kind: "good", text: t.completeFirst });
    else if (param("bemvindo")) setNotice({ kind: "good", text: t.welcome });
    else if (param("ok")) setNotice({ kind: "good", text: t.signedIn });
    else if (param("excluida")) setNotice({ kind: "good", text: t.deleted });
    else if (param("erro") === "google")
      setNotice({ kind: "bad", text: t.googleError });
    else if (param("erro")) setNotice({ kind: "bad", text: t.linkError });
    if (location.search) history.replaceState(null, "", location.pathname);
    void refreshAccount();
  }, []);

  return (
    <div className="account">
      {notice && (
        <p className={`dash__msg dash__msg--${notice.kind}`}>{notice.text}</p>
      )}
      {a.status === "loading" ? (
        <div className="form" aria-busy="true" />
      ) : a.status === "offline" ? (
        <p className="muted">{T.auth.offline}</p>
      ) : a.email ? (
        <>
          <div className="form">
            <div className="profile__head">
              {a.profile?.avatarUrl ? (
                <img
                  className="profile__avatar"
                  src={a.profile.avatarUrl}
                  alt=""
                  width={56}
                  height={56}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span
                  className="profile__avatar profile__avatar--initials"
                  aria-hidden="true"
                >
                  {initials(a.profile?.name ?? null, a.email)}
                </span>
              )}
              <div>
                <h2>{a.profile?.name ?? a.email}</h2>
                {a.profile?.headline && (
                  <p className="profile__headline">{a.profile.headline}</p>
                )}
                <p className="muted profile__email">
                  {a.email}
                  {a.profile?.google ? t.googleAccount : ""}
                </p>
              </div>
            </div>
            {a.supporter && a.supporter.level > 0 && (
              <p>
                <span
                  className={`chip ${a.supporter.level === 2 ? "chip--accent" : "chip--good"}`}
                >
                  {a.supporter.level === 2 ? t.supporterGold : t.supporter}
                </span>
              </p>
            )}
            <p>{a.access ? t.hasAccess : t.noAccess}</p>
            <div className="suggest__actions">
              {a.access ? (
                <a className="btn btn--primary" href={path(lang, "progress")}>
                  {t.seeProgress}
                </a>
              ) : (
                <a className="btn btn--primary" href="#perfil">
                  {t.seeFull}
                </a>
              )}
              {a.admin && (
                <a className="btn" href="/admin">
                  {t.admin}
                </a>
              )}
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await flushProgress();
                  await api("/api/logout", {});
                  stopProgressSync();
                  await refreshAccount();
                  // o app é só com conta: quem sai volta para o site público
                  location.href = path(lang, "home");
                }}
              >
                {t.signOut}
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await flushProgress();
                  await api("/api/logout/todos", {});
                  stopProgressSync();
                  await refreshAccount();
                  setNotice({ kind: "good", text: t.signedOutAll });
                }}
              >
                {t.signOutAll}
              </button>
            </div>
            <p className="muted">{t.synced}</p>
          </div>
          {a.profile && (
            <ProfileForm
              a={a}
              back={completing ? back : null}
              onSaved={(text) => setNotice({ kind: "good", text })}
            />
          )}
          <SupporterCard a={a} />
          <MyData />
          <DeleteAccount email={a.email} />
        </>
      ) : (
        <div className="auth">
          <AuthArt lang={lang} />
          <div className="auth__panel">
            <SignIn a={a} back={back} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * /apoie (ADR 0020): contribuição de qualquer valor (a partir de R$ 5 ou US$ 1), uma vez ou todo mês, com os
 * extras de apoiador e o mural. Só quem entrou contribui (a contribuição fica ligada à conta).
 */
function SupportPageInner() {
  const lang = useLang();
  const T = useT();
  const t = T.buy;
  const a = useAccount();
  const [monthly, setMonthly] = useState(false);
  // conta Stripe brasileira: cartão do Brasil só paga em reais (ADR 0020)
  const [currency, setCurrency] = useState<Currency>(
    lang === "pt" ? "brl" : "usd",
  );
  const lim = CONTRIBUTION[currency];
  const [amount, setAmount] = useState(lim.suggested);
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [wall, setWall] = useState<{ name: string; gold: boolean }[] | null>(
    null,
  );
  useEffect(() => {
    track("precos", lang);
    if (param("obrigado")) setNotice(t.thanks);
    else if (param("pendente")) setNotice(t.pending);
    else if (param("cancelado")) setNotice(t.canceled);
    if (location.search) history.replaceState(null, "", location.pathname);
    fetch("/api/apoiadores")
      .then((r) => (r.ok ? r.json() : { supporters: [] }))
      .then((j) => setWall(j.supporters ?? []))
      .catch(() => setWall([]));
  }, []);

  const quick = monthly ? lim.monthly : lim.quick;
  const typed = other.trim()
    ? Math.round(Number(other.replace(",", ".")) * 100)
    : null;
  const value = typed ?? amount;
  const valid = Number.isInteger(value) && value >= lim.min && value <= lim.max;

  const contribute = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>("/api/checkout", {
        lang,
        v: visitId(),
        amount: value,
        currency,
        monthly,
      });
      location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : t.openFail);
      setBusy(false);
    }
  };

  return (
    <div className="buy support">
      {notice && <p className="dash__msg dash__msg--good">{notice}</p>}
      <div className="buy__card card">
        <p className="lead">{t.lead}</p>
        <div className="segmented" role="radiogroup" aria-label={t.currency}>
          {CURRENCIES.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={currency === c}
              className={currency === c ? "is-on" : ""}
              onClick={() => {
                setCurrency(c);
                setAmount(CONTRIBUTION[c].suggested);
                setOther("");
              }}
            >
              {c === "brl" ? t.currencyBrl : t.currencyUsd}
            </button>
          ))}
        </div>
        <p className="muted">{t.currencyHint}</p>
        <div className="segmented" role="radiogroup" aria-label={t.amount}>
          {[false, true].map((m) => (
            <button
              key={String(m)}
              type="button"
              role="radio"
              aria-checked={monthly === m}
              className={monthly === m ? "is-on" : ""}
              onClick={() => setMonthly(m)}
            >
              {m ? t.monthly : t.once}
            </button>
          ))}
        </div>
        <div
          className="support__amounts"
          role="radiogroup"
          aria-label={t.amount}
        >
          {quick.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={!typed && amount === v}
              className={`btn ${!typed && amount === v ? "btn--primary" : ""}`}
              onClick={() => {
                setAmount(v);
                setOther("");
              }}
            >
              {money(v, currency, lang)}
            </button>
          ))}
        </div>
        <div className="form support__other">
          <label htmlFor="support-other">{t.other}</label>
          <input
            id="support-other"
            inputMode="decimal"
            placeholder={String(lim.min / 100)}
            value={other}
            onChange={(e) =>
              setOther(e.target.value.replace(/[^0-9.,]/g, "").slice(0, 7))
            }
          />
        </div>
        <p className="muted">{t.minHint(currency === "brl")}</p>
        {toUsdCents(value, currency) < 500 && valid && (
          <p className="muted">{t.feesHint(currency === "brl")}</p>
        )}
        {a.email ? (
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={contribute}
            disabled={busy || !valid || a.status === "loading"}
          >
            {busy
              ? t.opening
              : t.contribute(
                  money(valid ? value : lim.min, currency, lang),
                  monthly,
                )}
          </button>
        ) : (
          <>
            <a
              className="btn btn--primary btn--lg"
              href={path(lang, "signin")}
              onClick={(e) => {
                e.currentTarget.href = `${path(lang, "signin")}?volta=${encodeURIComponent(location.pathname)}`;
              }}
            >
              {t.signInFirst}
            </a>
            <p className="muted">{t.signInWhy}</p>
          </>
        )}
        {a.supporter?.monthly && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                const { url } = await api<{ url: string }>(
                  "/api/contribuicao/gerenciar",
                  {},
                );
                location.href = url;
              } catch (err) {
                setError(err instanceof Error ? err.message : t.openFail);
              }
            }}
          >
            {t.manage}
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="buy__fine">
          {t.fine1}
          <a href={path(lang, "terms")}>{t.fineTerms}</a>
          {t.fineAnd}
          <a href={path(lang, "refund")}>{t.fineRefund}</a>.
        </p>
      </div>
      <div className="card support__perks">
        <h2 className="buy-page__title">{t.perksTitle}</h2>
        <ul className="buy__list">
          {t.perks.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <p>
          <b>{t.goldTitle}</b>
        </p>
        <ul className="buy__list">
          {t.gold.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <p className="muted">{t.perksNote}</p>
      </div>
      <div className="card support__wall">
        <h2 className="buy-page__title">{t.wallTitle}</h2>
        {wall === null ? (
          <p className="muted" aria-busy="true" />
        ) : wall.length ? (
          <ul className="support__names">
            {wall.map((w, i) => (
              <li key={i} className={w.gold ? "is-gold" : ""}>
                {w.name}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t.wallEmpty}</p>
        )}
        <a
          className="pricing__free"
          href={REPO_URL}
          rel="noopener"
          target="_blank"
        >
          {t.code}
        </a>
      </div>
    </div>
  );
}

/**
 * /entrar: a porta do app. Sem #t=, mostra o login (Google ou link por e-mail) e, depois de entrar,
 * volta para `?volta=` (a página do app que pediu login) ou para o painel. Quem já tem sessão segue direto.
 * /entrar#t=...: o link do e-mail abre esta página, e só o clique em "Entrar" (um POST) gasta o link.
 */
function EnterPageInner() {
  const lang = useLang();
  const t = useT().auth;
  const a = useAccount();
  const [back] = useState(() => safeBack(param("volta")) ?? path(lang, "app"));
  // lido depois de hidratar (o HTML estático não conhece o #t=…); null = ainda não leu
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setToken(new URLSearchParams(location.hash.slice(1)).get("t") ?? "");
    // o token sai da barra de endereço e do histórico; ele fica só na memória desta página
    if (location.hash) history.replaceState(null, "", location.pathname);
  }, []);
  const signed = !token && a.status === "ok" && !!a.email;
  useEffect(() => {
    if (signed) location.replace(back);
  }, [signed, back]);
  if (token === null || (!token && a.status === "loading") || signed)
    return <div className="form" aria-busy="true" />;
  if (!token) {
    if (a.status === "offline") return <p className="muted">{t.offline}</p>;
    return <SignIn a={a} back={back} />;
  }
  return (
    <div className="form">
      <h2>{t.enterTitle}</h2>
      <p>{t.enterLead}</p>
      {error && (
        <p className="form-error" role="alert">
          {error} <a href={path(lang, "signin")}>{t.newLink}</a>.
        </p>
      )}
      <div className="suggest__actions">
        <button
          type="button"
          className="btn btn--primary btn--lg"
          disabled={state === "busy"}
          onClick={async () => {
            setState("busy");
            setError(null);
            try {
              const r = await api<{ volta: string }>("/api/login/verificar", {
                token,
              });
              location.replace(
                safeBack(r.volta) ?? `${path(lang, "account")}?ok=1`,
              );
            } catch (err) {
              setError(err instanceof Error ? err.message : t.enterFail);
              setState("error");
            }
          }}
        >
          {state === "busy" ? t.entering : t.signInTitle}
        </button>
      </div>
    </div>
  );
}

export const AccountPage = withLang(AccountPageInner);
export const SupportPage = withLang(SupportPageInner);
export const EnterPage = withLang(EnterPageInner);
