// Music signs as SVG strings (pure, no DOM): the shared renderer for the
// small musical visuals that carry band state (J53; De maat on the Agenda).
// Note heads tilted −20° with stems on the right, rests, the multi-bar rest
// with its count, rehearsal marks, sharps and flats, a key signature from
// music/keysig.ts, the final barline, a playhead for "now" and a caesura for
// a break. Signs are paths, never a music font.
//
// Colours come from root tokens (--st-*, set in STAFF_CSS from the app's own
// light-dark tokens), so every visual reads the same in light and dark.
// Motion is decoration: a visual sets data-motion="on" only when the page
// allows it (motion()), and reduced motion switches it off in CSS as well.
// Every visual is wrapped by staffSvg(), which gives it a name in words.

import { keySignature } from '../music/keysig.ts';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** One decimal: stable strings for the golden tests, small markup. */
const n = (v: number) => String(Math.round(v * 10) / 10);

export const INK = 'var(--st-ink)', MUT = 'var(--st-mut)', LINE = 'var(--st-line)';
/** Song status → its colour token (the Spoor's: suggestie yellow, oefenen blue, klaar green). */
export const STATUS_COLOUR: Record<string, string> = {
  suggestie: 'var(--st-sug)', uitzoeken: 'var(--st-uit)', oefenen: 'var(--st-oef)', klaar: 'var(--st-kl)', nietmeer: 'var(--st-mut)', take: 'var(--st-take)',
};
export const statusColour = (s?: string) => STATUS_COLOUR[s ?? ''] ?? MUT;

export interface HeadOpts { rx?: number; ry?: number; fill?: string; open?: boolean; dash?: string; w?: number }
/** A note head: filled, or open (half note, "maybe"), or dashed ("no answer yet"). */
export function head(x: number, y: number, o: HeadOpts = {}): string {
  const rx = o.rx ?? 6, ry = o.ry ?? 4.6, col = o.fill ?? INK;
  return `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" transform="rotate(-20 ${n(x)} ${n(y)})" fill="${o.open || o.dash ? 'none' : col}" stroke="${col}" stroke-width="${n(o.w ?? 1.8)}"${o.dash ? ` stroke-dasharray="${esc(o.dash)}"` : ''}/>`;
}
/** A stem up from (x, y). */
export const stem = (x: number, y: number, len: number, col = INK) =>
  `<line x1="${n(x)}" y1="${n(y)}" x2="${n(x)}" y2="${n(y - len)}" stroke="${col}" stroke-width="1.6"/>`;
