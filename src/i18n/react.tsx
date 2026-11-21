import { createContext, useContext, type ComponentType } from 'react';
import { dict, type Lang } from './index';

/**
 * Idioma nas ilhas React. Cada ilha recebe `lang` do Astro (que sabe o idioma da página) e o
 * repassa por contexto; os componentes de dentro usam `useLang()` / `useT()`.
 */
const LangContext = createContext<Lang>('pt');

export const useLang = () => useContext(LangContext);
export const useT = () => dict(useContext(LangContext));

/** Envolve a raiz de uma ilha: `<Ilha lang="en" />` vale para tudo que ela renderiza. */
export function withLang<P extends object>(C: ComponentType<P>) {
  const Wrapped = (props: P & { lang?: Lang }) => (
    <LangContext.Provider value={props.lang ?? 'pt'}>
      <C {...props} />
    </LangContext.Provider>
  );
  Wrapped.displayName = `withLang(${C.displayName ?? C.name ?? 'Island'})`;
  return Wrapped;
}

/** Idioma da página no navegador (para código fora do React, como lib/account.ts). */
export const pageLang = (): Lang => (typeof document !== 'undefined' && document.documentElement.lang.startsWith('en') ? 'en' : 'pt');
