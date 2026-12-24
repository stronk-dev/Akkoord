// Derive the organiser schedule from the agreement only. An overnight
// evening continues beyond midnight. No private band planner data here.
import type { EveningCard } from './afspraken.ts';
import { t } from './i18n.ts';

export function schedule(c: EveningCard) {
  function order(time: string) {
    if (!time) return Infinity;
    const [h,m] = time.split(':').map(Number);
    return h*60+m+(c.end < c.start && time <= c.end ? 1440 : 0);
  }
  return c.lines.filter(l => !l.cancelled_at && (l.party === 'band' || l.party === 'productie'))
    .map(l => ({ label:l.label, time:[l.set_start,l.set_end].filter(Boolean).join('–') || t('avond.timeFollows'), start:l.set_start, included:l.included, confirmed:!!l.confirmed_at }))
    .sort((a,b) => order(a.start)-order(b.start));
}

export function bandWish(search: string) {
  return (new URLSearchParams(search).get('band') ?? '').replace(/\s+/g,' ').trim().slice(0,90);
}
