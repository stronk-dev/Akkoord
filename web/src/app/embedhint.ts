import { t as uiText, uiTable } from './i18n.ts';
import { appleMobile } from './appledevice.ts';
// Why the Spotify embed plays 30-second previews, told for the browser at hand.
// The iFrame embed plays a whole track only in a desktop browser that is signed
// in at open.spotify.com with Premium and lets Spotify's frame use its own
// cookies (third-party cookies here). With the member's own Spotify linked,
// whole songs play through that account instead (spotifyplay.ts, DESIGN
// §7.0c); the dock offers that first and this hint last.
// Pure: the browser is read from the user agent and Brave's own marker, never
// by asking Spotify anything.

export type Browser = 'brave' | 'safari' | 'firefox' | 'edge' | 'chrome' | 'mobile' | 'other';

/** The browser family, from the user agent, Brave's `navigator.brave` and
 *  `navigator.maxTouchPoints` (an iPad in desktop mode says Macintosh). */
export function browserOf(ua: string, brave = false, touchPoints = 0): Browser {
  if (appleMobile(ua, touchPoints) || /Android/.test(ua)) return 'mobile';
  if (brave) return 'brave';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Chrome\/|Chromium\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return 'other';
}

const HINT: Record<Browser, string> = uiTable(() => ({
  brave: uiText('uiOpnames.inBraveZetShieldsUit'),
  safari: uiText('uiOpnames.inSafariBlokkeertVoorkomVolgen'),
  firefox: uiText('uiOpnames.inFirefoxZetDeStrenge'),
  edge: uiText('uiOpnames.inEdgeStaCookiesVan'),
  chrome: uiText('uiOpnames.inChromeStaCookiesVan'),
  mobile: uiText('uiOpnames.opTelefoonEnTabletSpeelt'),
  other: uiText('uiOpnames.blokkeertJeBrowserCookiesVan'),
}));

/** One line for this browser: how to let the embed play whole tracks. */
export function cookieHint(b: Browser): string { return HINT[b] }

/** The condition, in one sentence (the dock, Diensten). */
export const FULL_TRACKS = 'Hele nummers spelen alleen in een browser op de computer die op open.spotify.com is aangemeld bij Spotify Premium en de cookies van Spotify toelaat.';

/** The dock's 30-second message; the way out (open in a new tab) follows it. */
export function previewNote(b: Browser): string {
  return `${uiText('uiOpnames.spotifySpeeltHierAlleenEen')} ${b === 'mobile' ? cookieHint(b) : `${FULL_TRACKS} ${cookieHint(b)}`}`;
}

/** The browser this page runs in. */
export function thisBrowser(): Browser {
  return typeof navigator === 'undefined' ? 'other' : browserOf(navigator.userAgent, !!(navigator as any).brave, navigator.maxTouchPoints || 0);
}
