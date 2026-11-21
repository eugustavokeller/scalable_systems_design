import { useEffect, useState } from 'react';
import { api, googleLoginUrl, refreshAccount, useAccount, type Account } from '@/lib/account';
import { flushProgress, stopProgressSync } from '@/lib/progress';
import '@/styles/profile.css';
import { PREVIEW_STEPS, PRICE_LABEL } from '@/lib/paywall';
import { REFUND_DAYS } from '@/lib/site';
import { track } from '@/lib/track';
import { AuthArt } from './AuthArt';

const param = (k: string) => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(k));
/** Só caminhos do próprio site (a API confere de novo). */
const safeBack = (v: string | null) => (v && /^\/(?![\/\\])/.test(v) ? v : null);

function LoginForm({ title = 'Entrar', back }: { title?: string; back?: string | null }) {
  const [sent, setSent] = useState<string | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (sent) {
    return (
      <div className="form" role="status">
        <h2>Confira seu e-mail</h2>
        <p>
          Enviamos um link de acesso para <b>{sent}</b>. Ele vale por 30 minutos. Não chegou? Olhe a caixa de spam.
        </p>
        {devLink && (
          <p>
            <b>Modo de desenvolvimento:</b> <a href={devLink}>entrar agora sem e-mail</a>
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
          const r = await api<{ devLink?: string }>('/api/login', { email, volta: back ?? undefined });
          setDevLink(r.devLink ?? null);
          setSent(email);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Não consegui enviar.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="eyebrow">Bem-vindo</p>
      <h2>{title}</h2>
      <p>Sem senha: mandamos um link para o seu e-mail. Use o mesmo e-mail da compra.</p>
      <label htmlFor="login-email">E-mail</label>
      <input id="login-email" name="email" type="email" required maxLength={200} autoComplete="email" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button className="btn btn--primary" type="submit" disabled={busy}>
          {busy ? 'Enviando…' : 'Receber link de acesso'}
        </button>
      </div>
    </form>
  );
}

/** Entrar: Google (quando configurado) e, como alternativa, o link por e-mail. */
function SignIn({ a, back }: { a: Account; back: string | null }) {
  if (!a.googleLogin) return <LoginForm back={back} />;
  return (
    <div className="signin">
      <div className="form">
        <p className="eyebrow">Bem-vindo de volta</p>
        <h2>Entre na sua conta</h2>
        <p>Use a conta Google do mesmo e-mail da compra. Seu progresso passa a ficar salvo na conta, em qualquer aparelho.</p>
        <a className="btn btn--lg btn-google" href={googleLoginUrl(back ?? '/app')}>
          <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
            <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z" />
            <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
          </svg>
          Entrar com Google
        </a>
      </div>
      <details className="signin__alt">
        <summary>Prefere receber um link por e-mail?</summary>
        <LoginForm title="Link por e-mail" back={back} />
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
          onSaved('Perfil salvo.');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Não consegui salvar.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Perfil</h2>
      <label htmlFor="pf-name">Nome</label>
      <input id="pf-name" name="name" defaultValue={p.name ?? ''} maxLength={80} autoComplete="name" />
      <p className="muted profile__hint">É o nome que aparece no certificado.</p>
      <label htmlFor="pf-headline">O que você faz</label>
      <input id="pf-headline" name="headline" defaultValue={p.headline ?? ''} maxLength={120} placeholder="ex.: dev back-end, estudante de computação" />
      {p.hasAvatar && (
        <label className="profile__check">
          <input type="checkbox" name="showAvatar" defaultChecked={p.showAvatar} /> Mostrar a foto da conta Google
        </label>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button className="btn btn--primary" type="submit" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar perfil'}
        </button>
      </div>
    </form>
  );
}

function DeleteAccount({ email }: { email: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="profile__danger">
      <summary>Excluir minha conta</summary>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('/api/conta/excluir', { confirm: new FormData(e.currentTarget).get('confirm') });
            stopProgressSync();
            location.href = '/conta?excluida=1';
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Não consegui excluir.');
          }
        }}
      >
        <p>
          Apaga seu perfil, o progresso salvo na conta e as sessões. Se você comprou o curso, o acesso deixa de existir e não volta. O registro da compra
          fica guardado sem o seu e-mail, por obrigação fiscal.
        </p>
        <label htmlFor="del-confirm">Para confirmar, digite {email}</label>
        <input id="del-confirm" name="confirm" type="email" required autoComplete="off" />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="suggest__actions">
          <button className="btn btn--danger" type="submit">
            Excluir para sempre
          </button>
        </div>
      </form>
    </details>
  );
}

/** /conta: entrar, ver o acesso, editar o perfil e sair. */
export function AccountPage() {
  const a = useAccount();
  const [notice, setNotice] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  // para onde voltar depois de entrar (ex.: a lição em que a pessoa clicou em "Já comprei: entrar")
  const [back] = useState(() => safeBack(param('volta')));
  useEffect(() => {
    if (param('bemvindo')) track('compra');
    if (param('bemvindo') && param('link'))
      setNotice({
        kind: 'good',
        text: 'Pagamento confirmado e curso liberado. Como este e-mail já tinha uma conta, enviamos para ele um link de acesso: abra o e-mail da compra para entrar.',
      });
    else if (param('bemvindo')) setNotice({ kind: 'good', text: 'Pagamento confirmado. O curso completo está liberado. Bons estudos!' });
    else if (param('ok')) setNotice({ kind: 'good', text: 'Você entrou.' });
    else if (param('excluida')) setNotice({ kind: 'good', text: 'Conta excluída.' });
    else if (param('erro') === 'google') setNotice({ kind: 'bad', text: 'Não deu para entrar com o Google. Tente de novo ou peça um link por e-mail.' });
    else if (param('erro')) setNotice({ kind: 'bad', text: 'Esse link de acesso expirou ou já foi usado. Peça outro abaixo.' });
    if (location.search) history.replaceState(null, '', location.pathname);
    void refreshAccount();
  }, []);

  return (
    <div className="account">
      {notice && <p className={`dash__msg dash__msg--${notice.kind}`}>{notice.text}</p>}
      {a.status === 'loading' ? (
        <div className="form" aria-busy="true" />
      ) : a.status === 'offline' ? (
        <p className="muted">Contas indisponíveis agora. Tente de novo em instantes.</p>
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
                  {a.profile?.google ? ' · conta Google' : ''}
                </p>
              </div>
            </div>
            <p>{a.access ? 'Curso completo liberado, sem prazo de acesso.' : 'Conta sem o curso completo.'}</p>
            <div className="suggest__actions">
              {a.access ? (
                <a className="btn btn--primary" href="/progresso">
                  Ver meu progresso
                </a>
              ) : (
                <a className="btn btn--primary" href="/assinar">
                  Ver o curso completo
                </a>
              )}
              {a.admin && (
                <a className="btn" href="/admin">
                  Painel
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
                  location.href = '/';
                }}
              >
                Sair
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await flushProgress();
                  await api('/api/logout/todos', {});
                  stopProgressSync();
                  await refreshAccount();
                  setNotice({ kind: 'good', text: 'Você saiu de todos os aparelhos.' });
                }}
              >
                Sair de todos os aparelhos
              </button>
            </div>
            <p className="muted">Seu progresso nas lições fica salvo na conta e aparece em qualquer aparelho em que você entrar.</p>
          </div>
          {a.profile && <ProfileForm a={a} onSaved={(text) => setNotice({ kind: 'good', text })} />}
          <DeleteAccount email={a.email} />
        </>
      ) : (
        <div className="auth">
          <AuthArt />
          <div className="auth__panel">
            <SignIn a={a} back={back} />
          </div>
        </div>
      )}
    </div>
  );
}