/** A quarter rest centred on x, its foot at y; k scales it. */
export const restQ = (x: number, y: number, col = MUT, k = 1) =>
  `<path d="M${n(x - 3 * k)} ${n(y - 14 * k)} l${n(6 * k)} ${n(7 * k)} l${n(-5 * k)} ${n(5 * k)} l${n(6 * k)} ${n(7 * k)} c${n(-5 * k)} ${n(-2 * k)} ${n(-8 * k)} ${n(k)} ${n(-4 * k)} ${n(5 * k)}" fill="none" stroke="${col}" stroke-width="${n(2.1 * k)}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** A whole-bar rest: the block hanging from a line at y. */
export const restWhole = (x: number, y: number, col = MUT, w = 12) =>
  `<rect x="${n(x - w / 2)}" y="${n(y)}" width="${n(w)}" height="${n(w * 0.45)}" fill="${col}"/>`;
/** A multi-bar rest from x1 to x2 with its count above ("5" bars, days, evenings). */
export const multiRest = (x1: number, x2: number, y: number, count: number | string, col = MUT, fs = 11) =>
  `<g><line x1="${n(x1)}" y1="${n(y - 5)}" x2="${n(x1)}" y2="${n(y + 5)}" stroke="${col}" stroke-width="1.4"/><line x1="${n(x2)}" y1="${n(y - 5)}" x2="${n(x2)}" y2="${n(y + 5)}" stroke="${col}" stroke-width="1.4"/><rect x="${n(x1)}" y="${n(y - 2.6)}" width="${n(x2 - x1)}" height="5.2" fill="${col}"/><text x="${n((x1 + x2) / 2)}" y="${n(y - 8)}" text-anchor="middle" font-size="${n(fs)}" font-weight="800" fill="${col}">${esc(count)}</text></g>`;
/** A rehearsal mark: a boxed letter; `on` fills it (the next one, or where we are). */
export const rehearsalMark = (x: number, y: number, letter: string, col = INK, on = false) =>
  `<rect x="${n(x - 9)}" y="${n(y - 11)}" width="18" height="18" rx="2" fill="${on ? col : 'var(--bg)'}" stroke="${col}" stroke-width="1.6"/><text x="${n(x)}" y="${n(y + 3)}" text-anchor="middle" font-size="12" font-weight="800" fill="${on ? 'var(--bg)' : col}">${esc(letter)}</text>`;
/** A sharp centred on (x, y); s is about half a staff space. */
export function sharp(x: number, y: number, s: number, col = INK): string {
  const h = s * 1.5;
  return `<g stroke="${col}" stroke-linecap="square"><line x1="${n(x - s * .22)}" y1="${n(y - h)}" x2="${n(x - s * .22)}" y2="${n(y + h)}" stroke-width="1.1"/><line x1="${n(x + s * .22)}" y1="${n(y - h - s * .15)}" x2="${n(x + s * .22)}" y2="${n(y + h - s * .15)}" stroke-width="1.1"/><line x1="${n(x - s * .48)}" y1="${n(y - s * .28)}" x2="${n(x + s * .48)}" y2="${n(y - s * .52)}" stroke-width="${n(s * .28)}"/><line x1="${n(x - s * .48)}" y1="${n(y + s * .52)}" x2="${n(x + s * .48)}" y2="${n(y + s * .28)}" stroke-width="${n(s * .28)}"/></g>`;
}
/** A flat with its bowl on (x, y). */
export const flat = (x: number, y: number, s: number, col = INK) =>
  `<g fill="none" stroke="${col}"><line x1="${n(x - s * .32)}" y1="${n(y - s * 2)}" x2="${n(x - s * .32)}" y2="${n(y + s * .5)}" stroke-width="1.2"/><path d="M${n(x - s * .32)} ${n(y + s * .5)} C ${n(x + s * .9)} ${n(y - s * .1)}, ${n(x + s * .6)} ${n(y - s * .95)}, ${n(x - s * .32)} ${n(y - s * .25)}" stroke-width="${n(s * .24)}"/></g>`;
/**
 * A key signature on a treble staff whose top line is at y with `space`
 * between lines; null key or no accidentals gives an empty string and w 0.
 */
export function keySig(x: number, y: number, space: number, key: string, col = INK): { svg: string; w: number } {
  const k = keySignature(key);
  if (!k || !k.count) return { svg: '', w: 0 };
  const half = space / 2, g = space * .72, dx = space * 1.25;
  const svg = k.steps.map((st, i) => k.count > 0 ? sharp(x + i * dx, y + st * half, g, col) : flat(x + i * dx, y + st * half, g * 1.15, col)).join('');
  return { svg, w: k.steps.length * dx };
}
/** n staff lines from y down, `space` apart. */
export const lines = (x1: number, x2: number, y: number, space: number, count = 5, col = INK, opacity = .45) =>
  Array.from({ length: count }, (_, i) => `<line x1="${n(x1)}" y1="${n(y + i * space)}" x2="${n(x2)}" y2="${n(y + i * space)}" stroke="${col}" stroke-opacity="${n(opacity)}" stroke-width="1"/>`).join('');
/** The final barline: thin, then thick, ending at x. */
export const finalBar = (x: number, y1: number, y2: number, col = INK) =>
  `<line x1="${n(x - 5)}" y1="${n(y1)}" x2="${n(x - 5)}" y2="${n(y2)}" stroke="${col}" stroke-width="1.2"/><line x1="${n(x)}" y1="${n(y1)}" x2="${n(x)}" y2="${n(y2)}" stroke="${col}" stroke-width="3.4"/>`;
/** "Now": a vertical line with a small triangle on top. */
export const playhead = (x: number, y1: number, y2: number, col = 'var(--st-now)') =>
  `<g class="st-now"><line x1="${n(x)}" y1="${n(y1)}" x2="${n(x)}" y2="${n(y2)}" stroke="${col}" stroke-width="2"/><path d="M${n(x - 5)} ${n(y1 - 6)} h10 l-5 6 z" fill="${col}"/></g>`;
/** A fermata, with the arc ending at y. */
export const fermata = (x: number, y: number, col = INK) =>
  `<path d="M${n(x-7)} ${n(y)} a7 7 0 0 1 14 0" fill="none" stroke="${col}" stroke-width="1.6"/><circle cx="${n(x)}" cy="${n(y-1.6)}" r="1.6" fill="${col}"/>`;
/** A hollow marker around a beat. */
export const ring = (x: number, y: number, r: number, col = 'var(--st-jump)') =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="none" stroke="${col}" stroke-width="1.8"/>`;

/** A caesura (//): a break in the music, centred on x, its foot at y. */
export const caesura = (x: number, y: number, h = 12, col = INK) =>
  `<path d="M${n(x - 5)} ${n(y)} l5 ${n(-h)} M${n(x + 1)} ${n(y)} l5 ${n(-h)}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round"/>`;
/** An accent (>) centred on x. */
export const accent = (x: number, y: number, col = 'var(--st-jump)') =>
  `<path d="M${n(x - 5)} ${n(y - 3)} l10 3 l-10 3" fill="none" stroke="${col}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;

/**
 * The SVG around a visual: a viewBox, role img and its name in words (also
 * as <title>, for a tooltip). The words must say everything the drawing says
 * that the rows underneath do not.
 */
export function staffSvg(w: number, h: number, words: string, body: string, cls = ''): string {
  return `<svg${cls ? ` class="${esc(cls)}"` : ''} viewBox="0 0 ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}" role="img" aria-label="${esc(words)}" font-family="Archivo,Inter,sans-serif"><title>${esc(words)}</title>${body}</svg>`;
}

/** The page allows motion: never with prefers-reduced-motion. "on" or "off", for data-motion. */
export function motion(allowed = true): 'on' | 'off' {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return allowed && !reduced ? 'on' : 'off';
}

/**
 * Root tokens and the one motion rule. A line drawn with class st-draw and
 * pathLength="1" draws itself once, only under [data-motion=on].
 */
export const STAFF_CSS = `
:root{--st-ink:var(--ink);--st-mut:var(--mut);--st-line:var(--line);--st-sug:#d9a400;--st-uit:var(--mut);--st-oef:var(--sup);--st-kl:light-dark(#2f9e44,#4cbf63);--st-take:light-dark(#7b4bb5,#b893e6);--st-jump:var(--acc);--st-shift:var(--accent-text);--st-missing:var(--warn);--st-now:var(--acc)}
[data-motion=on] .st-draw{stroke-dasharray:1;stroke-dashoffset:1;animation:stdraw .9s ease-out .1s forwards}
@keyframes stdraw{to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){[data-motion] .st-draw{animation:none;stroke-dasharray:none;stroke-dashoffset:0}}
`;
let installed = false;
/** Add STAFF_CSS to the page once. */
export function installStaffCss(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.head.append(Object.assign(document.createElement('style'), { id: 'staffCss', textContent: STAFF_CSS }));
}
