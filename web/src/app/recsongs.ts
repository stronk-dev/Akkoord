// Opnames → Liedjes (docs/UX.md §4ak), the tab Opnames opens on: the song is
// where a recording is found again, whatever it is (a rehearsal, a gig, the
// studio, an idea, a home take). On top "Nog zonder liedje": ideas and pieces
// nobody linked yet, each one tap from a song or from Kiezen. Then every song
// that has takes, the newest first, each with its growth line (growth.ts).
// A row (or one of its dots) opens the song's one takes panel: the same as
// Bronnen → Luisteren on the song page (recordings.ts songRecordings).
//
// The data comes from the host (recordings.ts overview()): the recordings the
// member may see, the band's ratings and references. Drawing is pure.

import { esc } from './core.ts';
import { icon } from './icons.ts';
import { layout, growthSvg, legendSvg, parseQuery, inMonth, songColour, type GTake } from './growth.ts';
import { ORIGIN_NL } from './tracks.ts';

export interface OvTake extends GTake { id: number; chapter: string; by: string; origin: string; rating: number }
export interface OvSong { id: number; title: string; status?: string; takes: OvTake[]; last: string }
export interface OvLoose { id: number; name: string; day: string; by: string; duration: number; origin: string; take: boolean; mine: boolean; unread?: boolean }
export interface Overview { songs: OvSong[]; loose: OvLoose[]; lid: boolean; /** every recording the member can see (0: Opnames is empty) */ total?: number;
  /** Aanhang: no song list of their own, so the takes shared with them, newest first. */ shared?: { id: number; title: string; day: string }[] }

const STATUS: Record<string, string> = { suggestie: 'Suggestie', uitzoeken: 'Uitzoeken', oefenen: 'Oefenen', klaar: 'Klaar' };
const dayFmt = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) => d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', o) : '';
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const norm = (s: string) => s.toLocaleLowerCase('nl').normalize('NFD').replace(/[̀-ͯ]/g, '');
const initials = (t: string) => t.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';

/** What a search leaves: the songs, and per song the takes a named month points at. */
export function searchSongs(ov: Overview, q: string): { songs: OvSong[]; hi: Map<number, Set<string>>; month: boolean } {
  const pq = parseQuery(q.trim()), text = norm(pq.text);
  const month = !!(pq.month || pq.year), hi = new Map<number, Set<string>>();
  const songs = ov.songs.filter(s => {
    const words = !text || norm(s.title).includes(text) || s.takes.some(t => norm(t.by).includes(text));
    if (!words) return false;
    if (!month) return true;
    const hit = new Set(s.takes.filter(t => inMonth(t.day, pq)).map(t => t.key));
    if (hit.size) hi.set(s.id, hit);
    return hit.size > 0;
  });
  return { songs, hi, month };
}
/** The take a tap on a song row points at: in a searched month the best rated one of it, else none. */
export function pointAt(s: OvSong, hi?: Set<string>): string {
  if (!hi?.size) return '';
  return [...s.takes].filter(t => hi.has(t.key)).sort((a, b) => b.rating - a.rating || +!!b.ref - +!!a.ref || b.day.localeCompare(a.day))[0]?.key ?? '';
}

/** The Liedjes tab. width: the room for a row's growth line; phone: rows stack. */
export function songsTabHtml(ov: Overview, q: string, width: number, phone: boolean): string {
  const { songs, hi, month } = searchSongs(ov, q);
  const lw = Math.max(160, Math.min(phone ? width - 24 : 340, width));
  const loose = !q.trim() && ov.loose.length ? `<section class="rs-loose" aria-labelledby="rsLooseH"><h3 id="rsLooseH">${icon('bulb')} Nog zonder liedje <span class="small">${ov.loose.length}</span></h3>
    <p class="small rs-lnote">Ideeën en stukken die nog bij geen liedje horen. Zet ze bij een liedje, of stel een idee voor als nieuw liedje.</p>
    ${ov.loose.map(l => `<div class="rs-lrow" data-loose="${l.id}">
      <button class="sm rl-play" data-lplay="${l.id}" aria-label="Afspelen" data-tip="Afspelen">${icon('play')}</button>
      <span class="rs-li"><b>${esc(l.name || 'Opname')}</b> <span class="small">${esc([`${ORIGIN_NL[l.origin] ?? 'Opname'} van ${l.mine ? 'jou' : l.by}`, dayFmt(l.day), l.duration ? clock(l.duration) : ''].filter(Boolean).join(' · '))}</span>${l.unread ? ' <span class="rbadge new">Nieuw</span>' : ''}</span>
      <span class="rs-la"><button class="sm" data-lsong="${l.id}" data-tip="Kies bij welk liedje dit hoort">${icon('link')} Bij een liedje</button>${ov.lid && !l.take && l.mine ? `<button class="sm" data-lprop="${l.id}" data-tip="Maak er een suggestie van: de band stemt in Overleg (Kiezen), de opname gaat mee">${icon('bulb')} Voorstellen</button>` : ''}</span>
    </div>`).join('')}</section>` : '';
  const rows = songs.map(s => {
    const lay = layout(s.takes, { width: lw, height: 30, base: 3, step: 1.3, pad: 8 });
    const fresh = s.takes.some(t => t.fresh), ref = s.takes.find(t => t.ref), master = s.takes.some(t => t.master);
    const col = songColour(s.id), st = STATUS[s.status ?? ''];
    const label = (key: string) => { const t = s.takes.find(x => x.key === key); return t ? esc(`${dayFmt(t.day, { day: 'numeric', month: 'short', year: 'numeric' })} · ${ORIGIN_NL[t.origin] ?? 'Opname'}`) : '' };
    return `<div class="rs-row" data-song="${s.id}" data-point="${esc(pointAt(s, hi.get(s.id)))}" role="button" tabindex="0" aria-label="${esc(s.title)}: ${s.takes.length} ${s.takes.length === 1 ? 'take' : 'takes'}, laatst ${esc(dayFmt(s.last))}">
      <span class="rs-cov" style="background:${col}" aria-hidden="true">${esc(initials(s.title))}</span>
      <span class="rs-t"><span class="rs-tt"><b>${esc(s.title || 'Naamloos')}</b>${st ? `<span class="rs-st st-${esc(s.status!)}">${esc(st)}</span>` : ''}${fresh ? '<i class="rs-new" title="Nieuwe take"></i>' : ''}</span>
        <span class="small rs-sub">${s.takes.length} ${s.takes.length === 1 ? 'take' : 'takes'} · laatst ${esc(dayFmt(s.last))}${ref ? ` · ${icon('star')} referentie` : ''}${master ? ` · ${icon('flag')} master` : ''}</span></span>
      <span class="rs-gl">${growthSvg(lay, col, phone ? { hi: hi.get(s.id) } : { hi: hi.get(s.id), label: d => label(d.key) })}</span>
    </div>`;
  }).join('');
  const empty = !songs.length ? `<div class="rl-empty"><p>${q.trim() ? (month ? 'Geen takes in die maand bij een liedje dat zo heet.' : 'Geen liedje met opnames dat zo heet.') : 'Nog geen takes bij een liedje. Publiceer nummers uit een avond (bij <a href="/agenda/geweest">Agenda → Geweest</a>), of voeg een opname toe met <b>Toevoegen</b>.'}</p></div>` : '';
  const hint = month && songs.length ? `<p class="small rs-hint">${icon('search')} Gemarkeerd: de takes uit die maand. Tik een liedje om ze te horen.</p>` : '';
  return `${loose}${hint}${songs.length ? `<details class="gl-leg rs-leg"><summary class="small">Wat betekenen de vormen?</summary>${legendSvg()}</details>` : ''}<div class="rs-rows${phone ? ' phone' : ''}">${rows}</div>${empty}`;
}

