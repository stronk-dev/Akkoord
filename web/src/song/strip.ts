// Grip strip: chord diagrams for a song, for the sheet head (print/stage) and the app.
import { dia } from '../music/diagram.ts';
import type { StripItem } from './resolve.ts';

export interface DiaLook { lefty: boolean; lab: string }

const RATIO = 182 / 148; // dia() viewBox with title

/** Strip HTML sized for a sheet: diagrams `w` wide (frame units) in rows within `width`. */
export function sheetStrip(items: StripItem[], look: DiaLook, width: number, w: number, unit: string): { html: string; height: number; width: number } {
  const shown = items.filter(i => i.grip);
  if (!shown.length) return { html: '', height: 0, width: 0 };
  const gap = w * 0.12, cap = w * 0.22;
  const per = Math.max(1, Math.floor((width + gap) / (w + gap)));
  const hasCap = shown.some(i => i.section);
  const cellH = w * RATIO + (hasCap ? cap : 0);
  const rows = Math.ceil(shown.length / per);
  const html = shown.map(i => {
    const svg = dia({ ...i.grip!, n: i.sym }, { lefty: look.lefty, lab: look.lab, ink: '#141210', bg: '#ffffff', acc: '#e2462c' })
      .replace('<svg ', `<svg width="${w}${unit === 'pt' ? 'pt' : ''}" style="width:${w}${unit}" `);
    const attr = (x: string) => x.replace(/[&<>"]/g, '');
    return `<div class="ak-dg" data-sym="${attr(i.sym)}" data-sec="${attr(i.section ?? '')}" style="width:${w}${unit};margin-right:${gap}${unit};text-align:center;font:${cap * 0.75}${unit}/1 Inter,system-ui,sans-serif;color:#6b645c">${svg}${i.section ? `<div>${i.section.replace(/[&<>"]/g, '')}</div>` : ''}</div>`;
  }).join('');
  return { html, width: Math.ceil(shown.length * (w + gap)) + 1, height: rows * cellH + (rows - 1) * gap + gap };
}
