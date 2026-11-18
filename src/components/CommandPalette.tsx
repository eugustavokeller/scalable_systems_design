import { useEffect, useMemo, useRef, useState } from 'react';
import { GLOSSARY } from '@/course/glossary';
import { CHAPTERS, LESSONS } from '@/course/curriculum';
import { Icon } from './Icon';
import { plain } from './RichText';

interface Item {
  kind: 'lição' | 'passo' | 'termo' | 'página';
  title: string;
  sub: string;
  href: string;
  hay: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function buildIndex(): Item[] {
  const items: Item[] = [
    { kind: 'página', title: 'Laboratório', sub: 'Monte e quebre arquiteturas livremente', href: '/lab', hay: 'laboratorio lab sandbox playground' },
    { kind: 'página', title: 'Curso completo', sub: 'Todos os capítulos', href: '/#curso', hay: 'curso inicio home' },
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

function search(index: Item[], q: string): Item[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return index.filter((i) => i.kind === 'lição' || i.kind === 'página');
  const score = (it: Item) => {
    const t = norm(it.title);
    let s = 0;
    for (const w of words) {
      if (t.startsWith(w)) s += 6;
      else if (t.includes(w)) s += 4;
      else if (it.hay.includes(w)) s += 1;
      else return 0;
    }
    return s + (it.kind === 'lição' ? 2 : it.kind === 'termo' ? 1 : 0);
  };
  return index
    .map((it) => [it, score(it)] as const)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([it]) => it);
}

const KIND_ICON = { lição: 'book', passo: 'right', termo: 'bulb', página: 'flask' } as const;

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const index = useMemo(() => (open ? buildIndex() : []), [open]);
  const results = useMemo(() => search(index, q), [index, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea');
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === 'Escape') setOpen(false);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('dss:search', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dss:search', onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
    }
  }, [open]);
  useEffect(() => setSel(0), [q]);

  if (!open) return null;

  const go = (it: Item | undefined) => {
    if (!it) return;
    setOpen(false);
    location.href = it.href;
  };

  return (
    <div className="palette" role="dialog" aria-modal="true" aria-label="Buscar no curso" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="palette__box">
        <div className="palette__input">
          <Icon name="search" size={18} />
          <input
            ref={input}
            autoFocus
            value={q}
            placeholder="Buscar lições, passos e termos…"
            onChange={(e) => setQ(e.target.value)}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[sel] ? `pal-${sel}` : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setSel((s) => Math.min(results.length - 1, s + 1));
              else if (e.key === 'ArrowUp') setSel((s) => Math.max(0, s - 1));
              else if (e.key === 'Enter') go(results[sel]);
              else return;
              e.preventDefault();
            }}
          />
          <kbd>esc</kbd>
        </div>
        <ul className="palette__list" id="palette-list" role="listbox">
          {results.length === 0 && <li className="palette__empty">Nada encontrado para “{q}”.</li>}
          {results.map((it, i) => (
            <li
              key={`${it.href}-${it.title}`}
              id={`pal-${i}`}
              role="option"
              aria-selected={i === sel}
              className={i === sel ? 'is-sel' : ''}
              onMouseEnter={() => setSel(i)}
              onClick={() => go(it)}
            >
              <span className={`palette__icon palette__icon--${it.kind}`}>
                <Icon name={KIND_ICON[it.kind]} size={15} />
              </span>
              <span className="palette__text">
                <b>{it.title}</b>
                <small>{it.sub}</small>
              </span>
              <span className="palette__kind">{it.kind}</span>
            </li>
          ))}
        </ul>
        <div className="palette__foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navegar</span>
          <span><kbd>↵</kbd> abrir</span>
          <span><kbd>/</kbd> ou <kbd>⌘K</kbd> buscar</span>
        </div>
      </div>
    </div>
  );
}
