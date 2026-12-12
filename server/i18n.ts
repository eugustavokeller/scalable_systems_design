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
  buy: { pt: '/apoie', en: '/en/support' },
  verify: { pt: '/verificar', en: '/en/verify' },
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
  'Evento inválido.': 'Invalid event.',
  'Planos para times ainda não configurados.': 'Team plans are not set up yet.',
  'Escolha de 3 a 200 assentos.': 'Choose between 3 and 200 seats.',
  'Você não administra um time.': 'You do not manage a team.',
  'Assentos insuficientes. Compre mais ou remova alguém.': 'Not enough seats. Buy more or remove someone.',
  'Nenhum e-mail válido.': 'No valid email.',
  'Essa pessoa não está no time.': 'That person is not on the team.',
  'Erro interno.': 'Internal error.',
  'Confirme que você não é um robô.': 'Confirm that you are not a robot.',
  'Confirme o seu e-mail antes de contribuir.': 'Confirm your email before contributing.',
  'Escolha um valor entre US$ 1 e US$ 1.000.': 'Choose an amount between US$ 1 and US$ 1,000.',
  'Você não tem contribuição mensal.': 'You do not have a monthly contribution.',
  'Escolha um valor entre R$ 5 e R$ 5.000.': 'Choose an amount between R$ 5 and R$ 5,000.',
  'Complete o perfil para emitir o certificado.': 'Complete your profile to issue the certificate.',
  'Coloque o seu nome no perfil para emitir o certificado.': 'Add your name to your profile to issue the certificate.',
  'O curso ainda não está completo na sua conta. Abra o seu progresso para salvar as lições que faltam.':
    'The course is not complete in your account yet. Open your progress to save the remaining lessons.',
};

export const errorText = (msg: string, lang: Lang) => (lang === 'en' ? (ERRORS_EN[msg] ?? msg) : msg);

/** E-mails que a API manda. */
export const MAIL = {
  pt: {
    brand: 'Sistemas que Escalam',
    loginSubject: 'Seu link de acesso: Sistemas que Escalam',
    loginText: (link: string) =>
      `Para entrar, abra este link e clique em "Entrar" (vale por 30 minutos e só uma vez):\n\n${link}\n\nSe não foi você quem pediu, ignore este e-mail.`,
    thanksSubject: 'Obrigado por apoiar o Sistemas que Escalam',
    thanksText: (o: { amount: string; monthly: boolean; account: string }) =>
      `Obrigado! Recebemos a sua contribuição de ${o.amount}${o.monthly ? ' por mês' : ''}.\n\n` +
      `Ela mantém o curso gratuito e aberto para todo mundo. Os extras de apoiador já estão na sua conta: ${o.account}\n\n` +
      (o.monthly ? `Você pode mudar o valor ou cancelar a contribuição mensal quando quiser, na sua conta.\n\n` : '') +
      `Se a contribuição foi um engano, responda este e-mail em até 7 dias que devolvemos o valor.`,
  },
  en: {
    brand: 'Break the Systems',
    loginSubject: 'Your sign-in link: Break the Systems',
    loginText: (link: string) =>
      `To sign in, open this link and click "Sign in" (valid for 30 minutes, one use only):\n\n${link}\n\nIf you did not ask for it, ignore this email.`,
    thanksSubject: 'Thank you for supporting Break the Systems',
    thanksText: (o: { amount: string; monthly: boolean; account: string }) =>
      `Thank you! We received your contribution of ${o.amount}${o.monthly ? ' per month' : ''}.\n\n` +
      `It keeps the course free and open for everyone. Your supporter extras are already in your account: ${o.account}\n\n` +
      (o.monthly ? `You can change the amount or cancel the monthly contribution any time from your account.\n\n` : '') +
      `If the contribution was a mistake, reply to this email within 7 days and we will refund it.`,
  },
} satisfies Record<Lang, unknown>;
