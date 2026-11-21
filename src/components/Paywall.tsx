import { PREVIEW_STEPS, priceLabel } from '@/lib/paywall';
import { path, signinPath } from '@/i18n';
import { useLang, useT } from '@/i18n/react';

/** Cartão no lugar do passo bloqueado: o que falta, quanto custa e como entrar se já comprou. */
export function Paywall({ remaining, email, loading }: { remaining: number; email: string | null; loading: boolean }) {
  const lang = useLang();
  const t = useT().paywall;
  const PRICE_LABEL = priceLabel(lang);
  if (loading) return <section className="card paywall" aria-busy="true" />;
  return (
    <section className="card paywall" aria-labelledby="paywall-title">
      <p className="eyebrow">{t.eyebrow}</p>
      <h2 className="h2" id="paywall-title" tabIndex={-1}>
        {t.free(PREVIEW_STEPS)}
        {t.rest(remaining)}
      </h2>
      <p className="lead">{t.lead(PRICE_LABEL)}</p>
      <div className="paywall__actions">
        <a className="btn btn--primary btn--lg" href={path(lang, 'buy')}>
          {t.see(PRICE_LABEL)}
        </a>
        {email ? (
          <span className="muted">{t.signedAs(email)}</span>
        ) : (
          <a
            className="btn btn--lg"
            href={path(lang, 'signin')}
            onClick={(e) => {
              // volta para este ponto da lição depois de entrar
              e.currentTarget.href = signinPath(lang, location.pathname + location.hash);
            }}
          >
            {t.bought}
          </a>
        )}
      </div>
    </section>
  );
}
