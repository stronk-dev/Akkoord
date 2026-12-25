import { t, tn, locale } from './i18n.ts';
import { eventName } from './firstday.ts';
// Naar de groepsapp (E11, UX §4ax): the one line a member puts in the band's
// group chat for a date ask, a date, a set, a werklijst or a take. It reads
// in the sharer's language (the group's), carries what the reader needs
// without opening anything (the day, the time, the place) and ends with a
// deep link to the page itself. Never lyrics: the line names titles, days and
// places only, the same words a member would type in the chat.

export interface DateLike { kind: string; day: string; part?: string; start?: string; place?: string; state?: string }
export interface SetLike { name: string; date?: string; place?: string; songs: number; minutes?: number }
export interface ListLike { name?: string; songs: number; day?: string; place?: string }
export interface TakeLike { title: string; day?: string; when?: string }

/** "do 24 dec" in the locale: weekday, day of the month, month (never an ISO date). */
export const shortDay = (day: string, loc = locale()) =>
  new Date(day + 'T12:00:00').toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\.(?=\s|$)/g, '').replace(/,/g, '');

/** "19:30" (nl), "7:30 pm" (en): the start time in the locale. */
export function clockTime(start: string, loc = locale()) {
  const [h, m] = start.split(':').map(Number);
  return new Intl.DateTimeFormat(loc, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, m));
}

/** The question the line ends with: Kun je? for an ask (voorstel, optie),
 *  Kom je? for a confirmed date to come, a plain note when it was called off,
 *  nothing for a date in the past. */
export function dateQuestion(e: DateLike, today: string) {
  if (e.state === 'geschrapt') return t('delen.off');
  if (e.day < today) return '';
  return e.state === 'voorstel' || e.state === 'optie' ? t('delen.canYou') : t('delen.comeYou');
}

/** "Repetitie do 24 dec · 19:30 · Oefenhok Noord · Kun je?" */
export function dateLine(e: DateLike, today: string, loc = locale()) {
  const when = e.start ? clockTime(e.start, loc) : e.part === 'middag' ? t('agenda.afternoon').toLowerCase() : t('agenda.evening').toLowerCase();
  return [`${eventName(e.kind) ?? e.kind} ${shortDay(e.day, loc)}`, when, e.place, dateQuestion(e, today)].filter(Boolean).join(' · ');
}

/** "Setlijst Winterset · za 16 jan · De Kroeg · 12 nummers, 48 min" */
export function setLine(s: SetLike, loc = locale()) {
  const size = [tn('setlist.songs', s.songs), s.minutes ? `${s.minutes} min` : ''].filter(Boolean).join(', ');
  return [`${t('agenda.setlist')} ${s.name}`.trim(), s.date ? shortDay(s.date, loc) : '', s.place, size].filter(Boolean).join(' · ');
}

/** "Leerlijst voor Lars · 8 nummers · voor za 16 jan, De Kroeg" */
export function listLine(l: ListLike, loc = locale()) {
  const head = l.name ? t('delen.listFor', { name: l.name }) : t('bandset.learn');
  const gig = l.day ? t('delen.forGig', { when: [shortDay(l.day, loc), l.place].filter(Boolean).join(', ') }) : '';
  return [head, tn('setlist.songs', l.songs), gig].filter(Boolean).join(' · ');
}

/** "Take Kadelicht · repetitie do 14 jan · Luister even" */
export function takeLine(k: TakeLike, loc = locale()) {
  return [`${t('delen.take')} ${k.title}`.trim(), k.when || (k.day ? shortDay(k.day, loc) : ''), t('delen.listen')].filter(Boolean).join(' · ');
}

/** "Kadelicht (De Golven) erbij? Stem hier": an open song proposal's line
 *  for the group app (G22); a drop asks "… eruit?". */
export function voteLine(p: { kind: string; title: string; artist?: string }) {
  if (p.kind === 'drop') return t('delen.voteDrop', { title: p.title });
  return p.artist ? t('delen.voteAddBy', { title: p.title, artist: p.artist }) : t('delen.voteAdd', { title: p.title });
}

