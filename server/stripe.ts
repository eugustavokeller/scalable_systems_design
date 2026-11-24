import Stripe from 'stripe';
import { PRODUCT, TEAM_PRODUCT, type CheckoutInfo, type Payments, type PaymentEvent } from './app.ts';

/**
 * Stripe Checkout em modo pagamento único. Preço, meios de pagamento (cartão, Pix) e
 * cupons são configurados no painel do Stripe, não aqui.
 */
/**
 * Dois preços do mesmo produto (ADR 0017): `priceId` em BRL (cartão e Pix) para o português e
 * `priceIdEn` em USD para quem compra pela versão em inglês. Sem `priceIdEn`, todos pagam `priceId`.
 */
/**
 * Plano para times (ADR 0019): `teamPriceId` (BRL) e `teamPriceIdEn` (USD) são preços POR ASSENTO;
 * o checkout cobra `quantity` = assentos e gera fatura (empresa costuma precisar de uma).
 */
export function stripePayments(o: {
  secretKey: string;
  webhookSecret: string;
  priceId: string;
  priceIdEn?: string | null;
  teamPriceId?: string | null;
  teamPriceIdEn?: string | null;
}): Payments {
  // timeout curto e retries: o SDK repete com a mesma chave de idempotência, sem cobrar duas vezes
  const stripe = new Stripe(o.secretKey, { timeout: 10_000, maxNetworkRetries: 2 });
  const info = (s: Stripe.Checkout.Session): CheckoutInfo => ({
    id: s.id,
    paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required',
    email: s.customer_details?.email ?? s.customer_email ?? null,
    amount: s.amount_total,
    currency: s.currency,
    paymentIntent: typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? null),
    product: s.metadata?.produto ?? null,
    lang: s.metadata?.idioma === 'en' ? 'en' : 'pt',
    seats: s.metadata?.assentos ? Number(s.metadata.assentos) : null,
  });
  const teamPrice = (lang: 'pt' | 'en') => (lang === 'en' && o.teamPriceIdEn ? o.teamPriceIdEn : o.teamPriceId);
  return {
    teams: !!o.teamPriceId,
    async createCheckout({ email, successUrl, cancelUrl, lang = 'pt', seats }) {
      const team = seats !== undefined;
      const s = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [team ? { price: teamPrice(lang)!, quantity: seats } : { price: lang === 'en' && o.priceIdEn ? o.priceIdEn : o.priceId, quantity: 1 }],
        customer_email: email,
        success_url: successUrl,
        cancel_url: cancelUrl,
        allow_promotion_codes: true,
        locale: lang === 'en' ? 'en' : 'pt-BR',
        metadata: team ? { produto: TEAM_PRODUCT, idioma: lang, assentos: String(seats) } : { produto: PRODUCT, idioma: lang },
        // time: nome da empresa e identificação fiscal na fatura
        ...(team ? { invoice_creation: { enabled: true }, tax_id_collection: { enabled: true }, billing_address_collection: 'required' as const } : {}),
      });
      if (!s.url) throw new Error('Stripe não devolveu a URL do checkout.');
      return { url: s.url };
    },
    async getCheckout(id) {
      return info(await stripe.checkout.sessions.retrieve(id));
    },
    parseWebhook(raw, signature): PaymentEvent {
      const ev = stripe.webhooks.constructEvent(raw, signature, o.webhookSecret);
      switch (ev.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
          return { eventId: ev.id, type: 'paid', checkout: info(ev.data.object) };
        case 'charge.refunded': {
          const pi = ev.data.object.payment_intent;
          const id = typeof pi === 'string' ? pi : pi?.id;
          return id && ev.data.object.refunded ? { eventId: ev.id, type: 'refunded', paymentIntent: id } : { type: 'ignored' };
        }
        // contestação (chargeback): suspende ao abrir, devolve se o Stripe ganhar a disputa
        case 'charge.dispute.created':
        case 'charge.dispute.closed': {
          const d = ev.data.object;
          const id = typeof d.payment_intent === 'string' ? d.payment_intent : d.payment_intent?.id;
          if (!id) return { type: 'ignored' };
          if (ev.type === 'charge.dispute.created') return { eventId: ev.id, type: 'disputed', paymentIntent: id };
          return d.status === 'won' ? { eventId: ev.id, type: 'dispute_won', paymentIntent: id } : { type: 'ignored' };
        }
        default:
          return { type: 'ignored' };
      }
    },
  };
}
