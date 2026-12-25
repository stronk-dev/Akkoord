import { t as uiText, uiTable, locale } from './i18n.ts';
import type { SongPart, Target } from './songroles.ts';
import { afspraakPath } from './afspraakpure.ts';
// Overleg logic without DOM: thread and proposal types as the server sends
// them, votes grouped per choice, a proposal's state, anchors as links, and
// the list filters. Unit-tested in threads.test.ts.

export type Kind = 'topic' | 'add' | 'drop';
export type Choice = 'ja' | 'nee' | 'neutraal';
export type Result = 'open' | 'aangenomen' | 'verworpen';
/** by: given for the member through the group link (G22): a lid's id with by_name, -1 someone who did not say; absent: their own. */
export interface Vote { member: number; name: string; choice: Choice; by?: number; by_name?: string }
/** A lid who has not voted yet on an open proposal (the server's list). */
export interface Voter { member: number; name: string }
export interface Change {
  kind:'key'|'tempo'|'ending'|'stop'|'reference'|'setlist';
  before:string; after:string; recording?:number; chapter?:string; start?:number;
}
export interface Decision {
  change?:Change;
  target:Target; deadline:number; state:'pending'|'applied'|'blocked'|'stale'|'withdrawn'|'undone';
  review?:number; volunteers?:number[]; method?:'apply'|'reject'|'unanimous'|'deadline'|'unanswered'; decided_by?:number; decided_at?:number;
  before?:SongPart; after:SongPart; names:Record<number,string>; muted:boolean;
  /** An invaller's or coach's proposal (S66): goes through only with a lid's Akkoord. */
  guest?:boolean;
}
export interface Thread {
  decision?:Decision;
  id: number; kind: Kind; title: string; scope?: string;
  song?: number; song_title?: string; song_status?: string; song_archived?: boolean; section?: string;
  version?: number; version_name?: string; // the song version it is about (DESIGN §4b)
  version_gone?: boolean; // that version was deleted: version is 0, the name stays (W69)
  setlist?: number; setlist_name?: string; event?: number; event_day?: string; event_kind?: string; item?: string;
  recording?: number; recording_name?: string; // a take's (or band recording's) comments
  artist?: string; link?: string;
  created_by: number; creator: string; created_at: number; last_at: number; last_by?: string; last_body?: string; last_attach?: string;
  messages: number; unread: number;
  closed_at?: number; closer?: string; outcome?: 'applied' | 'closed';
  votes?: Vote[]; members?: number; result?: Result; waiting?: Voter[];
  last_member?: number; // who wrote the last message (a face); 0 for a label or someone you blocked
}

export const CHOICES: [Choice, string][] = uiTable(() => ([['ja', uiText('firstday.yes')], ['nee', uiText('firstday.no')], ['neutraal', uiText('uiOverleg.maaktNietUit')]]));
export const KIND_LABEL: Record<Kind, string> = uiTable(() => ({ topic: uiText('daypanel.topic'), add: uiText('uiOverleg.voorstelNieuwLiedje'), drop: uiText('uiOverleg.voorstelLiedjeEruit') }));

/** Votes per choice, in the order they came in. */
export function byChoice(votes: Vote[] = []): Record<Choice, Vote[]> {
  const out: Record<Choice, Vote[]> = { ja: [], nee: [], neutraal: [] };
  for (const v of votes) out[v.choice]?.push(v);
  return out;
}

/** Where a proposal stands: open (voting), accepted or rejected (not acted on
 *  yet), applied (someone carried it out) or closed (without action). */
export type State = 'open' | 'accepted' | 'rejected' | 'applied' | 'closed';
export function state(t: Thread): State | null {
  if(t.decision)return t.decision.state==='pending'?'open':t.decision.state==='applied'?'applied':'closed';
  if (t.kind === 'topic') return null;
  if (t.closed_at) return t.outcome === 'applied' ? 'applied' : 'closed';
  return t.result === 'aangenomen' ? 'accepted' : t.result === 'verworpen' ? 'rejected' : 'open';
}
export const STATE_LABEL: Record<State, string> = uiTable(() => ({ open: uiText('uiOverleg.stemmen'), accepted: uiText('talk.isYes'), rejected: uiText('uiReview.rejected'), applied: uiText('uiReview.applied'), closed: uiText('talk.isClosed') }));

