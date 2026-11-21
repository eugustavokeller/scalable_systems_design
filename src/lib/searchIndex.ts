import { glossaryIn } from '@/course/glossary';
import { chaptersIn, lessonsIn } from '@/course/curriculum';
import { plain } from '@/components/RichText';
import { dict, lessonPath, path, type Lang } from '@/i18n';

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

export function buildIndex(lang: Lang = 'pt'): Item[] {
  const t = dict(lang);
  const LESSONS = lessonsIn(lang);
  const CHAPTERS = chaptersIn(lang);
  const items: Item[] = [
    { kind: 'página', title: t.nav.lab, sub: t.palette.labSub, href: path(lang, 'lab'), hay: t.palette.labHay },
    { kind: 'página', title: t.palette.course, sub: t.palette.courseSub, href: `${path(lang, 'app')}#curso`, hay: t.palette.courseHay },
  ];
  for (const l of LESSONS) {
    const ch = CHAPTERS.find((c) => c.id === l.chapter)!;
    const href = lessonPath(lang, l.slug);
    items.push({ kind: 'lição', title: l.title, sub: `${ch.num} · ${ch.title}`, href, hay: norm(`${l.title} ${l.summary} ${l.goals.join(' ')}`) });
    l.steps.forEach((s, i) =>
      items.push({
        kind: 'passo',
        title: s.title,
        sub: t.palette.stepSub(l.title, i + 1),
        href: `${href}#passo-${i + 1}`,
        hay: norm(`${s.title} ${plain(s.body.join(' '))}`),
      }),
    );
  }
  for (const [term, def] of Object.entries(glossaryIn(lang))) {
    const owner = LESSONS.find((l) => l.steps.some((s) => s.body.join(' ').toLowerCase().includes(`[[${term}]]`)));
    items.push({ kind: 'termo', title: term, sub: def, href: owner ? lessonPath(lang, owner.slug) : path(lang, 'app'), hay: norm(`${term} ${def}`) });
  }
  return items;
}
