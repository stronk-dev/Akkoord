// Appointment labels across Today, search and the planner. Keep wire values
// stable, and read the catalogue only when rendering (after language load).
import type { Todo } from './today.ts';
import { t, tn, lang, locale } from './i18n.ts';
import { ago as dutchAgo } from './quorum.ts';

export function eventName(kind: string) {
  switch (kind) {
    case 'repetitie': return t('agenda.rehearsal');
    case 'optreden': case 'gig': return t('agenda.gig');
    case 'studio': return t('agenda.studio');
    case 'jam': return t('firstday.jam');
    case 'open': return t('firstday.openRehearsal');
    default: return kind;
  }
}
export function eventState(state?: string) {
  switch (state) {
    case 'voorstel': return t('firstday.proposal');
    case 'optie': return t('firstday.option');
    case 'bevestigd': return t('firstday.firm');
    case 'geschrapt': return t('firstday.cancelled');
    default: return state || '';
  }
}
export const partName = (part: string) => part === 'middag' ? t('agenda.afternoon') : part === 'avond' ? t('agenda.evening') : part;

export function elapsed(ms: number) {
  if (lang() === 'nl') return dutchAgo(ms);
  if (ms < 60000) return t('firstday.nowTime');
  const unit = ms < 3600000 ? 'minute' : ms < 86400000 ? 'hour' : 'day';
  return new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(-Math.floor(ms / { minute:60000, hour:3600000, day:86400000 }[unit]), unit);
}

export const shortDate = () => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
export const dayText = (day: string) => {
  const d = new Date(day + 'T12:00'), now = new Date(); now.setHours(12, 0, 0, 0);
  const n = Math.round((+d - +now) / 864e5);
  return n === 0 ? t('firstday.today') : n === 1 ? t('firstday.tomorrow') : shortDate().format(d);
};

const crewKeys: Record<string,string> = {
  welcome:'myCrew.welcome', door:'myCrew.door', merch:'myCrew.merch', photo:'myCrew.photo',
  sound:'myCrew.sound', house:'myCrew.house', close:'myCrew.close',
};
export function crewRole(role: string) { return t(crewKeys[role] ?? 'myCrew.task') }

// The response keeps its original Dutch fallback for cached clients. Use
// structured facts only, never pattern-match a name, title or message.
export function todoText(row: Todo): { title:string; hint?:string } {
  if (row.details?.n && (row.kind === 'gesprek' || row.kind === 'chat')) {
    const { name, n } = row.details;
    if (!name) return {title:t('firstday.otherChannels',{n}),hint:t('rail.overleg')};
    const count = tn('firstday.news',n);
    return row.kind === 'gesprek' ? {title:t('firstday.direct',{name}) + ' · ' + count} :
      {title:t('firstday.inChannel',{count,name}),hint:t('rail.overleg')};
  }
  if (row.kind === 'crew' && row.details?.kind && row.details.day)
    return { title: crewRole(row.details.kind) + ' · ' + dayText(row.details.day), hint: t('myCrew.path') };
  if (lang() === 'nl') return row;
  const d = row.details, day = d?.day ? dayText(d.day) : '';
  switch (row.kind) {
    case 'begin_invite': return { title:t('firstday.inviteTitle'), hint:t('firstday.inviteHint') };
    case 'departure': return { title:row.title, hint:t('terms.departure') };
    case 'begin_songs': return { title:t('firstday.songsTitle'), hint:t('firstday.songsHint') };
    case 'begin_add': return { title:t('firstday.addTitle'), hint:row.details?.n ? tn('firstday.addHintN', row.details.n) : t('firstday.addHint') };
    case 'begin_propose': return { title:t('firstday.proposeTitle'), hint:t('firstday.proposeHint') };
    case 'begin_plan': return { title:t('firstday.planTitle'), hint:t('firstday.planHint') };
    case 'roles': return { title:t('firstday.roles', { name:row.band ?? '' }), hint:t('firstday.rolesHint') };
    case 'recovery': return { title:t('firstday.recover'), hint:t('firstday.restoreWarn') };
    case 'signin': return { title:t('firstday.signinTitle'), hint:t('firstday.signinHint') };
  }
  if (!d) return row;
  switch (row.kind) {
    case 'begin_planner': return { title:eventName(d.kind ?? '') + ' ' + day,
      hint:[t('agenda.answerLink'), d.state !== 'bevestigd' ? eventState(d.state) : '', d.start].filter(Boolean).join(' · ') };
    case 'begin_set': return { title:t('firstday.setFor', { day }), hint:[d.name, d.n ? tn('firstday.song', d.n) : ''].filter(Boolean).join(' · ') };
    case 'begin_take': return { title:t('firstday.listenTo', { what:eventName(d.kind ?? '') || t('firstday.take'), day }), hint:t('rail.opnames') };
    case 'mededeling': return { title:t('firstday.announcement', { name:d.name ?? '', title:d.title ?? '' }), hint:row.hint };
    case 'mail': return { title:t('firstday.mail'), hint:t('firstday.mailHint', { address:d.name ?? '' }) };
    case 'needs': return { title:t('firstday.equipment', { day }), hint:t('firstday.equipmentHint', { n:d.n ?? 0 }) };
    case 'samen': return { title:t('bill.todoTitle', { day }), hint:t(d.state === 'moved' ? 'bill.todoMoved' : 'bill.todoHint', { band:d.name ?? '' }) };
    case 'invaller': return { title:t('firstday.subAsk', { band:d.name ?? '', day, part:d.part ?? '' }), hint:t('firstday.subHint') };
    case 'rsvp': return { title:t('firstday.attend', { day }), hint:row.hint };
    case 'regel': return { title:t('mediation.confirmLine'), hint:t('mediation.confirmHint', { day }) };
  }
  return row;
}

/** Vandaag's admin line (E57: always there for an admin) in the selected
 *  language: what waits, per kind, or that nothing does. */
export interface RoleLine { role: 'admin' | 'mediator'; text: string; href: string; counts?: Record<string, number>; calm?: boolean }
const ADMIN_WAITS: [string, (n: number) => string][] = [
  ['requests', n => tn('firstday.adminWaits.requests', n)], ['musicians', n => tn('firstday.adminWaits.musicians', n)],
  ['plans', n => tn('firstday.adminWaits.plans', n)], ['held', n => tn('firstday.adminWaits.held', n)],
  ['reports', n => tn('firstday.adminWaits.reports', n)], ['problems', n => tn('firstday.adminWaits.problems', n)],
  ['server', n => tn('firstday.adminWaits.server', n)]];
export function roleText(r: RoleLine): string {
  if (lang() === 'nl' || r.role !== 'admin') return r.text;
  if (r.calm) return t('firstday.adminCalm');
  const parts = ADMIN_WAITS.filter(([k]) => r.counts?.[k]).map(([k, say]) => say(r.counts![k]));
  return parts.length ? [t('firstday.admin'), ...parts].join(' · ') : r.text;
}
