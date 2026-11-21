import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import type { Item } from '@/lib/searchIndex';
import { withLang, useLang, useT } from '@/i18n/react';

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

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

function CommandPalette() {
  const lang = useLang();
  const t = useT().palette;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // o índice (currículo inteiro + glossário) só é baixado quando a busca abre, não em toda página
  const [index, setIndex] = useState<Item[]>([]);
  useEffect(() => {
    if (open && !index.length) void import('@/lib/searchIndex').then((m) => setIndex(m.buildIndex(lang)));
  }, [open, index.length, lang]);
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
    <div className="palette" role="dialog" aria-modal="true" aria-label={t.aria} onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="palette__box">
        <div className="palette__input">
          <Icon name="search" size={18} />
          <input
            ref={input}
            autoFocus
            value={q}
            placeholder={t.placeholder}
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
          {results.length === 0 && <li className="palette__empty">{t.none(q)}</li>}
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
              <span className="palette__kind">{t.kind[it.kind]}</span>
            </li>
          ))}
        </ul>
        <div className="palette__foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> {t.nav}</span>
          <span><kbd>↵</kbd> {t.open}</span>
          <span><kbd>/</kbd> {t.or} <kbd>⌘K</kbd> {t.search}</span>
        </div>
      </div>
    </div>
  );
}

export default withLang(CommandPalette);
