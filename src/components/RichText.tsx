import { Fragment, type ReactNode } from 'react';
import { glossaryIn } from '@/course/glossary';
import type { Lang } from '@/i18n';

/**
 * Markup mínimo e seguro (sem innerHTML): **negrito**, `código`, [[termo]].
 * O original injetava HTML de strings traduzidas direto no DOM; aqui nada vira HTML.
 */
const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g;

export function rich(text: string, lang: Lang = 'pt'): ReactNode {
  const GLOSSARY = glossaryIn(lang);
  return text.split(TOKEN).map((part, i) => {
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('[[')) {
      const term = part.slice(2, -2);
      const def = GLOSSARY[term.toLowerCase()];
      return (
        <span key={i} className="term" tabIndex={0} aria-describedby={undefined}>
          {term}
          {def && (
            <span className="term__tip" role="tooltip">
              <b>{term}</b>
              {def}
            </span>
          )}
        </span>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** Versão texto puro (para busca e metadados). */
export const plain = (text: string) => text.replace(/\*\*|`|\[\[|\]\]/g, '');
