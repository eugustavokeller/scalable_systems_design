import { describe, expect, it } from 'vitest';
import { editUrl, fixUrl } from './site';

describe('links de contribuição', () => {
  it('abre a issue de correção com a lição preenchida', () => {
    const u = new URL(fixUrl('https://github.com/x/y', 'cache', 'Cache'));
    expect(u.pathname).toBe('/x/y/issues/new');
    expect(u.searchParams.get('template')).toBe('correcao.yml');
    expect(u.searchParams.get('licao')).toBe('Cache (cache)');
  });
  it('edita o arquivo da lição', () => {
    expect(editUrl('https://github.com/x/y', 'cdn')).toBe('https://github.com/x/y/edit/main/src/course/lessons/cdn.ts');
  });
});
