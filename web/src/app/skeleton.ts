import { t as uiText } from './i18n.ts';
// Skeletons for signed-out pages (docs/UX.md §3): the shell renders the
// requested page as grey placeholder blocks shaped like its real content,
// under the Inloggen dialog. Nothing is fetched: band content needs sign-in.
// Each page is a small description (a list column and a few block kinds);
// skeletonHtml turns it into markup. Pure: no DOM, no data.

/** A block in the page: a heading bar, rows of a list, a sheet of text lines,
 *  a calendar grid, recording rows with a waveform, chat bubbles or cards. */
export type Block =
  | { k: 'head' }
  | { k: 'rows'; n: number; lead?: boolean }
  | { k: 'sheet'; n: number }
  | { k: 'grid'; cols: number; rows: number }
  | { k: 'wave'; n: number }
  | { k: 'chat'; n: number }
  | { k: 'cards'; n: number };
/** side: rows in a left list column (0 = none). */
export interface Shape { title: string; side: number; main: Block[] }

export const SHAPES: Record<string, Shape> = {
  vandaag: { get title() { return uiText('rail.vandaag') }, side: 0, main: [{ k: 'head' }, { k: 'cards', n: 4 }] },
  liedjes: { get title() { return uiText('rail.liedjes') }, side: 11, main: [{ k: 'head' }, { k: 'sheet', n: 18 }] },
  setlijsten: { get title() { return uiText('rail.setlijsten') }, side: 6, main: [{ k: 'head' }, { k: 'rows', n: 12, lead: true }] },
  planner: { get title() { return uiText('landing.bs2H') }, side: 0, main: [{ k: 'head' }, { k: 'grid', cols: 7, rows: 5 }] },
  oefenen: { get title() { return uiText('landing.bs3H') }, side: 0, main: [{ k: 'head' }, { k: 'cards', n: 6 }] },
  opnames: { get title() { return uiText('landing.bs4H') }, side: 7, main: [{ k: 'head' }, { k: 'wave', n: 7 }] },
  repetitie: { get title() { return uiText('landing.stE') }, side: 0, main: [{ k: 'head' }, { k: 'rows', n: 9, lead: true }] },
  afspraak: { get title() { return uiText('firstday.event') }, side: 0, main: [{ k: 'head' }, { k: 'cards', n: 4 }] },
  overleg: { get title() { return uiText('landing.bs5H') }, side: 8, main: [{ k: 'head' }, { k: 'chat', n: 7 }] },
  scene: { get title() { return uiText('rail.scene') }, side: 0, main: [{ k: 'head' }, { k: 'rows', n: 8, lead: true }] },
  band: { get title() { return uiText('rail.band') }, side: 0, main: [{ k: 'head' }, { k: 'cards', n: 4 }] },
  ik: { get title() { return uiText('rail.ik') }, side: 0, main: [{ k: 'head' }, { k: 'cards', n: 3 }] },
  agenda: { get title() { return uiText('landing.bs2H') }, side: 0, main: [{ k: 'head' }, { k: 'rows', n: 8, lead: true }] },
  beheer: { get title() { return uiText('firstday.admin') }, side: 0, main: [{ k: 'head' }, { k: 'cards', n: 4 }] },
};

/** The page's shape; an unknown view falls back to Liedjes (the home page). */
export const shapeFor = (view: string): Shape => SHAPES[view] ?? SHAPES.liedjes;

// Widths vary by a fixed pattern (not random) so the page looks like content
// but renders the same every time.
const W = [78, 62, 86, 54, 70, 92, 66, 48, 82, 58];
const w = (i: number, lo = 0) => Math.max(lo, W[i % W.length]);
const bar = (cls: string, width?: number) => `<i class="sk ${cls}"${width ? ` style="width:${width}%"` : ''}></i>`;

