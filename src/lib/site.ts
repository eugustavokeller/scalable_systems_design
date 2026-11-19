/**
 * Endereço público do repositório (ex.: https://github.com/usuario/repo).
 * Sem ele, os links "sugerir correção" e "editar" das lições não aparecem:
 * com o repositório privado, eles levariam o aluno a uma página 404.
 */
export const REPO_URL = (import.meta.env.PUBLIC_REPO_URL as string | undefined)?.replace(/\/$/, '') || null;

/** Link para abrir uma issue de correção já preenchida com a lição e o passo. */
export function fixUrl(repo: string, slug: string, title: string) {
  const q = new URLSearchParams({ template: 'correcao.yml', title: `[${slug}] `, licao: `${title} (${slug})` });
  return `${repo}/issues/new?${q}`;
}

export const editUrl = (repo: string, slug: string) => `${repo}/edit/main/src/course/lessons/${slug}.ts`;
