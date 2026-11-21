import { PREVIEW_STEPS, PRICE_LABEL } from '@/lib/paywall';

/** Cartão no lugar do passo bloqueado: o que falta, quanto custa e como entrar se já comprou. */
export function Paywall({ remaining, email, loading }: { remaining: number; email: string | null; loading: boolean }) {
  if (loading) return <section className="card paywall" aria-busy="true" />;
  return (
    <section className="card paywall" aria-labelledby="paywall-title">
      <p className="eyebrow">Curso completo</p>
      <h2 className="h2" id="paywall-title" tabIndex={-1}>
        {PREVIEW_STEPS === 1 ? 'O primeiro passo é grátis.' : `Os ${PREVIEW_STEPS} primeiros passos são grátis.`} Os outros {remaining} e o quiz fazem parte do curso
        completo.
      </h2>
      <p className="lead">
        Todas as lições, desafios, quiz e certificado, sem prazo de acesso{PRICE_LABEL ? ` por ${PRICE_LABEL}, pagamento único` : ' e pagamento único'}.
        A primeira lição e o Laboratório continuam liberados na sua conta.
      </p>
      <div className="paywall__actions">
        <a className="btn btn--primary btn--lg" href="/assinar">
          {PRICE_LABEL ? `Ver o curso completo (${PRICE_LABEL})` : 'Ver o curso completo'}
        </a>
        {email ? (
          <span className="muted">Entrou como {email}, ainda sem o curso completo.</span>
        ) : (
          <a
            className="btn btn--lg"
            href="/entrar"
            onClick={(e) => {
              // volta para este ponto da lição depois de entrar
              e.currentTarget.href = `/entrar?volta=${encodeURIComponent(location.pathname + location.hash)}`;
            }}
          >
            Já comprei: entrar
          </a>
        )}
      </div>
    </section>
  );
}
