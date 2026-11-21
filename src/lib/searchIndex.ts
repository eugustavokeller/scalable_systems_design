import { GLOSSARY } from '@/course/glossary';
import { CHAPTERS, LESSONS } from '@/course/curriculum';
import { plain } from '@/components/RichText';

/** Índice da busca (⌘K). Módulo à parte: o CommandPalette o importa só quando a busca abre. */
export interface Item {
  kind: 'lição' | 'passo' | 'termo' | 'página';
  title: string;
  sub: string;
  href: string;
  hay: string;
}

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export function buildIndex(): Item[] {
  const items: Item[] = [
    { kind: 'página', title: 'Laboratório', sub: 'Monte e quebre arquiteturas livremente', href: '/lab', hay: 'laboratorio lab sandbox playground' },
    { kind: 'página', title: 'Curso completo', sub: 'Todos os capítulos', href: '/app#curso', hay: 'curso inicio home' },
  ];
  for (const l of LESSONS) {
    const ch = CHAPTERS.find((c) => c.id === l.chapter)!;
    items.push({ kind: 'lição', title: l.title, sub: `${ch.num} · ${ch.title}`, href: `/licoes/${l.slug}`, hay: norm(`${l.title} ${l.summary} ${l.goals.join(' ')}`) });
    l.steps.forEach((s, i) =>
      items.push({
        kind: 'passo',
        title: s.title,
        sub: `${l.title} · passo ${i + 1}`,
        href: `/licoes/${l.slug}#passo-${i + 1}`,
        hay: norm(`${s.title} ${plain(s.body.join(' '))}`),
      }),
    );
  }
  for (const [term, def] of Object.entries(GLOSSARY)) {
    const owner = LESSONS.find((l) => l.steps.some((s) => s.body.join(' ').toLowerCase().includes(`[[${term}]]`)));
    items.push({ kind: 'termo', title: term, sub: def, href: owner ? `/licoes/${owner.slug}` : '/', hay: norm(`${term} ${def}`) });
  }
  return items;
}

