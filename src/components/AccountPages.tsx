import { useEffect, useState } from 'react';
import { api, refreshAccount, useAccount } from '@/lib/account';
import { FREE_CHAPTERS, PREVIEW_STEPS, PRICE_LABEL } from '@/lib/paywall';

const param = (k: string) => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(k));

function LoginForm({ title = 'Entrar' }: { title?: string }) {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (sent) {
    return (
      <div className="form" role="status">
        <h2>Confira seu e-mail</h2>
        <p>
          Enviamos um link de acesso para <b>{sent}</b>. Ele vale por 30 minutos. Não chegou? Olhe a caixa de spam.
        </p>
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
          await api('/api/login', { email });
          setSent(email);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Não consegui enviar.');
        } finally {
          setBusy(false);
        }
      }}
    >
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

/** /conta: entrar, ver o acesso e sair. */
export function AccountPage() {
  const a = useAccount();
  const [notice, setNotice] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  useEffect(() => {
    if (param('bemvindo')) setNotice({ kind: 'good', text: 'Pagamento confirmado. O curso completo está liberado. Bons estudos!' });
    else if (param('ok')) setNotice({ kind: 'good', text: 'Você entrou.' });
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
        <div className="form">
          <h2>{a.email}</h2>
          <p>{a.access ? 'Curso completo liberado, com acesso vitalício.' : 'Conta sem o curso completo.'}</p>
          <div className="suggest__actions">
            {a.access ? (
              <a className="btn btn--primary" href="/progresso">
                Ver meu progresso
              </a>
            ) : (
              <a className="btn btn--primary" href="/assinar">
                Liberar o curso completo
              </a>
            )}
            <button
              type="button"
              className="btn"
              onClick={async () => {
                await api('/api/logout', {});
                await refreshAccount();
              }}
            >
              Sair
            </button>
          </div>
          <p className="muted">O progresso das lições fica neste navegador. Para levar a outro aparelho, use o backup em Meu progresso.</p>
        </div>
      ) : (
        <LoginForm />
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
        <p className="muted">pagamento único, acesso vitalício, cartão ou Pix</p>
        <ul className="buy__list">
          <li>
            As {lessons} lições inteiras ({hours} h), incluindo as {paidLessons} que hoje mostram só os {PREVIEW_STEPS} primeiros passos
          </li>
          <li>Todos os desafios e o quiz de cada lição</li>
          <li>Certificado de conclusão</li>
          <li>Lições novas que entrarem no curso</li>
        </ul>
        {a.access ? (
          <a className="btn btn--primary btn--lg" href="/#curso">
            Você já tem o curso completo
          </a>
        ) : (
          <button type="button" className="btn btn--primary btn--lg" onClick={buy} disabled={busy || a.status === 'loading'}>
            {busy ? 'Abrindo o pagamento…' : 'Liberar o curso completo'}
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="buy__fine">
          O pagamento é processado pelo Stripe. O acesso fica no e-mail informado no pagamento.
          {!a.email && (
            <>
              {' '}
              Já comprou? <a href="/conta">Entre com o seu e-mail</a>.
            </>
          )}
        </p>
      </div>
      <p className="muted buy__free">
        Grátis, sem conta: o capítulo {FREE_CHAPTERS.length === 1 ? 'Fundamentos' : 'inicial'} inteiro, o Laboratório e os {PREVIEW_STEPS} primeiros passos de todas as lições.
      </p>
    </div>
  );
}
