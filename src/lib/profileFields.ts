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

/** Contribuições (ADR 0020): valores em centavos de dólar. */
export const MIN_CONTRIBUTION = 100;
export const MAX_CONTRIBUTION = 100_000;
export const SUGGESTED_CONTRIBUTION = 500;
export const QUICK_AMOUNTS = [300, 500, 1000, 2500];
export const MONTHLY_AMOUNTS = [300, 500, 1000];
/** Soma de contribuições a partir da qual vêm os extras do segundo nível (acesso antecipado e voto). */
export const GOLD_TOTAL = 2500;