function block(b: Block): string {
  switch (b.k) {
    case 'head': return `<div class="skhead">${bar('skt', 34)}${bar('skb')}</div>`;
    case 'rows': return `<div class="skrows">${Array.from({ length: b.n }, (_, i) => `<div class="skrow">${b.lead ? bar('skdot') : ''}<span>${bar('skl', w(i))}${bar('sks', w(i + 3) - 20)}</span></div>`).join('')}</div>`;
    case 'sheet': return `<div class="sksheet">${Array.from({ length: b.n }, (_, i) => i % 6 === 0 ? bar('skt', 22 + (i % 3) * 6) : bar(i % 2 ? 'skl' : 'skc', i % 2 ? w(i) : w(i) - 30)).join('')}</div>`;
    case 'grid': return `<div class="skgrid" style="--c:${b.cols}">${Array.from({ length: b.cols * b.rows }, () => bar('skcell')).join('')}</div>`;
    case 'wave': return `<div class="skrows">${Array.from({ length: b.n }, (_, i) => `<div class="skrow">${bar('skdot')}<span>${bar('skl', w(i, 40) - 30)}${bar('skwave')}</span></div>`).join('')}</div>`;
    case 'chat': return `<div class="skchat">${Array.from({ length: b.n }, (_, i) => `<div class="skmsg${i % 3 === 2 ? ' me' : ''}">${bar('skdot')}<span>${bar('sks', 30)}${bar('skl', w(i, 40))}</span></div>`).join('')}</div>`;
    case 'cards': return `<div class="skcards">${Array.from({ length: b.n }, (_, i) => `<div class="skcard">${bar('skt', 50)}${bar('skl', w(i))}${bar('skl', w(i + 4) - 10)}</div>`).join('')}</div>`;
  }
}

/** The skeleton markup for a view: a list column (if any) and the main blocks. */
export function skeletonHtml(view: string): string {
  const s = shapeFor(view);
  const side = s.side ? `<div class="skside">${bar('skin')}${Array.from({ length: s.side }, (_, i) => `<div class="skrow"><span>${bar('skl', w(i))}${bar('sks', w(i + 5) - 25)}</span></div>`).join('')}</div>` : '';
  return `${side}<div class="skmain">${s.main.map(block).join('')}</div>`;
}

export const SKELETON_CSS = `
#vSkel{gap:0;overflow:hidden}
#vSkel .skside{width:var(--lw,270px);flex:none;border-right:1px solid var(--line);padding:12px;display:grid;gap:12px;align-content:start;overflow:hidden}
#vSkel .skmain{flex:1;min-width:0;padding:16px;display:grid;gap:16px;align-content:start;overflow:hidden}
#vSkel .sk{display:block;height:12px;border-radius:6px;background:light-dark(var(--line),#36322e);position:relative;overflow:hidden}
#vSkel .sk::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,light-dark(#ffffff99,#ffffff14),transparent);animation:skshine 1.6s ease-in-out infinite}
@keyframes skshine{to{transform:translateX(100%)}}
@media (prefers-reduced-motion:reduce){#vSkel .sk::after{display:none}}
#vSkel .skin{height:38px;border-radius:10px}
#vSkel .skt{height:20px;border-radius:8px}
#vSkel .skb{height:32px;width:100%;border-radius:10px;opacity:.6}
#vSkel .skhead{display:grid;gap:10px}
#vSkel .skrows,#vSkel .skchat{display:grid;gap:10px}
#vSkel .skrow,#vSkel .skmsg{display:flex;gap:10px;align-items:center}
#vSkel .skrow>span,#vSkel .skmsg>span{flex:1;display:grid;gap:6px}
#vSkel .skrows .skrow{padding:10px;border:1px solid var(--line);border-radius:12px}
#vSkel .sks{height:9px;opacity:.7}
#vSkel .skdot{width:32px;height:32px;border-radius:50%;flex:none}
#vSkel .skwave{height:28px;border-radius:6px;opacity:.55}
#vSkel .skmsg.me{flex-direction:row-reverse}#vSkel .skmsg.me>span{justify-items:end}
#vSkel .sksheet{display:grid;gap:9px;max-width:720px;padding:20px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
#vSkel .skc{height:10px;opacity:.6}
#vSkel .skgrid{display:grid;grid-template-columns:repeat(var(--c),minmax(0,1fr));gap:6px}
#vSkel .skcell{height:72px;border-radius:10px;opacity:.7}
#vSkel .skcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
#vSkel .skcard{display:grid;gap:10px;padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
@media(max-width:700px){#vSkel .skside{width:100%;border:0;padding:10px}#vSkel .skside+.skmain{display:none}#vSkel .skmain{padding:10px;gap:12px}#vSkel .skcell{height:48px}}
`;
