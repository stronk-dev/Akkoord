import { t as uiText } from './i18n.ts';
import { escText as esc } from './convtext.ts';
import { icon } from './icons.ts';
// Spotify's attribution (Developer Policy II.4.1, II.4.2, II.5; Spotify Design
// Guidelines). Wherever Akkoord shows Spotify content or plays through Spotify
// it shows Spotify's own logo and links back to the item on Spotify:
//   the dock while whole songs play (SDK or Connect)   player.ts
//   a saved playlist (Naar Spotify)                     spotify.ts
//   Spotify's results and suggestions in Bronnen        bronnen.ts, bulkbronnen.ts
// The embedded iFrame player carries Spotify's branding itself.
//
// The logo files are Spotify's own, unmodified (web/brand/spotify-*.svg, see
// web/brand/README.md), served by this server: no CDN, no request to Spotify.
// The full logo is at least 70 px wide, the icon (only where there is no room
// for the logo) at least 21 px; black on a light page, white on a dark one;
// half the icon's height kept clear around it. Cover art would need Spotify's
// image host (i.scdn.co), which AGENTS rule 5 does not allow: not shown.

const CSS = `:root{--sp-logo:url(/brand/spotify-logo-black.svg);--sp-icon:url(/brand/spotify-icon-black.svg)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--sp-logo:url(/brand/spotify-logo-white.svg);--sp-icon:url(/brand/spotify-icon-white.svg)}}
:root[data-theme=dark]{--sp-logo:url(/brand/spotify-logo-white.svg);--sp-icon:url(/brand/spotify-icon-white.svg)}
.splogo{display:inline-block;flex:none;vertical-align:middle;width:72px;height:20px;margin:5px 10px 5px 0;background:var(--sp-logo) no-repeat left center/contain}
.splogo[data-sp-logo=icon]{width:21px;height:21px;margin:3px 8px 3px 0;background-image:var(--sp-icon)}
.spopen{display:inline-flex;align-items:center;flex-wrap:nowrap;min-height:28px;max-width:100%}
.spopen>span{white-space:normal}
.spopen .splogo{margin-top:0;margin-bottom:0}
.sp-attr{display:flex;align-items:center;flex-wrap:wrap;gap:2px 10px;margin:2px 0}
.sp-attr .sp-meta{flex:1 1 140px;min-width:0;overflow-wrap:anywhere}
.sp-attr .sp-meta:empty{display:none}`;

let styled = false;
function style() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const el = document.createElement('style');
  el.dataset.spBrand = '';
  el.textContent = CSS;
  document.head.append(el);
}

/** Spotify's logo: the full logo, or the icon where a row has no room for it. */
export function spotifyLogo(kind: 'logo' | 'icon' = 'logo'): string {
  style();
  return `<span class="splogo" data-sp-logo="${kind}" role="img" aria-label="Spotify"></span>`;
}

/** A Spotify item's own page, or '' for anything else. */
export function spotifyItemURL(url: string): string {
  const m = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]{10,64})(?:[/?#]|$)/.exec(url || '');
  return m ? `https://open.spotify.com/${m[1]}/${m[2]}` : '';
}

/**
 * The link back to the item on Spotify: the logo (kind '' where the logo stands
 * beside it already), then Openen in Spotify, in a new tab. '' when the address
 * is not a Spotify item.
 */
export function spotifyOpen(url: string, kind: 'logo' | 'icon' | '' = 'logo', cls = 'small', mark = true): string {
  const href = spotifyItemURL(url);
  if (!href) return '';
  return `<a class="spopen ${cls}"${mark ? ' data-sp-open' : ''} href="${esc(href)}" target="_blank" rel="noopener noreferrer">${kind ? spotifyLogo(kind) : ''}<span>${esc(uiText('uiOpnames.openenInSpotify'))}</span>${icon('open')}</a>`;
}

/** Title and artists as Spotify names the playing track: "Titel · Artiest, Artiest". */
export function spotifyMeta(name?: string, artists?: string[]): string {
  const who = (artists || []).filter(Boolean).join(', ');
  return [name || '', who].filter(Boolean).join(' · ');
}

/**
 * The dock's attribution while a whole song plays: the logo, the track as
 * Spotify names it (once known; shown live, never stored), the link back, and
 * the "Speelt via" line below. meta() and via() update it in place.
 */
export function spotifyDockHtml(track: string, way: string, via: string): string {
  return `<div class="sp-attr" data-sp-attr>${spotifyLogo()}<span class="small sp-meta" data-sp-meta></span>${spotifyOpen('https://open.spotify.com/track/' + track, '')}</div>`
    + `<span class="small sp-via" data-sp-via="${esc(way)}">${esc(via)}</span>`;
}
