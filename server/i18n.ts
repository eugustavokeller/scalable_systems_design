import type { IncomingMessage } from 'node:http';

/**
 * Idioma na API (ADR 0017). O site manda `x-lang` em toda chamada (src/lib/account.ts); os links e
 * redirecionamentos usam o idioma do caminho (`/en/...`). Sem coluna no banco: o idioma de cada
 * e-mail é o da página em que a pessoa pediu o link ou comprou.
 */
export type Lang = 'pt' | 'en';

export const asLang = (v: unknown): Lang => (v === 'en' ? 'en' : 'pt');
export const langOfPath = (p: string | null | undefined): Lang => (p && (p === '/en' || p.startsWith('/en/')) ? 'en' : 'pt');
export const langOfReq = (req: IncomingMessage): Lang => asLang(String(req.headers['x-lang'] ?? ''));

/** Caminhos das páginas que a API usa (iguais a src/i18n/index.ts). */
export const PAGES = {
  app: { pt: '/app', en: '/en/app' },
  signin: { pt: '/entrar', en: '/en/sign-in' },
  account: { pt: '/conta', en: '/en/account' },
  buy: { pt: '/assinar', en: '/en/pricing' },
  refund: { pt: '/reembolso', en: '/en/refund' },
} as const;
export const page = (lang: Lang, k: keyof typeof PAGES) => PAGES[k][lang];

/** Mensagens de erro da API em inglês. Chave: a mensagem em português (a que o código lança). */
export const ERRORS_EN: Record<string, string> = {
  'Muitas tentativas. Tente de novo em alguns minutos.': 'Too many attempts. Try again in a few minutes.',
  'Corpo grande demais.': 'Request body too large.',
  'Envie JSON.': 'Send JSON.',
  'JSON inválido.': 'Invalid JSON.',
  'Não autorizado.': 'Not authorized.',
  'Acesso restrito a administradores.': 'Restricted to administrators.',
  'Entre na sua conta.': 'Sign in to your account.',
  'Progresso inválido.': 'Invalid progress.',
  'Digite o e-mail da conta para confirmar.': 'Type the account email to confirm.',
  'E-mail inválido.': 'Invalid email.',
  'Este link de acesso não vale mais. Peça um novo.': 'This sign-in link is no longer valid. Request a new one.',
  'Pagamentos ainda não configurados.': 'Payments are not set up yet.',
  'Pagamentos não configurados.': 'Payments are not set up.',
  'Assinatura inválida.': 'Invalid signature.',
  'Lição inválida.': 'Invalid lesson.',
  'Escreva pelo menos uma frase.': 'Write at least one sentence.',
  'Status inválido.': 'Invalid status.',
  'Sugestão não encontrada.': 'Suggestion not found.',
  'Não encontrado.': 'Not found.',
  'Erro interno.': 'Internal error.',
};

export const errorText = (msg: string, lang: Lang) => (lang === 'en' ? (ERRORS_EN[msg] ?? msg) : msg);

/** E-mails que a API manda. */
export const MAIL = {
  pt: {
    brand: 'Sistemas que Escalam',
    loginSubject: 'Seu link de acesso: Sistemas que Escalam',
    loginText: (link: string) =>
      `Para entrar, abra este link e clique em "Entrar" (vale por 30 minutos e só uma vez):\n\n${link}\n\nSe não foi você quem pediu, ignore este e-mail.`,
    welcomeSubject: 'Compra confirmada: Sistemas que Escalam',
    welcomeText: (o: { email: string; link: string; account: string; refund: string }) =>
      `Obrigado pela compra! O curso completo já está liberado para ${o.email}.\n\n` +
      `Para entrar, abra este link (vale por 3 dias e só uma vez):\n\n${o.link}\n\n` +
      `Depois disso, entre quando quiser em ${o.account} com este e-mail (pedindo um novo link) ou com uma conta Google deste mesmo e-mail.\n\n` +
      `Você tem 7 dias de garantia: se não gostar, responda este e-mail e devolvemos o valor (${o.refund}).`,
  },
  en: {
    brand: 'Break the Systems',
    loginSubject: 'Your sign-in link: Break the Systems',
    loginText: (link: string) =>
      `To sign in, open this link and click "Sign in" (valid for 30 minutes, one use only):\n\n${link}\n\nIf you did not ask for it, ignore this email.`,
    welcomeSubject: 'Purchase confirmed: Break the Systems',
    welcomeText: (o: { email: string; link: string; account: string; refund: string }) =>
      `Thank you for your purchase! The full course is now unlocked for ${o.email}.\n\n` +
      `To sign in, open this link (valid for 3 days, one use only):\n\n${o.link}\n\n` +
      `After that, sign in any time at ${o.account} with this email (requesting a new link) or with a Google account for this same email.\n\n` +
      `You have a 7-day guarantee: if you don't like it, reply to this email and we will refund you (${o.refund}).`,
  },
} satisfies Record<Lang, unknown>;
