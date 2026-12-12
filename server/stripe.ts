import Stripe from 'stripe';
import { MONTHLY_PRODUCT, PRODUCT, type PaymentEvent, type PaymentInfo, type Payments } from './app.ts';

/**
 * Contribuições pelo Stripe Checkout (ADR 0020), sempre em dólar. O valor vem da página do site
 * (mínimo US$ 1), em `price_data`: não há preço cadastrado no painel do Stripe para manter em dia.
 * - uma vez: modo pagamento, com o botão "Doar" do Stripe;
 * - todo mês: modo assinatura com o mesmo valor; as cobranças seguintes chegam por `invoice.paid`.
 * O portal do Stripe (billing portal) deixa a pessoa mudar o cartão ou cancelar a mensal.
 */
export function stripePayments(o: { secretKey: string; webhookSecret: string; productName?: string }): Payments {
  // timeout curto e retries: o SDK repete com a mesma chave de idempotência, sem cobrar duas vezes
  const stripe = new Stripe(o.secretKey, { timeout: 10_000, maxNetworkRetries: 2 });
  const name = o.productName ?? 'Break the Systems';
  const idOf = (v: string | { id: string } | null | undefined) => (typeof v === 'string' ? v : (v?.id ?? null));
  const userOf = (v: string | null | undefined) => (v && /^\d{1,12}$/.test(v) ? Number(v) : null);

  const info = (s: Stripe.Checkout.Session): PaymentInfo => ({
    id: s.id,
    paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required',
    userId: userOf(s.client_reference_id) ?? userOf(s.metadata?.usuario),
    email: s.customer_details?.email ?? s.customer_email ?? null,
    amount: s.amount_total,
    currency: s.currency,
    paymentIntent: idOf(s.payment_intent),
    customer: idOf(s.customer),
    subscription: idOf(s.subscription),
    product: s.metadata?.produto ?? null,
    lang: s.metadata?.idioma === 'en' ? 'en' : 'pt',
  });

  return {
    async createCheckout({ userId, email, amount, currency, monthly, successUrl, cancelUrl, lang = 'pt' }) {
      const metadata = { produto: monthly ? MONTHLY_PRODUCT : PRODUCT, idioma: lang, usuario: String(userId) };
      const s = await stripe.checkout.sessions.create({
        mode: monthly ? 'subscription' : 'payment',
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency,
              unit_amount: amount,
              product_data: { name: lang === 'en' ? `Contribution to ${name}` : `Contribuição ao ${name}` },
              ...(monthly ? { recurring: { interval: 'month' as const } } : {}),
            },
          },
        ],
        customer_email: email,
        client_reference_id: String(userId),
        success_url: successUrl,
        cancel_url: cancelUrl,
        locale: lang === 'en' ? 'en' : 'pt-BR',
        metadata,
        // a mensal guarda os mesmos dados na assinatura: as faturas seguintes trazem a conta junto
        ...(monthly
          ? { subscription_data: { metadata } }
          : { submit_type: 'donate' as const, customer_creation: 'always' as const, payment_intent_data: { metadata } }),
      });
      if (!s.url) throw new Error('Stripe não devolveu a URL do checkout.');
      return { url: s.url };
    },
    async getCheckout(id) {
      return info(await stripe.checkout.sessions.retrieve(id));
    },
    async portal({ customer, returnUrl }) {
      const p = await stripe.billingPortal.sessions.create({ customer, return_url: returnUrl });
      return { url: p.url };
    },
    parseWebhook(raw, signature): PaymentEvent {
      const ev = stripe.webhooks.constructEvent(raw, signature, o.webhookSecret);
      switch (ev.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
          return { eventId: ev.id, type: 'paid', checkout: info(ev.data.object) };
        // meses seguintes da contribuição mensal (o primeiro já veio pelo checkout)
        case 'invoice.paid': {
          const inv = ev.data.object;
          if (inv.billing_reason !== 'subscription_cycle') return { type: 'ignored' };
          const sub = inv.parent?.subscription_details;
          const meta = sub?.metadata ?? {};
          const pi = (inv as unknown as { payment_intent?: string | { id: string } | null }).payment_intent;
          return {
            eventId: ev.id,
            type: 'paid',
            checkout: {
              id: inv.id ?? `in_${ev.id}`,
              paid: inv.status === 'paid',
              userId: userOf(meta.usuario),
              email: inv.customer_email ?? null,
              amount: inv.amount_paid,
              currency: inv.currency,
              paymentIntent: idOf(pi ?? null),
              customer: idOf(inv.customer as string | { id: string } | null),
              subscription: idOf(sub?.subscription as string | { id: string } | undefined),
              product: meta.produto ?? MONTHLY_PRODUCT,
              lang: meta.idioma === 'en' ? 'en' : 'pt',
            },
          };
        }
        case 'charge.refunded': {
          const id = idOf(ev.data.object.payment_intent);
          return id && ev.data.object.refunded ? { eventId: ev.id, type: 'refunded', paymentIntent: id } : { type: 'ignored' };
        }
        // contestação (chargeback): a contribuição deixa de contar ao abrir e volta se o Stripe ganhar
        case 'charge.dispute.created':
        case 'charge.dispute.closed': {
          const d = ev.data.object;
          const id = idOf(d.payment_intent);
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
