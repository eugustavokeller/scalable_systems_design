import { useState, type RefObject } from 'react';
import { useAccount } from '@/lib/account';
import { path } from '@/i18n';
import { useLang } from '@/i18n/react';

/**
 * Extra de apoiador (ADR 0020): baixar o diagrama do Laboratório em SVG ou PNG. O SVG da tela usa
 * classes e variáveis de CSS; para o arquivo ficar igual fora do site, as cores e fontes calculadas
 * são copiadas para cada elemento. Os pacotes em movimento ficam de fora (é um retrato da arquitetura).
 */
const PROPS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-transform'];

function snapshotSvg(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelector('.particles')?.replaceChildren();
  const src = svg.querySelectorAll<SVGElement>('*');
  const dst = clone.querySelectorAll<SVGElement>('*');
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const style = PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
    dst[i].setAttribute('style', `${dst[i].getAttribute('style') ?? ''};${style}`);
  });
  const bg = getComputedStyle(svg.closest('.stage__canvas') ?? document.body).backgroundColor;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('style', `background:${bg}`);
  const [, , w, h] = (svg.getAttribute('viewBox') ?? '0 0 1000 560').split(/\s+/).map(Number);
  clone.setAttribute('width', String(Math.round(w)));
  clone.setAttribute('height', String(Math.round(h)));
  return new XMLSerializer().serializeToString(clone);
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function toPng(svgText: string, w: number, h: number): Promise<Blob> {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
  await new Promise<void>((ok, fail) => {
    img.onload = () => ok();
    img.onerror = () => fail(new Error('svg'));
    img.src = url;
  });
  const scale = 2;
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return new Promise((ok) => c.toBlob((b) => ok(b!), 'image/png'));
}

export function DiagramExport({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const lang = useLang();
  const a = useAccount();
  const [busy, setBusy] = useState(false);
  const supporter = (a.supporter?.level ?? 0) > 0 || a.admin;
  const label = lang === 'en' ? { svg: 'Download SVG', png: 'Download PNG', locked: 'Export diagram (supporters)' } : { svg: 'Baixar SVG', png: 'Baixar PNG', locked: 'Exportar diagrama (apoiadores)' };
  if (a.status !== 'ok') return null;
  if (!supporter)
    return (
      <div className="diagram-export">
        <a className="btn btn--sm" href={path(lang, 'buy')}>
          {label.locked}
        </a>
      </div>
    );
  const svg = () => stage.current?.querySelector<SVGSVGElement>('svg.simview') ?? null;
  return (
    <div className="diagram-export">
      <button
        type="button"
        className="btn btn--sm"
        onClick={() => {
          const s = svg();
          if (s) download(new Blob([snapshotSvg(s)], { type: 'image/svg+xml' }), 'diagrama.svg');
        }}
      >
        {label.svg}
      </button>
      <button
        type="button"
        className="btn btn--sm"
        disabled={busy}
        onClick={async () => {
          const s = svg();
          if (!s) return;
          setBusy(true);
          try {
            const text = snapshotSvg(s);
            const [, , w, h] = (s.getAttribute('viewBox') ?? '0 0 1000 560').split(/\s+/).map(Number);
            download(await toPng(text, Math.round(w), Math.round(h)), 'diagrama.png');
          } finally {
            setBusy(false);
          }
        }}
      >
        {label.png}
      </button>
    </div>
  );
}