/** The invite for the group chat or a direct message (A2 FT-3): the band and
 *  what to do; a personal link greets the one it was made for. Never the
 *  inviter (the sharer sends it) or the tier (the page says it). */
export function inviteLine(band: string, name = '') {
  return name ? t('delen.invitePersonal', { name, band }) : t('delen.invite', { band });
}

/** What the share sheet or the clipboard receives: the line, an arrow and the link. */
export const shareText = (line: string, url: string) => `${line} → ${url}`;

// ---------- Datum prikken (G18) ----------

export interface RoundLike { title: string; deadline: string; options: { day: string; part: string; letter: string }[] }

/** "A za 10 jan middag": one lettered date of a round. */
export const roundDateLine = (o: { day: string; part: string; letter: string }, loc = locale()) =>
  `${o.letter} ${shortDay(o.day, loc)} ${o.part === 'middag' ? t('agenda.afternoon').toLowerCase() : t('agenda.evening').toLowerCase()}`;

/** "Graag vóór zo 27 dec." when the round has a deadline (optional, S43). */
const beforeLine = (r: RoundLike, loc: string) => r.deadline ? t('prik.textBefore', { day: shortDay(r.deadline, loc) }) : '';

/** The message for the group app: the question, the lettered dates, the
 *  deadline when there is one, the silence line (the group's rule: no
 *  answer does not count) and the group link. */
export function roundText(r: RoundLike, url: string, loc = locale()) {
  return [t('prik.textAsk', { title: r.title }), ...r.options.map(o => roundDateLine(o, loc)),
    [beforeLine(r, loc), t('prik.silence')].filter(Boolean).join(' '), `${t('prik.textLink')} → ${url}`].join('\n');
}

/** Uitslag voor de groepsapp: "Het wordt za 10 jan, middag. 5 van 6 kunnen." */
export function roundResult(o: { day: string; part: string }, can: number, of: number, loc = locale()) {
  const part = o.part === 'middag' ? t('agenda.afternoon').toLowerCase() : t('agenda.evening').toLowerCase();
  return `${t('prik.result', { when: `${shortDay(o.day, loc)}, ${part}` })} ${t('prik.resultCount', { n: can, of })}`;
}

/** A personal link's message for one member (a direct message): no silence
 *  line, which reads cold when it is addressed to one person (S43). */
export function personalText(r: RoundLike, name: string, url: string, loc = locale()) {
  return [t('prik.textPersonal', { name, title: r.title }), ...r.options.map(o => roundDateLine(o, loc)),
    beforeLine(r, loc), `${t('prik.textPersonalLink')} → ${url}`].filter(Boolean).join('\n');
}

/** Alleen tekst: no link; the replies come back by someone marking them.
 *  To the whole band it keeps the silence line, to one name it does not. */
export function plainText(r: RoundLike, name = '', loc = locale()) {
  return [name ? t('prik.textPersonal', { name, title: r.title }) : t('prik.textPlain', { title: r.title }), ...r.options.map(o => roundDateLine(o, loc)),
    [beforeLine(r, loc), name ? '' : t('prik.silence')].filter(Boolean).join(' '), t('prik.textReply')].filter(Boolean).join('\n');
}

/** Opnieuw delen (G19): the re-paste for the group app. Who is still
 *  missing, by first name (the chat knows them; nothing else about them),
 *  the dates still shared with their own letters, and the deadline or the
 *  fill-in line before the link. Nobody missing: no names line. */
export function againText(r: RoundLike, missing: string[], url: string, loc = locale()) {
  return [missing.length ? t('prik.againMissing', { n: missing.length, names: missing.join(', ') }) : '',
    t('prik.againOpen', { dates: r.options.map(o => roundDateLine(o, loc)).join(', ') }),
    `${r.deadline ? t('prik.againBefore', { day: shortDay(r.deadline, loc) }) : t('prik.textLink')} → ${url}`].filter(Boolean).join('\n');
}
