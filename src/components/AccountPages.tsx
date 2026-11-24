import { useEffect, useState } from 'react';
import { api, googleLoginUrl, refreshAccount, useAccount, type Account } from '@/lib/account';
import { flushProgress, stopProgressSync } from '@/lib/progress';
import '@/styles/profile.css';
import { PREVIEW_STEPS, priceLabel } from '@/lib/paywall';
import { path } from '@/i18n';
import { withLang, useLang, useT } from '@/i18n/react';
import { REFUND_DAYS } from '@/lib/site';
import { track, visitId } from '@/lib/track';
import { AuthArt } from './AuthArt';
import { TeamAdmin, TeamBuy } from './Team';

const param = (k: string) => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(k));
/** Só caminhos do próprio site (a API confere de novo). */
const safeBack = (v: string | null) => (v && /^\/(?![\/\\])/.test(v) ? v : null);

function LoginForm({ title, back }: { title?: string; back?: string | null }) {
  const lang = useLang();
  const t = useT().auth;
  const [sent, setSent] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
        const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
        setBusy(true);
        setError(null);
        try {
          const r = await api<{ devLink?: string }>('/api/login', { email, volta: back ?? undefined, lang });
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
      <input id="login-email" name="email" type="email" required maxLength={200} autoComplete="email" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button className="btn btn--primary" type="submit" disabled={busy}>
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
        <a className="btn btn--lg btn-google" href={googleLoginUrl(back ?? path(lang, 'app'))}>
          <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
            <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z" />
            <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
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
    .join('');

function ProfileForm({ a, onSaved }: { a: Account; onSaved: (msg: string) => void }) {
  const t = useT().account;
  const p = a.profile!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError(null);
        try {
          await api('/api/perfil', { name: f.get('name'), headline: f.get('headline'), showAvatar: f.get('showAvatar') === 'on' });
          await refreshAccount();
          onSaved(t.saved);
        } catch (err) {
          setError(err instanceof Error ? err.message : t.saveFail);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{t.profile}</h2>
      <label htmlFor="pf-name">{t.name}</label>
      <input id="pf-name" name="name" defaultValue={p.name ?? ''} maxLength={80} autoComplete="name" />
      <p className="muted profile__hint">{t.nameHint}</p>
      <label htmlFor="pf-headline">{t.headline}</label>
      <input id="pf-headline" name="headline" defaultValue={p.headline ?? ''} maxLength={120} placeholder={t.headlinePh} />
      {p.hasAvatar && (
        <label className="profile__check">
          <input type="checkbox" name="showAvatar" defaultChecked={p.showAvatar} /> {t.showAvatar}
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
            await api('/api/conta/excluir', { confirm: new FormData(e.currentTarget).get('confirm') });
            stopProgressSync();
            location.href = `${path(lang, 'account')}?excluida=1`;
          } catch (err) {
            setError(err instanceof Error ? err.message : t.deleteFail);
          }
        }}
      >
        <p>{t.deleteText}</p>
        <label htmlFor="del-confirm">{t.deleteConfirm(email)}</label>
        <input id="del-confirm" name="confirm" type="email" required autoComplete="off" />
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
  const [notice, setNotice] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  // para onde voltar depois de entrar (ex.: a lição em que a pessoa clicou em "Já comprei: entrar")
  const [back] = useState(() => safeBack(param('volta')));
  useEffect(() => {
    if (param('bemvindo') && param('link'))
      setNotice({ kind: 'good', text: t.welcomeLink });
    else if (param('bemvindo')) setNotice({ kind: 'good', text: t.welcome });
    else if (param('ok')) setNotice({ kind: 'good', text: t.signedIn });
    else if (param('excluida')) setNotice({ kind: 'good', text: t.deleted });
    else if (param('erro') === 'google') setNotice({ kind: 'bad', text: t.googleError });
    else if (param('erro')) setNotice({ kind: 'bad', text: t.linkError });
    if (location.search) history.replaceState(null, '', location.pathname);
    void refreshAccount();
  }, []);

  return (
    <div className="account">
      {notice && <p className={`dash__msg dash__msg--${notice.kind}`}>{notice.text}</p>}
      {a.status === 'loading' ? (
        <div className="form" aria-busy="true" />
      ) : a.status === 'offline' ? (
        <p className="muted">{T.auth.offline}</p>
      ) : a.email ? (
        <>
          <div className="form">
            <div className="profile__head">
              {a.profile?.avatarUrl ? (
                <img className="profile__avatar" src={a.profile.avatarUrl} alt="" width={56} height={56} referrerPolicy="no-referrer" />
              ) : (
                <span className="profile__avatar profile__avatar--initials" aria-hidden="true">
                  {initials(a.profile?.name ?? null, a.email)}
                </span>
              )}
              <div>
                <h2>{a.profile?.name ?? a.email}</h2>
                {a.profile?.headline && <p className="profile__headline">{a.profile.headline}</p>}
                <p className="muted profile__email">
                  {a.email}
                  {a.profile?.google ? t.googleAccount : ''}
                </p>
              </div>
            </div>
            <p>{a.access ? t.hasAccess : t.noAccess}</p>
            <div className="suggest__actions">
              {a.access ? (
                <a className="btn btn--primary" href={path(lang, 'progress')}>
                  {t.seeProgress}
                </a>
              ) : (
                <a className="btn btn--primary" href={path(lang, 'buy')}>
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
                  await api('/api/logout', {});
                  stopProgressSync();
                  await refreshAccount();
                  // o app é só com conta: quem sai volta para o site público
                  location.href = path(lang, 'home');
                }}
              >
                {t.signOut}
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await flushProgress();
                  await api('/api/logout/todos', {});
                  stopProgressSync();
                  await refreshAccount();
                  setNotice({ kind: 'good', text: t.signedOutAll });
                }}
              >
                {t.signOutAll}
              </button>
            </div>
            <p className="muted">{t.synced}</p>
          </div>
          <TeamAdmin />
          {a.profile && <ProfileForm a={a} onSaved={(text) => setNotice({ kind: 'good', text })} />}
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

/** /assinar: o que vem no curso completo e o botão do Stripe Checkout. */
function BuyPageInner({ lessons, paidLessons, hours }: { lessons: number; paidLessons: number; hours: string }) {
  const lang = useLang();
  const T = useT();
  const t = T.buy;
  const PRICE_LABEL = priceLabel(lang);
  const a = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    track('precos', lang);
    if (param('pendente')) setNotice(t.pending);
    else if (param('cancelado')) setNotice(t.canceled);
    if (location.search) history.replaceState(null, '', location.pathname);
  }, []);

  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      // a API grava o checkout no funil; a visita liga a compra à visita anônima desta aba
      const { url } = await api<{ url: string }>('/api/checkout', { lang, v: visitId() });
      location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : t.openFail);
      setBusy(false);
    }
  };

  return (
    <div className="buy">
      {notice && <p className="dash__msg dash__msg--good">{notice}</p>}
      <div className="buy__card card">
        <p className="eyebrow">{T.price.eyebrow}</p>
        <p className="buy__price">{PRICE_LABEL ?? t.oneTime}</p>
        <p className="muted">{T.price.terms}</p>
        <ul className="buy__list">
          <li>{t.allLessons({ lessons, hours, paid: paidLessons, preview: PREVIEW_STEPS })}</li>
          {t.list.map((x) => (
            <li key={x}>{x}</li>
          ))}
          <li>
            <b>{t.guarantee(REFUND_DAYS)}</b>
            {t.guaranteeText}
          </li>
        </ul>
        {a.access ? (
          <a className="btn btn--primary btn--lg" href={`${path(lang, 'app')}#curso`}>
            {t.have}
          </a>
        ) : (
          <button type="button" className="btn btn--primary btn--lg" onClick={buy} disabled={busy || a.status === 'loading'}>
            {busy ? t.opening : PRICE_LABEL ? t.buyFor(PRICE_LABEL) : t.buyNow}
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="buy__fine">
          {t.fine1}
          <a href={path(lang, 'terms')}>{t.fineTerms}</a>
          {t.fineAnd}
          <a href={path(lang, 'refund')}>{t.fineRefund}</a>.
          {!a.email && (
            <>
              {t.fineBought}
              <a href={path(lang, 'signin')}>{t.fineSignIn}</a>.
            </>
          )}
        </p>
      </div>
      <p className="muted buy__free">{t.freeLine(PREVIEW_STEPS)}</p>
      <TeamBuy />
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
  const [back] = useState(() => safeBack(param('volta')) ?? path(lang, 'app'));
  // lido depois de hidratar (o HTML estático não conhece o #t=…); null = ainda não leu
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setToken(new URLSearchParams(location.hash.slice(1)).get('t') ?? '');
    // o token sai da barra de endereço e do histórico; ele fica só na memória desta página
    if (location.hash) history.replaceState(null, '', location.pathname);
  }, []);
  const signed = !token && a.status === 'ok' && !!a.email;
  useEffect(() => {
    if (signed) location.replace(back);
  }, [signed, back]);
  if (token === null || (!token && a.status === 'loading') || signed) return <div className="form" aria-busy="true" />;
  if (!token) {
    if (a.status === 'offline') return <p className="muted">{t.offline}</p>;
    return <SignIn a={a} back={back} />;
  }
  return (
    <div className="form">
      <h2>{t.enterTitle}</h2>
      <p>{t.enterLead}</p>
      {error && (
        <p className="form-error" role="alert">
          {error} <a href={path(lang, 'signin')}>{t.newLink}</a>.
        </p>
      )}
      <div className="suggest__actions">
        <button
          type="button"
          className="btn btn--primary btn--lg"
          disabled={state === 'busy'}
          onClick={async () => {
            setState('busy');
            setError(null);
            try {
              const r = await api<{ volta: string }>('/api/login/verificar', { token });
              location.replace(safeBack(r.volta) ?? `${path(lang, 'account')}?ok=1`);
            } catch (err) {
              setError(err instanceof Error ? err.message : t.enterFail);
              setState('error');
            }
          }}
        >
          {state === 'busy' ? t.entering : t.signInTitle}
        </button>
      </div>
    </div>
  );
}

export const AccountPage = withLang(AccountPageInner);
export const BuyPage = withLang(BuyPageInner);
export const EnterPage = withLang(EnterPageInner);
