import { t as tx, locale } from './i18n.ts';
// Both sides of the Gids work on the same visible results as their map.
// Only an explicit label on a musician's card counts, never private matching.
import { storedInstrument } from './instpick.ts';
import { esc, settings, setSetting } from './core.ts';
import { viewSwitch, type Located } from './regionmap.ts';

const today = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}` };

export const subLabel = /(?:^|\s)#invaller(?=\s|$)/i;

type Entry = Located & { instruments?: string[]; availability?: string; free?: string[] };

export function guide<T extends Entry>(box: HTMLElement, list: HTMLElement, entries: T[], musicians: boolean, draw: (results: T[]) => void) {
  const regions = new Map<string, string>(), instruments = new Map<string, string>();
  for (const e of entries) {
    if (e.region) regions.set(e.region, e.region_name || e.region);
    for (const i of e.instruments ?? []) instruments.set(i.toLowerCase(), storedInstrument(i));
  }
  const options = (values: Map<string, string>) => [...values].sort((a,b) => a[1].localeCompare(b[1], locale()))
    .map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`).join('');
  box.innerHTML = `<div class="guidefilters" role="group" aria-label="${esc(tx('firstguide.filter'))}">
    ${musicians ? `<select aria-label="${esc(tx('firstguide.instrument'))}" name="instrument"><option value="">${tx('firstguide.instAll')}</option>${options(instruments)}</select>` : ''}
    <select aria-label="${esc(tx('firstsub.region'))}" name="region"><option value="">${tx('firstguide.regAll')}</option>${options(regions)}</select>
    ${musicians ? `<label class="check"><input type="checkbox" name="sub"> ${tx('firstguide.sub')}</label>` : ''}
    ${musicians && entries.some(e => e.free?.length) ? `<label class="guidefree">${tx('firstguide.freeOn')} <input type="date" name="free" min="${esc(today())}"></label>` : ''}
    <button class="sm" type="button" hidden>${tx('firstguide.reset')}</button>
  </div><div class="guideviews"></div>`;
  const filters = box.querySelector<HTMLElement>('.guidefilters')!;
  const region = filters.querySelector<HTMLSelectElement>('[name=region]')!;
  const instrument = filters.querySelector<HTMLSelectElement>('[name=instrument]');
  const sub = filters.querySelector<HTMLInputElement>('[name=sub]');
  // Vrij voor invalwerk (E94): a day, never remembered (a stale date is no saved filter).
  const free = filters.querySelector<HTMLInputElement>('[name=free]');
  const reset = filters.querySelector('button')!;
  const saved = settings.musiciansFilter;
  const area = (musicians ? saved : settings.bandsFilter)?.region;
  if (area && regions.has(area)) region.value = area;
  if (instrument && saved?.instrument && instruments.has(saved.instrument)) instrument.value = saved.instrument;
  if (sub) sub.checked = saved?.sub === true;

  function update(save: boolean) {
    const place = region.value, inst = instrument?.value || '', standIn = !!sub?.checked, day = free?.value || '';
    reset.hidden = !place && !inst && !standIn && !day;
    if (save) {
      if (musicians) setSetting('musiciansFilter', { region: place, instrument: inst, sub: standIn });
      else setSetting('bandsFilter', { ...settings.bandsFilter, region: place });
    }
    const matches = entries.filter(e => (!place || e.region === place)
      && (!inst || e.instruments?.some(i => i.toLowerCase() === inst))
      && (!standIn || subLabel.test(e.availability || ''))
      && (!day || !!e.free?.includes(day)));
    viewSwitch(box.querySelector<HTMLElement>('.guideviews')!, matches, (mode, area) => {
      list.classList.toggle('guideboard', mode === 'bord');
      draw(area ? matches.filter(e => e.region === area) : matches);
    }, { board: true, memo: musicians ? 'musiciansView' : 'bandsView' });
  }
  filters.onchange = () => update(true);
  reset.onclick = () => {
    region.value = '';
    if (instrument) instrument.value = '';
    if (sub) sub.checked = false;
    if (free) free.value = '';
    update(true);
    (instrument ?? region).focus();
  };
  update(false);
}
