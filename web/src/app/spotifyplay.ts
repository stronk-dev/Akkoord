import { t as uiText } from './i18n.ts';
// Which way a Spotify track plays along (band leader's decision, 19 Dec 2026;
// DESIGN §7.0b, §7.0c). With the member's own Spotify linked and whole songs
// granted, a track plays whole:
//   sdk      the Web Playback SDK: this page is a Spotify Connect device
//   connect  remote control of the member's own active Spotify app
// and otherwise, or when both fail, in the embedded iFrame player:
//   embed    a 30 s preview unless the browser lets Spotify's cookies through
// Pure: follow.ts and player.ts do the playing, this file only decides.

export type Way = 'sdk' | 'connect' | 'embed';
export type DevicePref = 'auto' | 'browser' | 'app';
/** Why a way stopped: the server's error keys, the SDK's error events, or a load failure. */
export type Reason = 'premium' | 'consent' | 'relink' | 'plek' | 'refused' | 'owner' | 'device' | 'quota' | 'down' | 'sdk' | 'unknown';

/**
 * Reasons that stop every whole-song way at once: no Premium, no consent, no
 * link, or Spotify refusing this account (off the app's user list, a bare
 * refusal, the app owner without Premium). Only the administrator or the
 * member can change those; trying the next way would fail the same.
 */
export const stopsWhole = (r: Reason | null | undefined): boolean =>
  r === 'premium' || r === 'consent' || r === 'relink' || r === 'plek' || r === 'refused' || r === 'owner';

export interface PlayCtx {
  /** The member's Spotify is linked (app.me.spotify === 'linked'). */
  linked: boolean;
  /** The whole-songs scopes were granted (GET /api/spotify features has 'play'). */
  granted: boolean;
  /** Ik → Instellingen: "Hele nummers afspelen via je Spotify (Premium)". */
  on: boolean;
  pref: DevicePref;
  /** A phone or tablet: the SDK does not support mobile browsers well. */
  mobile: boolean;
  /** A track link (albums and playlists play in the embed). */
  track: boolean;
}

/** The ways to try, in order; the embed always comes last. */
export function plan(c: PlayCtx): Way[] {
  if (!c.track || !c.linked || !c.on || !c.granted) return ['embed'];
  if (c.pref === 'app') return ['connect', 'embed'];
  if (c.pref === 'browser') return ['sdk', 'connect', 'embed'];
  return c.mobile ? ['connect', 'embed'] : ['sdk', 'connect', 'embed'];
}

/**
 * The ways left after `way` stopped for `reason`. No Premium, no consent or no
 * link stops every whole-song way at once; a missing device is not a failure
 * (the member opens Spotify and tries again), so nothing changes then.
 */
export function next(ways: Way[], way: Way, reason: Reason): Way[] {
  if (reason === 'device' && way === 'connect') return ways;
  const rest = ways.slice(ways.indexOf(way) + 1);
  if (stopsWhole(reason)) return rest.filter(w => w === 'embed');
  return rest.length ? rest : ['embed'];
}

/** What the dock says when whole songs stop and the embed takes over. */
export function fallbackNote(reason: Reason): string {
  switch (reason) {
    case 'premium': return uiText('uiOpnames.heleNummersViaJeSpotify3');
    case 'consent': return uiText('uiOpnames.akkoordMagJeSpotifySpeler');
    case 'relink': return uiText('uiOpnames.jeSpotifyKoppelingIsVerlopen2');
    case 'plek': return uiText('uiOpnames.jeSpotifyAccountStaatNog');
    case 'refused': return uiText('spotifyWhy.refusedNow') + ' ' + uiText('spotifyWhy.fragment');
    case 'owner': return uiText('spotifyWhy.ownerNow') + ' ' + uiText('spotifyWhy.fragment');
    case 'quota': return uiText('uiOpnames.spotifyRemtDezeServerEven2');
    default: return uiText('uiOpnames.spotifySpeeltHierNuGeen');
  }
}

/** The dock's line for what plays: "Speelt via Spotify in deze browser" or "op <apparaat>". */
export function viaLine(way: Way, device = ''): string {
  if (way === 'sdk') return uiText('uiOpnames.speeltViaSpotifyInDeze');
  if (way === 'connect') return device ? `${uiText('uiOpnames.speeltViaSpotifyOp')} ${device}` : uiText('uiOpnames.speeltViaJeSpotifyApp');
  return '';
}

