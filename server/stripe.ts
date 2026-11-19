import Stripe from 'stripe';
import type { CheckoutInfo, Payments, PaymentEvent } from './app.ts';

/**
 * Stripe Checkout em modo pagamento único. Preço, meios de pagamento (cartão, Pix) e
 * cupons são configurados no painel do Stripe, não aqui.
 */
export function stripePayments(o: { secretKey: string; webhookSecret: string; priceId: string }): Payments {
  const stripe = new Stripe(o.secretKey);
  const info = (s: Stripe.Checkout.Session): CheckoutInfo => ({
    id: s.id,
    paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required',
    email: s.customer_details?.email ?? s.customer_email ?? null,
    amount: s.amount_total,
    currency: s.currency,
    paymentIntent: typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? null),
  });
  return {
    async createCheckout({ email, successUrl, cancelUrl }) {
      const s = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ price: o.priceId, quantity: 1 }],
        customer_email: email,
        success_url: successUrl,
        cancel_url: cancelUrl,
        allow_promotion_codes: true,
        locale: 'pt-BR',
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
          return { type: 'paid', checkout: info(ev.data.object) };
        case 'charge.refunded': {
          const pi = ev.data.object.payment_intent;
          const id = typeof pi === 'string' ? pi : pi?.id;
          return id && ev.data.object.refunded ? { type: 'refunded', paymentIntent: id } : { type: 'ignored' };
        }
        default:
          return { type: 'ignored' };
      }
    },
  };
}