/** "2 van 4 gestemd" plus who still can. */
export function turnout(t: Thread): string {
  const n = t.votes?.length ?? 0, m = t.members ?? 0;
  return uiText('uiReview.votes', {n,m});
}

/** The tally bar of a proposal: one part per choice plus "nog niet", each
 *  with its word and count (the bar is never colour alone). Parts with 0 stay
 *  in the words but take no room in the bar. */
export interface TallyPart { key: Choice | 'nog'; label: string; n: number }
export function tally(t: Thread): TallyPart[] {
  const g = byChoice(t.votes), voted = t.votes?.length ?? 0;
  const left = t.closed_at ? 0 : Math.max(0, (t.members ?? 0) - voted);
  const out: TallyPart[] = CHOICES.map(([c, l]) => ({ key: c, label: l, n: g[c].length }));
  if (left) out.push({ key: 'nog', label: uiText('uiOverleg.nogNiet'), n: left });
  return out;
}

/** When something happened, short, for a row: "net", "14:05" today,
 *  "gisteren", a weekday within the week, else "12 dec". */
export function shortWhen(at: number, now = Date.now()): string {
  if (!at) return '';
  const d = new Date(at), n = new Date(now);
  if (now - at < 60_000) return uiText('firstday.nowTime');
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 864e5);
  if (days <= 0) return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (days === 1) return uiText('uiReview.yesterday');
  if (days < 7) return d.toLocaleDateString(locale(), { weekday: 'short' });
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(d.getFullYear() === n.getFullYear() ? {} : { year: 'numeric' }) });
}

/** How lively a plein is, in words, never a count: from its last message. */
export function activity(at: number | undefined, now = Date.now()): string {
  if (!at) return uiText('uiOverleg.nogStil');
  const h = (now - at) / 36e5;
  if (h < 24) return uiText('uiReview.activeToday');
  if (h < 48) return uiText('uiReview.activeYesterday');
  if (h < 24 * 7) return uiText('uiOverleg.dezeWeekActief');
  if (h < 24 * 31) return uiText('uiOverleg.dezeMaandActief');
  return uiText('uiOverleg.alEenTijdStil');
}

/** What applying does, as a button label; null when it can't be applied (now). */
export function applyLabel(t: Thread): string | null {
  if (state(t) !== 'accepted') return null;
  if (t.kind === 'drop') return uiText('uiOverleg.naarNietMeer');
  return t.song ? uiText('uiLiedjes.naarUitzoeken') : uiText('uiOverleg.liedjeAanmaken');
}

/** version: on the song chip, the version the thread is about; gone when it was deleted (W69, W70). */
export interface Anchor { label: string; href?: string; kind: 'song' | 'section' | 'setlist' | 'event' | 'recording'; version?: string; gone?: boolean }
const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
/** The thread's anchors as chips/links. withSong=false: on the song's own page. */
export function anchors(t: Thread, withSong = true): Anchor[] {
  const out: Anchor[] = [];
  const song = t.song ? `/liedjes/${t.song}${t.version ? '?versie='+t.version : ''}` : '';
  if (song && withSong) out.push({ kind:'song', label:t.song_title || uiText('uiOverleg.liedje'), href:song, ...(t.version_name ? { version: t.version_name } : {}), ...(t.version_gone ? { gone: true } : {}) });
  if (t.section) out.push({kind:'section', label:t.section, href:song ? song+(t.version?'&':'?')+'sectie='+encodeURIComponent(t.section) : undefined});
  if (t.setlist) out.push({ kind: 'setlist', label: t.setlist_name || uiText('agenda.setlist'), href: `/setlijsten/${t.setlist}` });
  if (t.event) {
    const gig = t.event_kind === 'optreden';
    // The appointment's own page (K47), a rehearsal and a gig alike.
    out.push({ kind:'event', label:`${gig ? uiText('firstsub.gig') : uiText('uiBand.repetitie')} ${t.event_day ? shortDay(t.event_day) : ''}`.trim(), href: afspraakPath(t.event) });
  }
  if (t.recording) out.push({ kind: 'recording', label: `${uiText('uiOverleg.opname')} ${t.recording_name || 'take'}`, href: `/opnames/${t.recording}` });
  return out;
}

