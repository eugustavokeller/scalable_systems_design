import { PREVIEW_STEPS } from '@/lib/paywall';
import { path, signinPath } from '@/i18n';
import { useLang, useT } from '@/i18n/react';

/**
 * Cartão no lugar do passo fechado (ADR 0020): o curso é livre, então o pedido é só de conta e perfil.
 * Sem conta: criar ou entrar e voltar a este ponto. Com conta sem perfil: completar e voltar.
 */
export function Paywall({ remaining, email, loading }: { remaining: number; email: string | null; loading: boolean }) {
  const lang = useLang();
  const t = useT().paywall;
  if (loading) return <section className="card paywall" aria-busy="true" />;
  const here = () => location.pathname + location.hash;
  return (
    <section className="card paywall" aria-labelledby="paywall-title">
      <p className="eyebrow">{t.eyebrow}</p>
      <h2 className="h2" id="paywall-title" tabIndex={-1}>
        {t.free(PREVIEW_STEPS)}
        {t.rest(remaining)}
      </h2>
      <p className="lead">{email ? t.signedAs(email) : t.lead(null)}</p>
      <div className="paywall__actions">
        {email ? (
          <a
            className="btn btn--primary btn--lg"
            href={`${path(lang, 'account')}?completar=1`}
            onClick={(e) => {
              e.currentTarget.href = `${path(lang, 'account')}?completar=1&volta=${encodeURIComponent(here())}`;
            }}
          >
            {t.complete}
          </a>
        ) : (
          <>
            <a
              className="btn btn--primary btn--lg"
              href={path(lang, 'signin')}
              onClick={(e) => {
                // volta para este ponto da lição depois de entrar e completar o perfil
                e.currentTarget.href = signinPath(lang, here());
              }}
            >
              {t.see(null)}
            </a>
            <a
              className="btn btn--lg"
              href={path(lang, 'signin')}
              onClick={(e) => {
                e.currentTarget.href = signinPath(lang, here());
              }}
            >
              {t.bought}
            </a>
          </>
        )}
      </div>
    </section>
  );
}
