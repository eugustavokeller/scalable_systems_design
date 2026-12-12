/**
 * Campos do perfil exigidos para liberar o curso (ADR 0020). Compartilhado entre o site e a API
 * (`server/` importa este arquivo), para as duas pontas validarem as mesmas opções.
 * Os rótulos de cada opção ficam nos dicionários (`src/i18n`).
 */
export const ROLES = ['estudante', 'backend', 'frontend', 'fullstack', 'mobile', 'devops-sre', 'dados', 'arquitetura', 'lideranca', 'outro'] as const;
export const LEVELS = ['estudante', 'junior', 'pleno', 'senior', 'staff', 'gestao'] as const;
export const GOALS = ['entrevista', 'trabalho', 'estudo', 'curiosidade', 'ensinar'] as const;
export const SOURCES = ['google', 'linkedin', 'youtube', 'github', 'indicacao', 'comunidade', 'outro'] as const;

/** Versão dos termos e da política de privacidade. Mude quando o texto mudar: a pessoa aceita de novo. */
export const TERMS_VERSION = '2026-12-12';

/** País em ISO 3166-1 alfa-2 (ex.: BR, US, PT). */
export const COUNTRY = /^[A-Z]{2}$/;

export const oneOf = <T extends readonly string[]>(list: T, v: unknown): T[number] | null =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T[number]) : null;

/**
 * Contribuições (ADR 0020), em centavos. Duas moedas porque a conta Stripe é brasileira: cartão
 * emitido no Brasil só pode ser cobrado em reais ("You can only charge Brazilian cards in BRL in
 * Brazil"); cartão de fora paga em dólar. O site em português começa em reais e o em inglês em dólar.
 */
export const CURRENCIES = ['brl', 'usd'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const CONTRIBUTION: Record<Currency, { min: number; max: number; suggested: number; quick: number[]; monthly: number[]; symbol: string }> = {
  brl: { min: 500, max: 500_000, suggested: 2500, quick: [1500, 2500, 5000, 12500], monthly: [1500, 2500, 5000], symbol: 'R$' },
  usd: { min: 100, max: 100_000, suggested: 500, quick: [300, 500, 1000, 2500], monthly: [300, 500, 1000], symbol: 'US$' },
};
/** Câmbio fixo e redondo, usado só para somar reais e dólares no nível de apoiador (não no que é cobrado). */
export const BRL_PER_USD = 5;
export const toUsdCents = (amount: number, currency: string | null | undefined) =>
  (currency ?? 'usd').toLowerCase() === 'brl' ? Math.round(amount / BRL_PER_USD) : amount;
/** Valores em dólar (compatibilidade). */
export const MIN_CONTRIBUTION = CONTRIBUTION.usd.min;
export const MAX_CONTRIBUTION = CONTRIBUTION.usd.max;
export const SUGGESTED_CONTRIBUTION = CONTRIBUTION.usd.suggested;
export const QUICK_AMOUNTS = CONTRIBUTION.usd.quick;
export const MONTHLY_AMOUNTS = CONTRIBUTION.usd.monthly;
/** Soma de contribuições (em centavos de dólar, reais convertidos por BRL_PER_USD) para o selo dourado. */
export const GOLD_TOTAL = 2500;

/** Países (ISO 3166-1 alfa-2). O nome aparece no idioma da página, por Intl.DisplayNames. */
export const COUNTRIES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ ' +
  'OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');
