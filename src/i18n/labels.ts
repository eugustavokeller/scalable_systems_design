import type { Lang } from './index';
import { LABELS_EN, RULES_EN } from './labels.en';

/**
 * Rótulos curtos da simulação (nomes de nós, controles, opções, metas de desafio, eventos do roteiro,
 * modelos e missões do Laboratório), traduzidos por um dicionário global: o mesmo rótulo aparece em
 * muitas lições e precisa sair igual em todas. Chave = o texto em português, exatamente.
 * Sem tradução, sai o original; o teste (i18n.test.ts) lista os que faltam.
 */
export function label(pt: string, lang: Lang): string {
  if (lang === 'pt') return pt;
  return translateLabel(pt) ?? pt;
}

/** A tradução, ou null se o dicionário não cobre o rótulo. */
export function translateLabel(pt: string): string | null {
  const hit = LABELS_EN[pt];
  if (hit !== undefined) return hit;
  for (const [re, fn] of RULES_EN) {
    const m = re.exec(pt);
    if (m) {
      const out = fn(m);
      if (out !== null) return out;
    }
  }
  return null;
}
