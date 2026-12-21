import { t as uiText } from './i18n.ts';
// Measure after the page turn has landed. A late phone may scroll within
// its chunk and a large tablet may show several chunks at once.
import { ranges, together, outline } from '../song/sight.ts';

type Row = { rect: DOMRect; unit: number };
function measure(stage: HTMLElement): Row[] {
  const box = stage.getBoundingClientRect(), rows: Row[] = [];
  const selector = stage.id === 'pages' ? '.pw:not([hidden])' : '.ak-screen:not([hidden]) .ak-cb';
  for (const body of stage.querySelectorAll<HTMLElement>(selector)) {
    const clip = body.getBoundingClientRect();
    const top = Math.max(box.top,clip.top), bottom = Math.min(box.bottom,clip.bottom);
    if (bottom <= top) continue;
    const visible: Row[] = [], partial = new Set<number>();
    for (const el of body.querySelectorAll<HTMLElement>('[data-unit]')) {
      const rect = el.getBoundingClientRect(), unit = Number(el.dataset.unit);
      if (rect.height && rect.top >= top-0.5 && rect.bottom <= bottom+0.5 && rect.left >= box.left-0.5 && rect.right <= box.right+0.5) {
        visible.push({rect,unit});
      } else partial.add(unit);
    }
    // A clipped chord row excludes the lyric as well. An overlap line
    // may still have a second, complete occurrence on the next page.
    for (const row of visible) if (!partial.has(row.unit)) rows.push(row);
  }
  return rows;
}
export function readSight(stage: HTMLElement): string {
  return ranges(measure(stage).map(r=>r.unit));
}

let layer: HTMLElement | null = null;
export function clearSight() {
  layer?.remove();
  layer = null;
}
export function showSight(stage: HTMLElement, views: string[] | null | undefined) {
  if (views === undefined) { clearSight(); return }
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'stageSight';
    layer.setAttribute('role','status');
  }
  if (stage.nextElementSibling !== layer) stage.after(layer);
  const visible = measure(stage);
  const common = views && together(visible.map(r=>r.unit),views);
  const shared = visible.filter(r=>common?.has(r.unit));
  const path = outline(shared.map(r=>r.rect));
  const outside = common ? visible.filter(r=>!common.has(r.unit)) : [];
  const ticks = outside.map(({rect:r})=>`M${Math.round(r.left)-5},${Math.round(r.top)+1} V${Math.round(r.bottom)-1}`).join(' ');
  // A single outline belongs to the whole group. Unshared lines get a
  // quiet mark in the margin without dimming the leader's own music.
  layer.dataset.common = common ? ranges(common) : '';
  layer.dataset.state = !views ? 'waiting' : path ? 'shared' : 'apart';
  layer.dataset.outside = ranges(outside.map(r=>r.unit));
  const label = !views ? uiText('uiLiedjes.wachtOpVolgscherm') : path ? uiText('uiLiedjes.samenInBeeld') : uiText('uiLiedjes.geenOverlap');
  const area = stage.getBoundingClientRect();
  const margin = Math.min(...visible.map(r=>r.rect.left-area.left));
  layer.setAttribute('aria-label', label);
  layer.innerHTML = `<svg aria-hidden="true" width="100%" height="100%" fill="none">
    ${path ? `<path class="ak-shared" d="${path}" stroke="#087666" stroke-width="2" stroke-linejoin="round"/>` : ''}
    ${ticks ? `<path class="ak-outside" d="${ticks}" stroke="#ac6b16" stroke-width="3" stroke-dasharray="3 2"/>` : ''}
    </svg><span style="left:${area.left+1}px;top:${area.top+6}px"${margin < 17 ? ' hidden' : ''}>${label}</span>`;
}
