import { t as uiText } from './i18n.ts';
import { closeInspector, esc, full, toast } from './core.ts';
import { icon } from './icons.ts';
import { embedsAllowed, openSource, playLink } from './follow.ts';
import { songSources, timingLabel, capabilities } from './sources.ts';
import { transposeKey } from '../song/chord.ts';
import type { Alignment } from '../song/performance.ts';
import type { Song } from '../song/parse.ts';
import { sectionBands } from '../song/miniwave.ts';

export interface SourceContext {
  version?: number; key?: string; semis: number; links: string[];
  song?: Song; // the sheet, for the sections over each take's mini waveform
}

export interface SourceTiming { items: Alignment[]; automatic?: boolean; reason?: string }

export function sourcePanel(el: HTMLElement, ctx: SourceContext, sources: ReturnType<typeof songSources>, timing?: SourceTiming) {
  const panel = document.createElement('section');
  panel.className = 'source-panel';
  panel.setAttribute('aria-label', uiText('uiOpnames.bronnenEnTiming'));
  const embed = embedsAllowed();
  const maps = new Map(timing?.items?.map(m => [m.source, m]));
  const status = (clock: string) => maps.has(clock) ? timingLabel(maps.get(clock)) : uiText('uiLiedjes.timingNietBeschikbaar');
  // A tuning correction does not tell us the key of a performance.
  const sheet = ctx.key ? 'Blad in ' + transposeKey(ctx.key, ctx.semis) : 'Toonsoort blad onbekend';
  const detail = (clock: string, kind: string) =>
    [sheet, 'Toonsoort bron onbekend', status(clock), capabilities(kind, embed)].map(esc).join(' · ');
  const controls = (id: string, clock: string, kind: string, label = uiText('uiOpnames.meespelen')) => {
    const align = maps.get(clock)?.writable && (embed || !['youtube','spotify'].includes(kind));
    return `<div class="source-line small">
      <button class="sm" data-along="${esc(id)}">${icon('metro')} ${esc(label)}</button>
      ${align ? `<button class="sm" data-align="${esc(id)}">${uiText('uiOpnames.timing')}</button>` : ''}
      <span>${detail(clock, kind)}</span></div>`;
  };
  const key = ctx.key ? `${uiText('uiLiedjes.liedjeIn')} ` + esc(ctx.key) : uiText('uiLiedjes.toonsoortLiedjeOnbekend');
  const unavailable = timing?.automatic === false ? (timing.reason === 'plan' ? uiText('uiLiedjes.automatischeTimingValtBuitenHet') : uiText('uiLiedjes.automatischeTimingStaatUitOp')) : '';
  panel.innerHTML = `<p class="small">${key}${uiText('uiLiedjes.controleerDeToonsoortVanDe')}</p>
    ${unavailable ? `<p class="small">${unavailable} ${uiText('uiLiedjes.jeKuntDeTimingZelf')}</p>` : ''}
    ${ctx.links.map((url,i) => {
      const l = sources.links.find(l => l.m.url === url);
      const a = `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(l?.label || url.split('/')[2] || uiText('talk.fmtLink'))} ↗</a>`;
      return `<div class="source-link">${a}${l && full() ? controls('link:' + i, l.clock, l.m.kind) : ''}</div>`;
    }).join('')}`;
  el.prepend(panel);
  const takes = new Set(sources.takes.map(t => t.clock));
  el.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-along],[data-align]');
    if (!b) return;
    const id = b.dataset.along || b.dataset.align!;
    const link = id.startsWith('link:') ? sources.links.find(l => l.m.url === ctx.links[+id.slice(5)]) : null;
    closeInspector();
    if (link && !b.dataset.align) {
      void playLink(link.m.url).then(ok => { if (!ok) toast(uiText('uiLiedjes.openHetLiedjeOpnieuwOm')) });
    } else openSource(link?.clock || id, !!b.dataset.align);
  });
  return {
    along(id: string) {
      if (!takes.has(id)) return '';
      const label = uiText('uiShell.meespelen2') + ' ' + esc(status(id));
      return `<button class="sm source-take" data-along="${esc(id)}" aria-label="${label}" data-tip="${label}">${icon('metro')}</button>`;
    },
    /** The song's sections over a take of `length` seconds (U56 mini waveform). */
    bands(id: string, length: number) {
      return ctx.song ? sectionBands(ctx.song, length, maps.get(id)) : [];
    },
    takeInfo(id: string) {
      return takes.has(id) ? `<small class="source-facts">${detail(id, 'take')}</small>` : '';
    },
    track(id: number) {
      return sources.tracks.filter(t => t.tracks[0].id === id)
        .map(t => controls(t.id, t.clock, t.kind, t.kind === 'parts' || t.kind === 'no-vocals' || t.kind === 'stems' ? t.label : uiText('uiOpnames.meespelen'))).join('');
    },
    summary: takes.size ? `<p class="small">${uiText('uiLiedjes.meespelen')} ${takes.size} speelbare ${takes.size === 1 ? 'take' : 'takes'} inclusief losse hoofdstukken</p>` : '',
  };
}