export function decisionLabel(t:Thread,now=Date.now()) {
  const d=t.decision;
  if(!d)return '';
  if(d.state==='blocked'&&d.method==='reject')return uiText('myCrew.declined');
  if(d.state==='blocked'&&d.method==='unanswered')return uiText('guestProposal.unanswered');
  if(d.state!=='pending')return {applied:d.change?uiText('uiOverleg.voorstelToegepast'):uiText('uiOverleg.bezettingBijgewerkt'),blocked:uiText('uiOverleg.gestoptNaBezwaar'),withdrawn:uiText('uiOverleg.ingetrokken'),undone:uiText('uiOverleg.teruggedraaid'),stale:uiText('uiOverleg.nietToegepast')}[d.state];
  if(now>=d.deadline)return uiText('uiOverleg.wachtOpDeUitslag');
  if(t.votes?.some(v=>v.choice==='nee'))return uiText('uiOverleg.bezwaarInOverleg');
  // A guest's proposal needs a lid's Akkoord: silence never lets it through (S66).
  return d.guest&&!t.votes?.some(v=>v.choice==='ja')?uiText('guestProposal.waiting'):uiText('uiOverleg.bezwaarMogelijk');
}

export type Filter = '' | 'voorstellen' | 'ongelezen';
/** Threads for a list: newest activity first (the server's order), open
 *  proposals first when filtering on proposals. */
export function filterThreads(ts: Thread[], f: Filter): Thread[] {
  if (f === 'ongelezen') return ts.filter(t => t.unread > 0);
  if (f === 'voorstellen') {
    const p = ts.filter(t => t.decision || t.kind !== 'topic');
    return [...p.filter(t => !t.closed_at), ...p.filter(t => t.closed_at)];
  }
  return ts;
}

/** An http(s) link, or '' when empty; null when it is not a usable link. */
export function cleanLink(s: string): string | null {
  const v = s.trim();
  if (!v) return '';
  try { const u = new URL(v); return (u.protocol === 'http:' || u.protocol === 'https:') && !/\s/.test(v) ? v : null } catch { return null }
}

/** What the Voorstellen form starts with (kiezen.ts). */
export interface Proposal { title?: string; artist?: string; link?: string; text?: string; song?: number }

/** Text shared from another app (a music app's share sheet): a link and a
 *  line around it. The title is a guess the member corrects. */
export function fromShare(p: { title?: string | null; text?: string | null; url?: string | null }): Proposal {
  const text = (p.text ?? '').trim();
  const found = /https?:\/\/\S+/.exec(text)?.[0] ?? '';
  const link = cleanLink((p.url ?? '').trim() || found) || '';
  let title = (p.title ?? '').trim() || text.replace(found, '').trim();
  // "Vlinder by De Rups", "Vlinder - De Rups", "Vlinder · De Rups"
  let artist = '';
  const by = /^(.+?)\s+(?:by|van|door|-|–|·)\s+(.+)$/i.exec(title);
  if (by) { title = by[1].trim(); artist = by[2].trim() }
  title = title.replace(/^(?:listen to|luister naar|check out)\s+/i, '').replace(/\s+on (?:spotify|youtube(?: music)?)$/i, '').slice(0, 120);
  return { title, artist: artist.replace(/\s+on (?:spotify|youtube(?: music)?)$/i, '').slice(0, 120), link };
}