/** /assinar: o que vem no curso completo e o botão do Stripe Checkout. */
export function BuyPage({ lessons, paidLessons, hours }: { lessons: number; paidLessons: number; hours: string }) {
  const a = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (param('pendente')) setNotice('Recebemos o pedido. Assim que o pagamento for confirmado (no Pix pode levar alguns minutos), o acesso é liberado no e-mail da compra: é só entrar com ele.');
    else if (param('cancelado')) setNotice('Pagamento cancelado. Nada foi cobrado.');
    if (location.search) history.replaceState(null, '', location.pathname);
  }, []);

  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/api/checkout', {});
      track('checkout aberto');
      location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui abrir o pagamento.');
      setBusy(false);
    }
  };

  return (
    <div className="buy">
      {notice && <p className="dash__msg dash__msg--good">{notice}</p>}
      <div className="buy__card card">
        <p className="eyebrow">Curso completo</p>
        <p className="buy__price">{PRICE_LABEL ?? 'Pagamento único'}</p>
        <p className="muted">pagamento único · cartão ou Pix · acesso sem prazo</p>
        <ul className="buy__list">
          <li>
            As {lessons} lições inteiras ({hours} h), incluindo as {paidLessons} que hoje mostram só {PREVIEW_STEPS === 1 ? 'o primeiro passo' : `os ${PREVIEW_STEPS} primeiros passos`}
          </li>
          <li>Todos os desafios e o quiz de cada lição</li>
          <li>Certificado de conclusão</li>
          <li>Lições novas que entrarem no curso</li>
          <li>
            <b>{REFUND_DAYS} dias de garantia:</b> não gostou, devolvemos tudo
          </li>
        </ul>
        {a.access ? (
          <a className="btn btn--primary btn--lg" href="/app#curso">
            Você já tem o curso completo
          </a>
        ) : (
          <button type="button" className="btn btn--primary btn--lg" onClick={buy} disabled={busy || a.status === 'loading'}>
            {busy ? 'Abrindo o pagamento…' : PRICE_LABEL ? `Comprar por ${PRICE_LABEL}` : 'Comprar o curso completo'}
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="buy__fine">
          O pagamento é processado pelo Stripe. O acesso fica no e-mail informado no pagamento. Ao comprar, você concorda com os{' '}
          <a href="/termos">termos de uso</a> e a <a href="/reembolso">política de reembolso</a>.
          {!a.email && (
            <>
              {' '}
              Já comprou? <a href="/entrar">Entre na sua conta</a>.
            </>
          )}
        </p>
      </div>
      <p className="muted buy__free">
        Grátis, com uma conta: a primeira lição inteira, o Laboratório e {PREVIEW_STEPS === 1 ? 'o primeiro passo' : `os ${PREVIEW_STEPS} primeiros passos`} de todas as outras.
      </p>
    </div>
  );
}

/**
 * /entrar: a porta do app. Sem #t=, mostra o login (Google ou link por e-mail) e, depois de entrar,
 * volta para `?volta=` (a página do app que pediu login) ou para o painel. Quem já tem sessão segue direto.
 * /entrar#t=...: o link do e-mail abre esta página, e só o clique em "Entrar" (um POST) gasta o link.
 */
export function EnterPage() {
  const a = useAccount();
  const [back] = useState(() => safeBack(param('volta')) ?? '/app');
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
    if (a.status === 'offline') return <p className="muted">Contas indisponíveis agora. Tente de novo em instantes.</p>;
    return <SignIn a={a} back={back} />;
  }
  return (
    <div className="form">
      <h2>Entrar no Sistemas que Escalam</h2>
      <p>Clique no botão para entrar com o link que enviamos para o seu e-mail.</p>
      {error && (
        <p className="form-error" role="alert">
          {error} <a href="/entrar">Pedir um novo link</a>.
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
              location.replace(safeBack(r.volta) ?? '/conta?ok=1');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Não consegui entrar.');
              setState('error');
            }
          }}
        >
          {state === 'busy' ? 'Entrando…' : 'Entrar'}
        </button>
      </div>
    </div>
  );
}
