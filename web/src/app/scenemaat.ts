import { t, locale } from './i18n.ts';
import { accent, esc, head, INK, restQ, ring, STATUS_COLOUR, stem } from './staff.ts';

export interface Evening {
  title: string; path: string; hint: string; day?: string;
  kind?: 'jam' | 'optreden' | 'podium'; spot?: boolean; going?: boolean; host?: boolean; place?: string;
}

/** Two Monday-to-Sunday measures on the server's date, even across a
 * daylight saving change. Calls in the same response are not events. */
export function sceneBars(rows: Evening[], today: string) {
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay()+6)%7);
  const priority = (e: Evening) => e.host ? 0 : e.going ? 1 : e.spot ? 2 : 3;
  return Array.from({ length: 14 }, (_, i) => {
    const date = new Date(start.getTime() + i * 86400000);
    const day = date.toISOString().slice(0, 10);
    const items = rows.filter(r => r.day === day && r.kind)
      .map(e => e.host ? {...e,spot:false,going:false} : e).sort((a,b) => priority(a) - priority(b));
    return { day, date, events: items.slice(0, 3), more: Math.max(0, items.length - 3) };
  });
}

function eventLink(e: Evening) {
  const ink = e.host ? INK : STATUS_COLOUR.oefenen;
  const note = head(20, 29, { open: e.kind === 'podium', fill: ink }) + stem(26, 29, 17, ink);
  const mark = e.going ? ring(22, 23, 18, 'var(--accent-text)') : e.spot ? ring(22, 23, 18, 'var(--ok)') : '';
  const label = [e.title, e.hint, e.going ? t('firstscene.going') : e.spot ? t('firstscene.spot') : ''].filter(Boolean).join(' · ');
  return `<a href="${esc(e.path)}" aria-label="${esc(label)}" data-tip="${esc(label)}"${e.spot ? ' data-spot' : ''}${e.going ? ' data-going' : ''}>
    <small>${esc(e.place || '')}</small><svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">${note}${mark}${e.kind === 'optreden' ? accent(19, 12, ink) : ''}</svg></a>`;
}

export function sceneMusic(rows: Evening[], today: string) {
  const bars = sceneBars(rows, today);
  const measure = (from: number, name: string) => `<div class="scene-measure"><b>${name}</b>
    <div>${bars.slice(from, from+7).map(d => `<div>
      <time datetime="${d.day}"${d.day===today?' aria-current="date"':''}>${d.date.toLocaleDateString(locale(), {weekday:'short', timeZone:'UTC'})} ${d.date.getUTCDate()}</time>
      ${d.events.map(eventLink).join('') || `<svg width="44" height="44" viewBox="0 0 44 44" aria-label="${t('firstscene.empty')}" role="img">${restQ(22,22)}</svg>`}
      ${d.more ? `<a href="/scene/spelen" aria-label="${t('firstscene.more',{n:d.more})}">+${d.more}</a>` : ''}</div>`).join('')}</div></div>`;
  return `<div class="scene-score"><div>${measure(0,t('agenda.weekThis'))}${measure(7,t('agenda.nextWeek'))}</div>
    <p class="small">${rows.some(r=>!r.host&&r.spot) ? `<b class="spot">○ ${t('firstscene.spot')}</b> · ` : ''}${rows.some(r=>!r.host&&r.going) ? `<b class="going">○ ${t('firstscene.going')}</b> · ` : ''}${t('firstscene.legend')}</p></div>`;
}