/** A server answer's error key, as a Reason. */
export function reasonOf(j: unknown, status: number): Reason {
  const o = (j ?? {}) as Record<string, unknown>;
  for (const k of ['premium', 'consent', 'relink', 'plek', 'refused', 'owner', 'device', 'quota'] as const) if (o[k]) return k;
  return status === 0 ? 'down' : 'unknown';
}

/** The SDK's error events, as a Reason. */
export function sdkReason(event: string): Reason {
  return event === 'account_error' ? 'premium' : event === 'authentication_error' ? 'consent' : 'sdk';
}

/** What the 30 s note offers instead of the cookie hint: turn whole songs on, link Spotify, or nothing. */
export function previewOffer(s: { enabled: boolean; state: string; granted: boolean; on: boolean; track: boolean }): 'switch' | 'grant' | 'link' | '' {
  if (!s.enabled || !s.track) return '';
  if (s.state !== 'linked') return 'link';
  if (!s.on) return 'switch';
  if (!s.granted) return 'grant';
  return '';
}

/**
 * Connect gives a position only when polled: between polls the clock runs on
 * from the last answer, and a new answer wins unless it is older than a seek
 * the member just made.
 */
export class Interp {
  pos = 0; at = 0; playing = false; private hold = 0; private clock: () => number;
  constructor(clock: () => number) { this.clock = clock }
  time(): number { return this.playing ? this.pos + (this.clock() - this.at) / 1000 : this.pos }
  /** The member moved: trust this until the next poll after `ms`. */
  set(pos: number, playing: boolean, ms = 1500) { this.pos = pos; this.playing = playing; this.at = this.clock(); this.hold = this.at + ms }
  /** A poll's answer, sent at `sent` (the clock when it was asked). */
  poll(pos: number, playing: boolean, sent: number) {
    if (sent < this.hold) return;
    this.pos = pos; this.playing = playing; this.at = this.clock();
  }
}

/** Only compare the transient name the existing Connect response supplies.
 * A matching name cannot prove which physical speaker is audible. */
export function lostOutput(track:string, device:string, poll:{active:boolean;track?:string;device?:string}){
  return !poll.active || !!poll.track && poll.track!==track || !!device && device!==poll.device;
}

/** One of the member's open Spotify apps, as GET /api/spotify/player/devices lists it (live, never stored). */
export interface SpDevice { id: string; name: string; type: string; active: boolean; restricted: boolean }
export type DeviceKind = 'computer' | 'smartphone' | 'tablet' | 'speaker' | 'tv' | 'other';

/** Spotify's device type, as the few kinds the picker names. */
export function deviceKind(type: string): DeviceKind {
  const t = type.toLowerCase();
  if (t === 'computer' || t === 'smartphone' || t === 'tablet' || t === 'speaker') return t;
  if (t === 'tv' || t === 'stb' || t === 'castvideo' || t === 'gameconsole') return 'tv';
  if (t === 'avr' || t === 'audiodongle' || t === 'castaudio') return 'speaker';
  return 'other';
}

/** The picker's order: what plays now first, then the ones Akkoord can control, in Spotify's order. */
export function orderDevices(list: SpDevice[]): SpDevice[] {
  const rank = (d: SpDevice) => d.active ? 0 : d.restricted ? 2 : 1;
  return list.map((d, i) => ({ d, i })).sort((a, b) => rank(a.d) - rank(b.d) || a.i - b.i).map(x => x.d);
}

/**
 * The member's pick, checked against a poll: kept while that device plays
 * (or nothing is known yet), dropped once Spotify plays somewhere else, so a
 * stale pick is never shown or sent as if it were still true.
 */
export function keepPick(pick: { id: string; name: string } | null, poll: { active: boolean; device?: string }): boolean {
  return !!pick && (!poll.active || !poll.device || poll.device === pick.name);
}

/** How close to its end a whole song must have been when it stopped to count as ended (s). */
export const END_SLACK = 3;
/**
 * A whole Spotify song in a set run that stopped by itself at its end (E41):
 * the run goes on with the next song. Fed every tick with the source's time,
 * length and state; true once, on the tick it stopped within END_SLACK of its
 * end. A pause the member makes calls reset() first, so it never counts;
 * Spotify reporting position 0 after the end (as it does) still counts,
 * because the last time seen while playing is what is compared.
 */
export class EndWatch {
  private last = -1; private len = 0;
  see(time: number, length: number | null, playing: boolean): boolean {
    if (playing) { this.last = time; this.len = length ?? 0; return false }
    const ended = this.last >= 0 && this.len > END_SLACK && this.last >= this.len - END_SLACK;
    this.last = -1;
    return ended;
  }
  reset() { this.last = -1 }
}