export const RECSONGS_CSS = `
.rs-shared{list-style:none;margin:0;padding:0}.rs-srow{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 8px;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}.rs-srow .small{margin-left:auto}
.rs-loose{margin:4px 2px 14px;padding:10px 12px;border:1px dashed color-mix(in srgb,var(--mut) 60%,transparent);border-radius:12px;background:color-mix(in srgb,#d9a400 6%,var(--bg))}
.rs-loose h3{margin:0;font-size:15px;display:flex;align-items:center;gap:6px}.rs-loose h3 .ic{width:16px;height:16px}.rs-loose h3 .small{color:var(--mut);font-weight:400}
.rs-lnote{margin:2px 0 6px;color:var(--mut)}
.rs-lrow{display:grid;grid-template-columns:30px minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 0;border-top:1px solid color-mix(in srgb,var(--line) 70%,transparent)}
.rs-li{min-width:0;overflow-wrap:anywhere}.rs-li .small{color:var(--mut)}
.rs-la{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.rs-la .sm{min-height:36px}
.rs-hint{margin:2px 6px 8px;color:var(--mut)}.rs-hint .ic{width:13px;height:13px;vertical-align:-2px}
.rs-leg{margin:0 6px 4px}
.rs-rows{display:grid}
.rs-row{display:grid;grid-template-columns:38px minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 6px;border-bottom:1px solid color-mix(in srgb,var(--line) 70%,transparent);border-radius:10px;cursor:pointer;min-height:56px}
.rs-row:hover,.rs-row.cur{background:var(--card)}.rs-row.cur{box-shadow:inset 3px 0 0 var(--acc)}
.rs-row:focus-visible{outline:2px solid var(--sup);outline-offset:-2px}
.rs-cov{width:38px;height:38px;border-radius:9px;display:grid;place-items:center;color:#fff;font-weight:800;font-size:13px}
.rs-t{display:grid;gap:1px;min-width:0}.rs-tt{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.rs-tt b{overflow-wrap:anywhere}
.rs-sub{color:var(--mut)}.rs-sub .ic{width:12px;height:12px;vertical-align:-2px}
.rs-st{font-size:11px;border:1px solid var(--line);border-radius:20px;padding:0 7px;color:var(--mut)}
.rs-new{width:8px;height:8px;border-radius:50%;background:var(--acc);display:inline-block}
.rs-gl svg{display:block;overflow:visible}
.rs-rows.phone .rs-row{grid-template-columns:38px minmax(0,1fr);grid-template-areas:"c t" "g g";row-gap:4px}
/* A phone row is one target: its line shows the takes, the song's own line (once open) picks one. */
.rs-rows.phone .rs-gl{pointer-events:none}
.rs-rows.phone .rs-cov{grid-area:c}.rs-rows.phone .rs-t{grid-area:t}.rs-rows.phone .rs-gl{grid-area:g}
#vRec.has-rec .rs-row{grid-template-columns:30px minmax(0,1fr);grid-template-areas:"c t" "g g";row-gap:4px}
#vRec.has-rec .rs-cov{grid-area:c;width:30px;height:30px;font-size:11px}#vRec.has-rec .rs-t{grid-area:t}#vRec.has-rec .rs-gl{grid-area:g;overflow:hidden}
#vRec.has-rec .rs-la .sm{padding:0 8px}
`;
