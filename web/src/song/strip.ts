// Grip strip: chord diagrams for a song, for the sheet head (print/stage) and the app.
import { dia } from '../music/diagram.ts';
import type { StripItem } from './resolve.ts';
import { ornHow } from './versiering.ts';
import { ORN_STRINGS } from './parse.ts';

export interface DiaLook { lefty: boolean; lab: string }

const RATIO = 182 / 148; // dia() viewBox with title
/** The legend under a strip whose diagrams carry a suggested versiering. */
export const ORN_LEGEND = 'Blauw = versiering, het akkoord blijft: h hammer-on, p pull-off';

/**
 * Strip HTML sized for a sheet: diagrams `w` wide (frame units) in rows within `width`.
 * A chord without a grip is never left out: it gets a placeholder of the same
 * size with its name and "Geen greep gevonden"; with `make` (the app, not paper
 * or a public page) also "Zelf een greep maken", which opens the chord panel.
 */
export function sheetStrip(items: StripItem[], look: DiaLook, width: number, w: number, unit: string, o: { make?: boolean } = {}): { html: string; height: number; width: number } {
  const colour = (name: string, value: string) => unit === 'px' ? `var(--st-${name},${value})` : value;
  const ink = colour('fret','#141210'), bg = colour('paper','#ffffff'), acc = colour('root','#e2462c');
  const sup = colour('note','#1f45c7'), label = colour('label','#6b645c');
  const shown = items;
  if (!shown.length) return { html: '', height: 0, width: 0 };
  const gap = w * 0.12, cap = w * 0.22;
  const per = Math.max(1, Math.floor((width + gap) / (w + gap)));
  const hasCap = shown.some(i => i.section);
  // Under a diagram with versieringen, one line each ("h B2"): the mark inside a small
  // diagram (Podium, paper) is too small to read at a glance, so the letter is repeated at
  // a readable size, never below 12 CSS px (9 pt on paper).
  const hpLines = Math.max(0, ...shown.map(i => i.ghost?.length ?? 0));
  const hpMin = unit === 'px' ? 12 : unit === 'pt' ? 9 : 0, hpFont = Math.max(w * 0.2, hpMin), hpH = hpFont * 1.15;
  const cellH = w * RATIO + (hasCap ? cap : 0) + hpLines * hpH;
  const rows = Math.ceil(shown.length / per);
  const attr = (x: string) => x.replace(/[&<>"]/g, '');
  const html = shown.map(i => {
    const svg = i.grip ? dia({ ...i.grip, n: i.sym }, { lefty: look.lefty, lab: look.lab, ink, bg, acc, sup, ghost: i.ghost })
      .replace('<svg ', `<svg width="${w}${unit === 'pt' ? 'pt' : ''}" style="width:${w}${unit}" `)
      : `<div class="ak-nog" style="height:${w * RATIO}${unit};border:${w * 0.012}${unit} dashed #b9b2a8;border-radius:${w * 0.06}${unit};display:flex;flex-direction:column;justify-content:center;gap:${w * 0.04}${unit};padding:${w * 0.05}${unit}">` +
        `<b style="font:700 ${w * 0.115}${unit}/1.1 Inter,system-ui,sans-serif;color:${ink};overflow-wrap:anywhere">${attr(i.sym)}</b><span>Geen greep gevonden</span>` +
        (o.make ? `<span data-make="1" style="color:${acc};font-weight:600">Zelf een greep maken</span>` : '') + `</div>`;
    const notes = [i.grip?.dropped?.length ? `vereenvoudigd, zonder ${i.grip.dropped.join(' en ')}` : '', i.grip?.nobass ? `zonder basnoot ${i.grip.nobass}` : ''].filter(Boolean);
    const tip = notes.length ? ` title="${attr(i.sym)}: ${attr(notes.join(' · '))}"` : '';
    const orn = i.ghost?.length ? ` data-orn="${i.ghost.length}"` : '';
    const hp = i.ghost?.length ? `<div class="ak-hpc" style="font:700 max(${w * 0.2}${unit},${hpMin}${unit === 'pt' ? 'pt' : 'px'})/1.15 Inter,system-ui,sans-serif;color:${sup};white-space:nowrap">${i.ghost.map(e => `<div>${ornHow(e)} ${ORN_STRINGS[e.s]}${e.f}</div>`).join('')}</div>` : '';
    return `<div class="ak-dg" data-sym="${attr(i.sym)}" data-sec="${attr(i.section ?? '')}"${orn}${tip} style="width:${w}${unit};text-align:center;font:${cap * 0.75}${unit}/1 Inter,system-ui,sans-serif;color:${label}">${svg}${hp}${i.section ? `<div>${i.section.replace(/[&<>"]/g, '')}</div>` : ''}</div>`;
  }).join('');
  // The gap sits only between diagrams (not after the last of a row), so the
  // browser wraps them exactly at `per` a row and draws the height counted here.
  const orn = shown.some(i => i.ghost?.length);
  const legend = orn ? `<div class="ak-orn" style="flex-basis:100%;font:${cap * 0.75}${unit}/1.2 Inter,system-ui,sans-serif;color:${sup}">${ORN_LEGEND}</div>` : '';
  const wrapped = `<div class="ak-gw" style="display:flex;flex-wrap:wrap;align-content:flex-start;gap:${gap}${unit};width:100%">${html}${legend}</div>`;
  return { html: wrapped, width: Math.ceil(shown.length * (w + gap)) + 1, height: rows * cellH + (rows - 1) * gap + gap + (orn ? cap * 0.9 + gap : 0) };
}

/** Rows, height and width (frame units) of a strip of `n` diagrams `w` wide within `width`, as sheetStrip draws it. */
export function stripSize(n: number, w: number, width: number, caps = false) {
  if (!n) return { rows: 0, height: 0, width: 0 };
  const gap = w * 0.12, per = Math.max(1, Math.floor((width + gap) / (w + gap))), rows = Math.ceil(n / per);
  const cellH = w * RATIO + (caps ? w * 0.22 : 0);
  return { rows, height: rows * cellH + (rows - 1) * gap + gap, width: Math.min(width, Math.ceil(Math.min(n, per) * (w + gap)) + 1) };
}
/**
 * The smallest grip diagram a screen draws, in CSS px at the default diagram size (M59).
 * About 9 mm on a common phone: the dots are a millimetre across, which reads from a music
 * stand at arm's length, and five fit a row on a 390 px phone. Scaled by the member's own
 * diagram size (Ik → Instellingen); paper keeps its own sizes.
 */
export const SCREEN_DIA_MIN = 56;
export interface HeadPlan { w: number; inline: boolean; rows: number; height: number; width: number }
/**
 * Where the grip strip goes in a screen's head, so nobody shrinks chords by hand.
 * A wide screen (content 640 or more) keeps the title and facts in the left third
 * and the strip beside it in the right two thirds: one row, smaller diagrams down
 * to 70%, then two rows. Otherwise, and on a narrow screen, the strip runs under
 * the title over the whole width, at most two rows before it shrinks.
 * Never below `min` a diagram (M59): a phone gets more rows instead.
 */
export function planHead(n: number, contentW: number, w0: number, caps = false, min = SCREEN_DIA_MIN): HeadPlan {
  if (!n) return { w: w0, inline: false, rows: 0, height: 0, width: 0 };
  const sizes = [1, 0.85, 0.7].map(s => Math.max(min, w0 * s));
  if (contentW >= 640) {
    const avail = Math.floor(contentW * 2 / 3);
    for (const rows of [1, 2]) for (const w of sizes) {
      const s = stripSize(n, w, avail, caps);
      if (s.rows <= rows) return { w, inline: true, ...s };
    }
  }
  for (const w of sizes) {
    const s = stripSize(n, w, contentW, caps);
    if (s.rows <= 2 || w === sizes[sizes.length - 1]) return { w, inline: false, ...s };
  }
  return { w: w0, inline: false, rows: 0, height: 0, width: 0 };
}
