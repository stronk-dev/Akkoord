import { MISMATCH, UNCHECKABLE } from '../song/plausible.ts';
import { locale, t as uiText, uiAttribute } from './i18n.ts';
// The Bronnen card (docs/UX.md): one slot per music service for a song.
// Each slot is Gekoppeld, Voorstel or Niet gekoppeld. A slot searches only
// its own service, once, on a member's tap; YouTube only on an explicit tap
// that names the daily budget. Linking a source suggests the others by id
// (never by title). Every change is one source-only revision.
import { api, esc, inspector, load, store, undoToast } from './core.ts';
import { icon } from './icons.ts';
import { spotifyItemURL, spotifyLogo, spotifyOpen } from './spotifybrand.ts';
import { discover, progressionBody } from './songfind.ts';
import { chartParts, creditParts, keyCheck, matchText, partLabel, placeLoop, placeProgression } from '../song/progression.ts';
import { plausibility, powerChart, songFlats, transposeChart, VERDICT_RANK, type Plausibility, type Verdict } from '../song/plausible.ts';
import { fmtClock, linkParts, parseSong, type Song } from '../song/parse.ts';
import { mediaOf } from '../song/media.ts';
import { coverURL, deezerID, deezerURL, isrcOf, mbidOf, noLookup, safeURL, trackURL, type Hit, type Progression } from '../song/discovery.ts';
import {
  SLOTS, applySource, cascadeIDs, cleanLink, localSuggestions, dismissKey, isLinkSlot, linkSlot, linkedBy, pickedSuggestions, slotName, slotsOf, sourceLabel,
  suggestionsOf, viaText, type Change, type RevLabel, type SlotId, type SlotView, type Suggestion,
} from '../song/slots.ts';

export interface LookupStatus { spotify: boolean; youtube: boolean; deezer: boolean; youtube_remaining: number; youtube_limit: number }
export async function lookupStatus(): Promise<LookupStatus | null> {
  const r = await api<LookupStatus>('GET', '/api/song-lookup', undefined, true);
  return r.ok && r.j ? r.j : null;
}

const CSS = `.bron-parts{position:sticky;top:-12px;z-index:2;background:var(--bg,#fff);padding:12px 0 6px;margin:-12px 0 0;gap:6px}
.bron-part{scroll-margin-top:48px}
.bron-part>h3{margin:10px 0 6px}
.bron-part+.bron-part{min-height:calc(100% - 48px);border-top:2px solid var(--line,#ddd);margin-top:14px}
.bron{border-top:1px solid var(--line,#ddd);padding:10px 0;display:grid;gap:6px}
.bron:first-of-type{border-top:0}
.bron-h{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.bron-h b{min-width:7.5em}
.bron-st{font-size:.85em;opacity:.8}
.bron[data-state=suggested] .bron-st{font-weight:600;opacity:1}
.bron-l{display:flex;gap:6px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
.bron .row,.bron-sheet .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.bron-sheet{display:grid;gap:8px}
.bron-sheet label{display:grid;gap:2px;flex:1 1 9em}
.bron-sheet input{min-width:0;width:100%}
.bron-hits{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.bron-hits li{display:flex;gap:6px;align-items:center;flex-wrap:wrap;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 8px}
.bron-hits li>div{flex:1 1 12em;min-width:0;overflow-wrap:anywhere}
.bron-own{padding:8px;border-radius:8px;background:var(--card,#f4f1ea)}
.bron-release{display:flex;gap:8px;align-items:center}
.bron-release img{border-radius:6px}
.bron-c{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;padding:4px 0}
.bron-c>b{min-width:6.5em}
.bron-c .bron-d{flex:1 1 100%;overflow-wrap:anywhere}
.bron-c>.sm:last-child{margin-left:auto}
.bron-plan{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.bron-plan li{display:grid;grid-template-columns:minmax(6em,auto) 1fr;gap:2px 8px}
.bron-plan .bron-ch{font-family:var(--mono,monospace);overflow-wrap:anywhere}
.bron-warn{padding:6px 8px;border-radius:8px;background:var(--warn-bg,#fdf1d8)}
.bron-v{display:inline-flex;gap:4px;align-items:center;font-weight:600}
.bron-v svg{width:1em;height:1em;flex:none}
.bron-hits li[data-verdict="${MISMATCH}"]{opacity:.85;border-style:dashed}
.bron-text{max-height:16em;overflow:auto;margin:0;padding:6px 8px;border:1px solid var(--line,#ddd);border-radius:8px;font-size:.85em;white-space:pre}`;
function style() {
  if (!document.getElementById('bronCss')) document.head.insertAdjacentHTML('beforeend', `<style id="bronCss">${CSS}</style>`);
}

const SEARCH_TAB: Record<string, (q: string) => string> = {
  youtube: q => 'https://www.youtube.com/results?search_query=' + q,
  spotify: q => 'https://open.spotify.com/search/' + q,
  deezer: q => 'https://www.deezer.com/search/' + q,
  musicbrainz: q => 'https://musicbrainz.org/search?type=recording&query=' + q,
};
const mbLink = (id: string) => 'https://musicbrainz.org/recording/' + id;
/** The value a search result gives a slot: a link, an MBID or nothing. */
function hitValue(slot: SlotId, h: Hit) {
  return slot === 'youtube' ? trackURL(h.youtube || '') : slot === 'spotify' ? trackURL(h.spotify || '') :
    slot === 'deezer' ? deezerURL(h.deezer || 0) : slot === 'musicbrainz' ? mbidOf(h.mbid) : '';
}
/** A pasted value for a slot: a link of that service, a MusicBrainz recording or a cover URL. */
function pasted(slot: SlotId, raw: string) {
  const v = raw.trim();
  if (isLinkSlot(slot)) { const url = cleanLink(safeURL(v)); return url && linkSlot(url) === slot ? url : '' }
  if (slot === 'musicbrainz') return mbidOf(v) || mbidOf(/^https:\/\/(?:beta\.)?musicbrainz\.org\/recording\/([0-9a-f-]{36})\/?$/i.exec(v)?.[1]);
  if (slot === 'cover') return coverURL(v);
  return '';
}
/** A chart's verdict as a small line with a line icon. */
const VERDICT_ICON: Record<Verdict, string> = { past: 'check', getransponeerd: 'key', twijfelachtig: 'maybe', [MISMATCH]: 'x', [UNCHECKABLE]: 'info' };
/** The verdict's icon and its own sentence ("Past na transponeren met −5 halve tonen …"). */
export const verdictHtml = (p: Plausibility, text = p.text) => `<span class="bron-v" data-verdict="${esc(p.verdict)}">${icon(VERDICT_ICON[p.verdict])}</span> ${esc(text)}`;
/** Who made the chart: Chordonomicon is user-made, ChoCo comes from open collections; neither is official. */
export const madeBy = (c: Progression) => c.source === 'Chordonomicon' ? uiText('uiLiedjes.doorGebruikersGemaaktNietOfficieel') : uiText('uiLiedjes.uitEenOpenVerzamelingNiet');
/** "Gevonden bij Chordonomicon, maar past niet bij dit liedje (Abm; de akkoorden staan in D)". */
export const misfitText = (c: Progression, p: Plausibility) => `${uiText('uiLiedjes.gevondenBij')} ${c.source}${uiText('uiLiedjes.maarPastNietBijDit')}${p.own}${uiText('uiLiedjes.deAkkoordenStaanIn')} ${p.chartKey})`;
/** The match label after the structure check. */
const matchLabel = (c: Progression, p?: Plausibility) => matchText(p && p.match ? { ...c, match: p.match } : c).label;
const hitText = (h?: Hit) => h ? [h.title, h.artist, h.album, h.year, h.duration ? fmtClock(h.duration) : ''].filter(Boolean).join(' · ') : '';
function linkText(url: string) {
  const m = mediaOf(url);
  return (m?.kind === 'youtube' ? `${uiText('uiLiedjes.video')} ` : `${uiText('uiLiedjes.nummer')} `) + (m?.id || String(deezerID(url) || ''));
}
const viewURL = (s: Pick<Suggestion, 'slot' | 'value'>) => s.slot === 'musicbrainz' ? mbLink(s.value) : isLinkSlot(s.slot) || s.slot === 'cover' ? s.value : '';
/** Bekijk ↗, or for a Spotify track Spotify's own attribution: its icon and Openen in Spotify (O28). */
const viewLink = (slot: SlotId, view: string) => !view ? '' : slot === 'spotify' && spotifyItemURL(view) ? spotifyOpen(view, 'icon')
  : `<a class="small" target="_blank" rel="noopener noreferrer" href="${esc(view)}">${uiText('uiLiedjes.bekijk')}</a>`;

/** What a member picked in a slot's own search or by pasting. */
export interface Picked { slot: SlotId; value: string; isrc?: string; chart?: Progression; how: 'zoeken' | 'handmatig'; hit?: Hit; charts?: Progression[] }
interface SheetOptions {
  slot: SlotId; artist: string; title: string; status: LookupStatus | null; replacing?: boolean; off?: boolean;
  /** Extra links under the search, e.g. "Zoek karaoke op YouTube". */
  extra?: string;
  pick: (p: Picked) => void | Promise<void>; back: () => void; budget?: (left: number) => void;
  /** The chords search: the song's own Spotify link and chart ids rejected for this song. */
  spotify?: string; rejected?: () => Promise<Set<string>>; auto?: boolean;
  /** The open song's text, read here only, to check each chart against its key and chords. */
  body?: () => string;
  /** Turn a chart down for the whole band ("Niet deze"); '' when saved. */
  reject?: (id: string) => Promise<string>;
  /** When the chords search finds nothing: type them in the editor or build a loop. */
  none?: { type: () => void; loop: () => void };
}
/** One slot's own search: one service, once per tap, artist and title prefilled; pasting always works. */
export function searchSheet(el: HTMLElement, o: SheetOptions) {
  const name = slotName(o.slot), slot = SLOTS.find(s => s.id === o.slot)!;
  const q = encodeURIComponent([o.artist, o.title].filter(Boolean).join(' '));
  const st = o.status;
  const left = st?.youtube_remaining ?? 0;
  const why = !navigator.onLine ? uiText('uiLiedjes.offlinePlakEenLink') :
    o.slot === 'youtube' && !st?.youtube ? uiText('uiLiedjes.zoekenOpYouTubeStaatNiet') :
    o.slot === 'youtube' && left <= 0 ? uiText('uiLiedjes.youtubeZoekenIsOpVoor') :
    o.slot === 'spotify' && !st?.spotify ? uiText('uiLiedjes.zoekenViaSpotifyStaatNiet') :
    o.slot === 'deezer' && !st?.deezer ? uiText('uiLiedjes.zoekenViaDeezerStaatUit') : '';
  const searchable = (!!slot.service || o.slot === 'chords') && !o.off;
  const go = o.slot === 'youtube' ? `${uiText('uiLiedjes.zoekenOpYouTubeNog')} ${left} vandaag` : o.slot === 'chords' ? uiText('uiLiedjes.zoekenInDeAkkoordencatalogus2') : `${uiText('uiLiedjes.zoekenOp')} ` + name;
  const canPaste = o.slot !== 'chords';
  el.innerHTML = `<div class="bron-sheet" data-sheet="${o.slot}">
    <div class="row"><button type="button" class="sm" data-back>${uiText('uiLiedjes.bronnen')}</button><b>${esc(name)} ${o.replacing ? 'wijzigen' : 'koppelen'}</b></div>
    ${o.replacing ? `<p class="small">${uiText('uiLiedjes.deNieuweLinkKomtOp')}</p>` : ''}
    ${searchable ? `<form data-q class="row">
      <label>${uiText('firstbook.artist')}<input name="artist" value="${esc(o.artist)}" maxlength="160" autocomplete="off"></label>
      <label>${uiText('firstbook.title')}<input name="title" value="${esc(o.title)}" maxlength="160" required autocomplete="off"></label>
      <button class="pri" data-go ${why ? 'disabled' : ''}>${esc(go)}</button></form>
      ${why ? `<p class="small" data-why>${esc(why)}</p>` : `<p class="small">${o.slot === 'chords' ? uiText('uiLiedjes.zoektAlleenOpDezeServer') : `${uiText('uiLiedjes.stuurtAlleenArtiestEnTitel2')} ` + esc(name) + '.'}</p>`}` :
      o.slot === 'cover' ? `<p class="small">${uiText('uiLiedjes.deHoesKomtUitMusicBrainz')}</p>` : ''}
    ${o.slot === 'spotify' ? `<p class="bron-spattr" data-sp-attr hidden>${spotifyLogo()}</p>` : ''}
    <ul class="bron-hits" data-hits></ul>
    <div class="bron-none" data-none hidden></div>
    ${canPaste ? `<form data-paste class="row"><label>${uiText('uiLiedjes.plakEen')} ${o.slot === 'musicbrainz' ? 'MusicBrainz-opname' : o.slot === 'cover' ? 'hoeslink' : name + '-link'}<input name="url" type="url" maxlength="2048" autocomplete="off"></label><button class="sm">${uiText('invite.link')}</button></form>` : ''}
    ${SEARCH_TAB[o.slot] ? `<div class="row"><a target="_blank" rel="noopener noreferrer" href="${esc(SEARCH_TAB[o.slot](q))}">${uiText('uiLiedjes.zelfZoekenOp')} ${esc(name)} ${uiText('uiLiedjes.inEenNieuwTabblad')}</a>${o.extra || ''}</div>` : ''}
    <p class="small" role="status" data-msg></p></div>`;
  const msg = el.querySelector<HTMLElement>('[data-msg]')!, list = el.querySelector<HTMLElement>('[data-hits]')!, noneBox = el.querySelector<HTMLElement>('[data-none]')!;
  /** Nothing in the open datasets: say so plainly, say why, and offer the next step at once. */
  const none = (why: string) => {
    noneBox.hidden = false;
    noneBox.innerHTML = `<p><b>${uiText('uiLiedjes.geenAkkoordenInDeOpen')}</b></p>
      ${why ? `<p class="small" data-why-none>${esc(why)}</p>` : ''}
      <div class="row">${o.none ? `<button type="button" class="sm pri" data-none-act="type">${uiText('uiLiedjes.zelfAkkoordenTypen')}</button>
        <button type="button" class="sm" data-none-act="loop">${uiText('uiLiedjes.akkoordenloopBouwen')}</button>` : ''}
        <button type="button" class="sm" data-none-act="other">${uiText('uiLiedjes.andereVersieZoeken')}</button></div>`;
    noneBox.onclick = e => {
      const act = (e.target as Element).closest<HTMLElement>('[data-none-act]')?.dataset.noneAct;
      if (act === 'type') o.none?.type();
      else if (act === 'loop') o.none?.loop();
      else if (act === 'other') {
        // Another recording of the same song (live, a cover, the original) may be in the datasets.
        const t = form?.querySelector<HTMLInputElement>('[name=title]'), a = form?.querySelector<HTMLInputElement>('[name=artist]');
        msg.textContent = uiText('uiLiedjes.probeerDeOrigineleArtiestEen');
        (a?.value ? a : t)?.select(); (a?.value ? a : t)?.focus();
      }
    };
  };
  el.querySelector<HTMLElement>('[data-back]')!.onclick = () => o.back();
  let hits: { value: string; hit?: Hit; chart?: Progression; pl?: Plausibility }[] = [];
  let lastCharts: Progression[] = [], lastRejected = new Set<string>();
  const form = el.querySelector<HTMLFormElement>('[data-q]');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const go = form.querySelector<HTMLButtonElement>('[data-go]')!;
    if (go.disabled) return;
    const artist = form.querySelector<HTMLInputElement>('[name=artist]')!.value.trim(), title = form.querySelector<HTMLInputElement>('[name=title]')!.value.trim();
    if (!title) { msg.textContent = uiText('firstbook.titleNeed'); return }
    go.disabled = true; msg.textContent = uiText('uiLiedjes.zoeken'); list.replaceChildren(); noneBox.hidden = true;
    try {
      if (o.slot === 'chords') {
        // Every proven path: the own link, MusicBrainz and Spotify by title and artist, ChoCo by title.
        const r = await discover({ artist, title, ...(o.spotify ? { spotify: o.spotify } : {}), wide: true }, true) as Awaited<ReturnType<typeof discover>> & { chart_note?: string };
        const turned = await o.rejected?.() ?? new Set<string>();
        const no = (c: Progression) => turned.has(c.id) ? 1 : 0, body = o.body?.() ?? '';
        // Ranked: a rejected chart last, then by how well it fits the song's key and chords.
        hits = (r.charts || []).filter(c => progressionBody(c)).map(c => ({ value: c.id, chart: c, pl: plausibility(c, body) }))
          .sort((a, b) => no(a.chart) - no(b.chart) || VERDICT_RANK[a.pl.verdict] - VERDICT_RANK[b.pl.verdict] || b.pl.score - a.pl.score);
        lastCharts = hits.map(h => h.chart!); lastRejected = turned;
        msg.textContent = hits.length ? '' : (r.warnings || []).join(' ');
        if (!hits.length) none(r.chart_note || '');
      } else {
        const r = await api<{ results: Hit[]; warnings?: string[]; youtube_remaining?: number }>('POST', '/api/song-lookup', { service: slot.service, artist, title }, true);
        const results = r.ok && r.j ? r.j.results || [] : [];
        if (r.j?.youtube_remaining !== undefined) {
          o.budget?.(r.j.youtube_remaining);
          go.textContent = `${uiText('uiLiedjes.zoekenOpYouTubeNog')} ${r.j.youtube_remaining} vandaag`;
          if (r.j.youtube_remaining <= 0) { go.dataset.out = '1' }
        }
        hits = results.map(h => ({ value: hitValue(o.slot, h), hit: h })).filter(h => h.value);
        msg.textContent = !r.ok ? uiText('uiLiedjes.zoekenLukteNietControleerJe') : [...(r.j.warnings || []), hits.length ? '' : `${uiText('uiLiedjes.nietsGevondenBij')} ` + name + uiText('uiLiedjes.probeerEenKortereTitelOf')].filter(Boolean).join(' ');
      }
      list.innerHTML = hits.map((h, i) => {
        const pl = h.pl, gone = h.chart && lastRejected.has(h.chart.id);
        // A chart that fits under no shift is never shown as found: collapsed, with a way to look anyway.
        if (h.chart && pl?.verdict === MISMATCH && !gone) return `<li data-verdict="${MISMATCH}"><div><strong>${icon('x')} ${esc(misfitText(h.chart, pl))}</strong>
          <div class="small">${esc(madeBy(h.chart))} · ${esc(matchText(h.chart).how)} · ${esc(h.chart.license)}</div></div>
          <button type="button" class="sm" data-pick="${i}">${uiText('uiLiedjes.tochBekijken')}</button>${o.reject ? `<button type="button" class="sm" data-reject="${i}">${uiText('uiLiedjes.nietDeze')}</button>` : ''}</li>`;
        const m = h.chart && matchText(h.chart), key = h.chart && keyCheck(h.chart, '', lastCharts).key;
        const text = h.chart ? `${esc(h.chart.source)} · ${esc(h.chart.artist)} · ${esc(h.chart.title)}` : esc(h.hit!.title);
        const fit = h.chart && pl ? `<div class="small" data-fit>${verdictHtml(pl)}${pl.structure ? ' ' + esc(pl.structure) : ''}</div>` : '';
        const sub = h.chart ? `${gone ? `<b>${uiText('uiLiedjes.eerderAfgewezenVoorDitLiedje')}</b> · ` : ''}${esc(matchLabel(h.chart, pl))} · ${esc(m!.how)} · ${chartParts(h.chart).map(p => esc(partLabel(p))).join(', ')}${key ? ' · in ' + esc(key) + ' (geschat)' : ''} · ${esc(madeBy(h.chart))} · ${esc(h.chart.license)}` :
          esc([h.hit!.artist, h.hit!.album, h.hit!.year, h.hit!.duration ? fmtClock(h.hit!.duration) : ''].filter(Boolean).join(' · '));
        const view = viewURL({ slot: o.slot, value: h.value });
        return `<li${pl ? ` data-verdict="${esc(pl.verdict)}"` : ''}><div><strong>${text}</strong><div class="small">${sub}</div>${fit}</div>
          <button type="button" class="sm pri" data-pick="${i}">${o.slot === 'chords' ? uiText('uiLiedjes.voorbeeldBekijken') : uiText('invite.link')}</button>
          ${viewLink(o.slot, view)}</li>`;
      }).join('');
      // Spotify's results are Spotify's content: its logo above them (O28).
      const attr = el.querySelector<HTMLElement>('[data-sp-attr]');
      if (attr) attr.hidden = !hits.length;
    } finally { go.disabled = !!go.dataset.out }
  };
  list.onclick = async e => {
    const no = (e.target as Element).closest<HTMLButtonElement>('[data-reject]');
    if (no && o.reject) {
      const h = hits[+no.dataset.reject!];
      if (!h?.chart) return;
      no.disabled = true;
      const err = await o.reject(h.chart.id);
      if (err) { no.disabled = false; msg.textContent = err; return }
      lastRejected.add(h.chart.id);
      no.closest('li')?.remove();
      msg.textContent = uiText('uiLiedjes.ditSchemaKomtVoorNiemand');
      return;
    }
    const b = (e.target as Element).closest<HTMLElement>('[data-pick]');
    if (!b) return;
    const h = hits[+b.dataset.pick!];
    if (h) void o.pick({ slot: o.slot, value: h.value, isrc: isrcOf(h.hit?.isrc) || undefined, chart: h.chart, how: 'zoeken', hit: h.hit, charts: lastCharts });
  };
  const paste = el.querySelector<HTMLFormElement>('[data-paste]');
  if (paste) paste.onsubmit = e => {
    e.preventDefault();
    const raw = paste.querySelector<HTMLInputElement>('input')!.value, value = pasted(o.slot, raw);
    if (!value) { msg.textContent = o.slot === 'musicbrainz' ? 'Plak een link naar een opname op musicbrainz.org.' : o.slot === 'cover' ? uiText('uiLiedjes.plakEenLinkUitHet') : `${uiText('uiLiedjes.plakEen')} ` + name + '-link die begint met https://'; return }
    void o.pick({ slot: o.slot, value, how: 'handmatig' });
  };
  (form?.querySelector<HTMLButtonElement>('[data-go]:not(:disabled)') ?? el.querySelector<HTMLInputElement>('[data-paste] input') ?? el.querySelector<HTMLElement>('[data-back]'))?.focus();
  if (o.auto && form) form.requestSubmit();
}

/** The text changes for taking a suggestion or a pick. The ISRC of a track comes along when the song has none. */
function changesFor(p: { slot: SlotId; value: string; isrc?: string; chart?: Progression }, song: Song, replace?: string): Change[] {
  const out: Change[] = [];
  if (isLinkSlot(p.slot)) out.push({ slot: p.slot, url: p.value, ...(replace ? { replace } : {}) });
  else if (p.slot === 'musicbrainz') out.push({ slot: 'musicbrainz', mbid: p.value, isrc: p.isrc });
  else if (p.slot === 'cover') out.push({ slot: 'cover', url: p.value });
  else if (p.slot === 'chords' && p.chart) out.push({ slot: 'chords', chart: progressionBody(p.chart) });
  if (p.isrc && p.slot !== 'musicbrainz' && !isrcOf(song.meta.isrc)) out.push({ slot: 'musicbrainz', isrc: p.isrc });
  return out;
}
const apply = (body: string, changes: Change[]) => changes.reduce(applySource, body);

const stateText = (v: SlotView) => v.state === 'linked' ? 'Gekoppeld' : v.state === 'empty' ? uiText('uiLiedjes.nietGekoppeld') : v.state === 'removed' ? 'Weggehaald' :
  [uiText('firstday.proposal'), v.suggestion!.match, viaText(v.suggestion!.via)].filter(Boolean).join(' · ');
function suggestionText(s: Suggestion) {
  if (s.chart) return `${esc(s.chart.source)} · ${esc(matchText(s.chart).how)} · ${s.chart.chords.slice(0, 8).map(esc).join(' ')}${s.chart.chords.length > 8 ? ' …' : ''} · ${esc(madeBy(s.chart))} · ${esc(s.chart.license)}`;
  if (s.slot === 'musicbrainz') return esc(hitText(s.hit));
  if (s.slot === 'cover') return esc(['Hoes', s.hit?.album].filter(Boolean).join(' · '));
  return esc(hitText(s.hit) || linkText(s.value));
}

/** What the song view gives the card. */
export interface SourcesHost {
  /** Dismissals ("Niet deze") are kept per song and version on this device. */
  key: string;
  body(): string;
  /** '' when the member may change the song now, else why not. */
  readonly(): string;
  /** Saves one revision with this change and label; '' when saved, else a message. */
  commit(change: (body: string) => string, label: string): Promise<string>;
  /** Chords into the whole text (J11 row 16): tried in the song first (Proberen), saved for the band only on Toepassen. True when the trial opened. */
  tryText?(change: (body: string) => string, what: string, label: string): Promise<boolean>;
  revisions(): Promise<RevLabel[]>;
  /** Lyrics and chords: the editor's Aanvullen proposal with both source cards (LRCLIB is not a slot). */
  importText(): void;
  /** A catalogue chart reviewed section by section in the editor's proposal (Akkoorden uit de catalogus). */
  reviewChart?(chart: Progression): void;
  /** "Zoek karaoke op YouTube ↗" for the YouTube slot, or ''. */
  karaoke(): string;
  /** Chart ids the band turned down for this song (shared by every member), or null offline. */
  rejections(): Promise<string[] | null>;
  /** Turn a chart down for the whole band, or take that back; '' when saved. */
  reject(chart: string, on: boolean): Promise<string>;
  /** Close the card and put the cursor in the editor at the song's first section. */
  typeChords(): void;
}

/** The Bronnen card for an open band song: Koppelen inside the one Bronnen panel (into), or alone in the inspector. */
export function openSources(host: SourcesHost, into?: HTMLElement) {
  style();
  let shut = false, suggestions: Suggestion[] = [], warnings: string[] = [], status: LookupStatus | null = null, revs: RevLabel[] = [];
  let note = '', working = false, sheet: { slot: SlotId; replace?: string; auto?: boolean } | null = null;
  /** moved: shown transposed to the song (the default when that is what fits); power: as power chords. */
  let preview: { chart: Progression; others: Progression[]; moved?: boolean; power?: boolean } | null = null;
  const b = into ?? inspector(uiText('songs.sources'), () => { shut = true });
  const closed = () => shut || !b.isConnected;
  const dkey = 'akkoord.bronnen.niet.' + host.key;
  /** Charts the band turned down for this song: on the server, the same for every member. */
  let band = new Set<string>();
  const dismissed = () => new Set([...load<string[]>(dkey, []), ...[...band].map(id => 'chords|' + id)]);
  const when = (t: number) => new Date(t * (t < 1e12 ? 1000 : 1)).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  function draw() {
    // An open search keeps its results: a late lookup never redraws it.
    if (closed() || sheet || preview || loop) return;
    const song = parseSong(host.body()), off = noLookup(song), ro = host.readonly();
    const slots = slotsOf(song, off ? [] : suggestions, dismissed());
    // Chords always go through their preview, never with the other sources at once.
    const sure = slots.filter(v => v.state === 'suggested' && v.suggestion!.match === 'zeker' && v.id !== 'chords');
    const ids = cascadeIDs(song) && navigator.onLine;
    const dis = ro || working ? ' disabled' : '';
    const who = (v: SlotView) => { const w = linkedBy(revs, v.id); return w ? `<div class="small">${uiText('uiLiedjes.door')} ${esc(w.author || '?')} · ${esc(when(w.at))}${w.how ? ' · ' + esc(w.how) : ''}</div>` : '' };
    const slotHtml = (v: SlotView) => {
      let body = '', fit: Plausibility | null = null;
      if (v.state === 'linked') {
        if (isLinkSlot(v.id)) body = v.links.map(l => {
          const { url, label } = linkParts(l);
          return `<div class="bron-l"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(linkText(url))}${label ? ' · ' + esc(label) : ''} ↗</a>
            <button class="sm" data-act="unlink" data-slot="${v.id}" data-url="${esc(url)}"${dis}>${uiText('uiLiedjes.ontkoppelen')}</button></div>`;
        }).join('') + `<div class="row"><button class="sm" data-act="change" data-slot="${v.id}"${dis}>${uiText('set.change')}</button></div>`;
        else if (v.id === 'musicbrainz') body = `<div class="bron-l"><a href="${esc(mbLink(v.value))}" target="_blank" rel="noopener noreferrer">${uiText('firstcard.recording')} ${esc(v.value.slice(0, 8))}… ↗</a></div>
          <div class="row"><button class="sm" data-act="change" data-slot="musicbrainz"${dis}>${uiText('set.change')}</button><button class="sm" data-act="unlink" data-slot="musicbrainz"${dis}>${uiText('uiLiedjes.ontkoppelen')}</button></div>`;
        else if (v.id === 'cover') body = `<div class="bron-l"><a href="${esc(v.value)}" target="_blank" rel="noopener noreferrer">${uiText('uiLiedjes.hoes')}</a><button class="sm" data-act="unlink" data-slot="cover"${dis}>${uiText('uiLiedjes.ontkoppelen')}</button></div>`;
        else body = `<div class="small">${esc(v.value)} ${uiText('uiLiedjes.pasDeAkkoordenAanIn')}</div>
          <div class="row"><button class="sm" data-act="chart-other"${dis}>${uiText('uiLiedjes.anderResultaatZoeken')}</button><button class="sm" data-act="chart-wrong"${dis}>${uiText('uiLiedjes.kloptNiet')}</button><button class="sm" data-act="chart-unlink"${dis}>${uiText('uiLiedjes.ontkoppelen')}</button></div>`;
        body += who(v);
      } else if (v.state === 'removed') {
        const { source } = creditParts(v.value);
        body = `<div class="small" data-removed><b>${uiText('uiLiedjes.akkoordenVan')} ${esc(source || uiText('journeyAdmin.workerCatalogue'))} weggehaald.</b> ${uiText('uiLiedjes.deTekstHeeftGeenAkkoorden')}${esc(v.value)}).</div>
          <div class="row"><button class="sm pri" data-act="chart-again"${dis}>${uiText('uiLiedjes.opnieuwVoorstellen')}</button><button class="sm" data-act="chart-other"${dis}>${uiText('uiLiedjes.anderResultaatZoeken')}</button><button class="sm" data-act="chart-wrong"${dis}>${uiText('uiLiedjes.kloptNiet')}</button><button class="sm" data-act="chart-unlink"${dis}>${uiText('uiLiedjes.ontkoppelen')}</button></div>`;
      } else if (v.state === 'suggested' && v.suggestion!.chart && (fit = plausibility(v.suggestion!.chart, host.body())).verdict === MISMATCH) {
        // Found by the song's own track, but it fits under no shift: never a plain Voorstel.
        const c = v.suggestion!.chart!;
        body = `<div class="small" data-fit>${icon('x')} ${esc(misfitText(c, fit))}.</div><div class="small">${esc(madeBy(c))} · ${esc(c.license)}</div>
          <div class="row"><button class="sm" data-act="take" data-slot="chords"${dis}>${uiText('uiLiedjes.tochBekijken')}</button><button class="sm" data-act="dismiss" data-slot="chords"${dis}>${uiText('uiLiedjes.nietDeze')}</button>
          <button class="sm" data-act="search" data-slot="chords"${dis}>${uiText('uiLiedjes.zelfZoeken')}</button></div>`;
      } else if (v.state === 'suggested') {
        const s = v.suggestion!, view = viewURL(s);
        body = `${fit ? `<div class="small" data-fit>${verdictHtml(fit)}${fit.structure ? ' ' + esc(fit.structure) : ''}</div>` : ''}<div class="small">${suggestionText(s)}${view && v.id !== 'spotify' ? ` · <a target="_blank" rel="noopener noreferrer" href="${esc(view)}">${uiText('uiLiedjes.bekijk')}</a>` : ''}</div>${v.id === 'spotify' ? viewLink(v.id, view) : ''}
          <div class="row"><button class="sm pri" data-act="take" data-slot="${v.id}"${dis}>${v.id === 'chords' ? uiText('uiLiedjes.voorbeeldBekijken') : uiText('songKey.use')}</button>
          <button class="sm" data-act="dismiss" data-slot="${v.id}">${uiText('uiLiedjes.nietDeze')}</button>
          ${v.id !== 'cover' ? `<button class="sm" data-act="search" data-slot="${v.id}"${dis}>${uiText('uiLiedjes.zelfZoeken')}</button>` : ''}</div>`;
      } else {
        const can = !off || v.id !== 'chords';
        body = can ? `<div class="row"><button class="sm" data-act="search" data-slot="${v.id}"${dis}>${off || v.id === 'cover' ? 'Link plakken' : uiText('search.label')}</button></div>` : '';
      }
      const st = fit?.verdict === MISMATCH ? uiText('uiLiedjes.pastNiet') : fit ? stateText({ ...v, suggestion: { ...v.suggestion!, match: (fit.match || v.suggestion!.match) as Suggestion['match'] } }) : stateText(v);
      return `<section class="bron" data-slot="${v.id}" data-state="${v.state}"${fit ? ` data-verdict="${esc(fit.verdict)}"` : ''}><div class="bron-h"><b>${esc(v.name)}</b><span class="bron-st">${esc(st)}</span></div>${body}</section>`;
    };
    const budget = status?.youtube ? ` ${uiText('uiLiedjes.youtubeZoekenKostDagbudgetNog')} ${status.youtube_remaining} ${uiText('uiAgenda.van')} ${status.youtube_limit}.` : '';
    b.innerHTML = `<p class="small"><b>${esc(song.title || uiText('firstday.untitled'))}</b>${song.artist ? ' · ' + esc(song.artist) : ''}</p>
      ${ro ? `<p class="small" role="note">${esc(ro)}</p>` : ''}
      ${off ? `<div class="bron-own" data-own><b>${uiText('uiLiedjes.eigenNummerNietOpzoeken')}</b><div class="small">${uiText('uiLiedjes.akkoordZoektDitLiedjeBij')}</div>
        <div class="row"><button class="sm" data-act="own-off"${dis}>${uiText('uiLiedjes.tochOpzoeken')}</button></div></div>` : ''}
      ${slots.map(slotHtml).join('')}
      ${sure.length > 1 && !ro ? `<button class="pri" data-act="take-all"${dis}>${uiText('songs.all')} ${sure.length} zekere voorstellen overnemen</button>` : ''}
      <p class="small" role="status" data-msg>${esc([note, ...warnings].filter(Boolean).join(' '))}</p>
      ${!off && ids ? `<button class="sm" data-act="ids"${working ? ' disabled' : ''} data-tip="${uiAttribute('uiLiedjes.vraagtMusicBrainzDeezerEnSpotify')}">${uiText('uiLiedjes.andereDienstenZoekenOpCode')}</button>` : ''}
      ${off ? '' : `<p class="small">${uiText('uiLiedjes.bijOpenenKijktAkkoordAlleen')}${esc(budget)}</p>
      <div class="row"><button class="sm" data-act="own-on"${dis}>${uiText('uiLiedjes.eigenNummerNietOpzoeken')}</button></div>`}
      <div class="row"><button class="sm" data-act="text"${ro ? ' disabled' : ''}>${uiText('uiLiedjes.tekstOfAkkoordenZoeken')}</button></div>
      <p class="small">${uiText('uiLiedjes.tekstEnAkkoordenHaalJe')}</p>`;
  }
  function drawSheet() {
    const s = sheet!, song = parseSong(host.body());
    searchSheet(b, {
      slot: s.slot, artist: song.artist, title: song.title, status, replacing: !!s.replace, off: noLookup(song),
      spotify: cascadeIDs(song)?.spotify ? 'https://open.spotify.com/track/' + cascadeIDs(song)!.spotify : undefined,
      rejected: async () => { await bandReady; return rejected() }, auto: s.auto,
      body: () => host.body(), reject: id => reject(id),
      none: host.readonly() ? undefined : { type: () => host.typeChords(), loop: () => { sheet = null; loop = { verse: '', chorus: '' }; drawLoop() } },
      extra: s.slot === 'youtube' ? host.karaoke() : '',
      back: () => { sheet = null; draw() },
      budget: left => { if (status) status.youtube_remaining = left },
      pick: async p => {
        if (p.slot === 'chords' && p.chart) { sheet = null; preview = { chart: p.chart, others: p.charts || [] }; drawPreview(); return }
        const err = await save(changesFor(p, song, s.replace), sourceLabel([p.slot], s.replace ? 'gewijzigd' : 'gekoppeld', p.how));
        if (err) { const m = b.querySelector('[data-msg]'); if (m) m.textContent = err; return }
        sheet = null; if (into) into.scrollIntoView({ block: 'start' }); else b.scrollTop = 0; void cascade();
      },
    });
  }
  /** Chart ids the band turned down for this song ("Niet dit schema", "Klopt niet"), plus older ones kept on this device. */
  const rejected = () => new Set([...dismissed()].filter(k => k.startsWith('chords|')).map(k => k.slice(7)));
  /** Turn a chart down for the whole band, with an undo; '' when saved. */
  async function reject(id: string) {
    if (!id) return '';
    const err = await host.reject(id, true);
    if (err) return err;
    band.add(id);
    undoToast(uiText('uiLiedjes.schemaAfgewezenVoorDeHele'), async () => {
      const back = await host.reject(id, false);
      if (back) throw new Error(back);
      band.delete(id); draw();
    });
    return '';
  }
  /** The band's own chord loop: one for the verses, optionally one for the refreinen, through the same preview. */
  const LOOP_LABEL = 'Akkoordenloop in de tekst gezet';
  let loop: { verse: string; chorus: string } | null = null;
  function drawLoop() {
    const l = loop!, ro = host.readonly();
    const chords = (v: string) => v.trim().split(/[\s|,]+/).filter(Boolean);
    let placed: ReturnType<typeof placeLoop> | null = null, err = '';
    if (l.verse.trim()) try { placed = placeLoop(host.body(), chords(l.verse), chords(l.chorus)) } catch { err = uiText('uiLiedjes.dezeLoopHeeft') + ` ${uiText('uiLiedjes.bijvoorbeeldAmFCG')}` }
    b.innerHTML = `<div class="bron-sheet" data-loop>
      <div class="row"><button type="button" class="sm" data-lp="back">${uiText('uiLiedjes.bronnen')}</button><b>${uiText('uiLiedjes.akkoordenloopBouwen')}</b></div>
      <p class="small">${uiText('uiLiedjes.typDeAkkoordenDieSteeds')}</p>
      <form data-loop-form class="row">
        <label>${uiText('uiLiedjes.coupletEnDeRest')}<input name="verse" value="${esc(l.verse)}" maxlength="160" autocomplete="off" placeholder="Am F C G" required></label>
        <label>${uiText('uiLiedjes.refreinLeegDezelfde')}<input name="chorus" value="${esc(l.chorus)}" maxlength="160" autocomplete="off" placeholder="${uiAttribute('uiLiedjes.fGC')}"></label>
        <button class="sm">${uiText('uiLiedjes.voorbeeldBekijken')}</button></form>
      ${err ? `<p class="small bron-warn" data-loop-err>${esc(err)}</p>` : ''}
      ${placed ? `<ul class="bron-plan">${placed.plan.map(r => `<li data-row="${esc(r.section)}"><b>${esc(r.section)}</b><span>${r.part ? `← <span class="bron-ch">${r.part.chords.map(esc).join(' ')}</span> · ` : ''}${r.action === 'over' ? `${uiText('uiLiedjes.over')} ${r.lines} ${r.lines === 1 ? 'regel' : 'regels'}` : r.action === 'inserted' ? uiText('uiLiedjes.alsAkkoordregels') : r.action === 'kept' ? uiText('uiLiedjes.heeftAlAkkoordenBlijftStaan') : uiText('uiLiedjes.blijftLeeg')}</span></li>`).join('')}</ul>
      <details><summary>${uiText('uiLiedjes.tekstNaToevoegen')}</summary><pre class="bron-text">${esc(placed.body)}</pre></details>` : ''}
      ${ro ? `<p class="small" role="note">${esc(ro)}</p>` : ''}
      <div class="row"><button type="button" class="pri" data-lp="apply"${!placed || ro || working ? ' disabled' : ''}>${uiText('copy.toText')}</button></div>
      <p class="small" role="status" data-msg></p></div>`;
    const f = b.querySelector<HTMLFormElement>('[data-loop-form]')!;
    f.onsubmit = e => { e.preventDefault(); loop = { verse: f.querySelector<HTMLInputElement>('[name=verse]')!.value, chorus: f.querySelector<HTMLInputElement>('[name=chorus]')!.value }; drawLoop() };
    (placed ? b.querySelector<HTMLElement>('[data-lp=apply]') : f.querySelector<HTMLInputElement>('[name=verse]'))?.focus();
    b.onclick = async e => {
      const t = (e.target as Element).closest<HTMLButtonElement>('[data-lp]');
      if (!t || t.disabled) return;
      if (t.dataset.lp === 'back') { loop = null; restore(); draw(); return }
      t.disabled = true;
      const before = host.body(), v = chords(l.verse), c = chords(l.chorus);
      if (host.tryText) {
        if (await host.tryText(body => placeLoop(body, v, c).body, uiText('try.watLoop'), LOOP_LABEL)) { loop = null; restore(); return }
        t.disabled = false; return;
      }
      let after = '';
      const msg = await host.commit(body => (after = placeLoop(body, v, c).body), LOOP_LABEL);
      if (msg) { t.disabled = false; const m = b.querySelector('[data-msg]'); if (m) m.textContent = msg; return }
      revs = await host.revisions();
      loop = null; restore();
      note = uiText('uiLiedjes.akkoordenloopInDeTekstGezet');
      draw();
      undoToast(LOOP_LABEL, async () => {
        const back = await host.commit(body => body === after ? before : body, 'Akkoordenloop ongedaan gemaakt');
        if (back || host.body() !== before) throw new Error(back || 'changed');
        revs = await host.revisions(); note = 'Akkoordenloop weer weggehaald.'; draw();
      });
    };
  }
  /** The chart's preview: where each part goes, how sure the match is, the key check, then one explicit tap. */
  function drawPreview() {
    const pv = preview!, { chart: found, others } = pv, before = host.body();
    // The fit decides the default view: a chart that fits after a shift opens transposed to the song.
    const pl = plausibility(found, before), canMove = pl.shift !== 0 && (pl.verdict === 'getransponeerd' || pl.verdict === 'twijfelachtig');
    // A doubtful chart whose best shift clearly leads also opens transposed; its line says why it doubts.
    if (pv.moved === undefined) pv.moved = pl.verdict === 'getransponeerd' || (pl.verdict === 'twijfelachtig' && pl.lean);
    let chart = canMove && pv.moved ? transposeChart(found, pl.shift, songFlats(before)) : found;
    if (pl.power && pv.power) chart = powerChart(chart);
    let placed: ReturnType<typeof placeProgression>;
    try { placed = placeProgression(before, chart) } catch { preview = null; note = uiText('uiLiedjes.ditSchemaHeeft'); draw(); return }
    const m = matchText(pl.match ? { ...found, match: pl.match } : found), k = keyCheck(chart, before, others), ro = host.readonly();
    const fitLine = pl.verdict === UNCHECKABLE ? (k.warn ? `<p class="small bron-warn" data-keywarn>${esc(k.warn)}</p>` : k.key ? `<p class="small">${uiText('uiLiedjes.toonsoortVanHetSchema')} ${esc(k.key)} (geschat).</p>` : '') + `<p class="small" data-fit>${verdictHtml(pl)}</p>` :
      `<p class="small${pl.verdict === 'past' ? '' : ' bron-warn'}" data-fit>${verdictHtml(pl, pl.verdict === MISMATCH ? misfitText(found, pl) + '.' : pl.text)}</p>`;
    const toggles = [canMove ? `<button type="button" class="sm" data-pv="move" aria-pressed="${pv.moved ? 'true' : 'false'}">${pv.moved ? `${uiText('uiLiedjes.zoalsInHetSchema')}${esc(pl.chartKey)})` : `${uiText('uiLiedjes.omzettenNaar')} ${esc(pl.own)} (${pl.shift > 0 ? '+' : '−'}${Math.abs(pl.shift)})`}</button>` : '',
      pl.power ? `<button type="button" class="sm" data-pv="power" aria-pressed="${pv.power ? 'true' : 'false'}">${pv.power ? uiText('uiLiedjes.toonAlsGewoneAkkoorden') : uiText('uiLiedjes.toonAlsPowerchords')}</button>` : ''].filter(Boolean).join('');
    const what = (r: (typeof placed.plan)[number]) => r.action === 'over' ? `${uiText('uiLiedjes.over')} ${r.lines} ${r.lines === 1 ? 'regel' : 'regels'}` :
      r.action === 'inserted' ? uiText('uiLiedjes.alsAkkoordregels') : r.action === 'kept' ? uiText('uiLiedjes.heeftAlAkkoordenBlijftStaan') : uiText('uiLiedjes.geenDeelInDitSchema');
    b.innerHTML = `<div class="bron-sheet" data-preview="${esc(chart.id)}">
      <div class="row"><button type="button" class="sm" data-pv="back">${uiText('uiLiedjes.bronnen')}</button><b>${uiText('uiLiedjes.akkoordenVoorbeeld')}</b></div>
      <p class="small"><b>${esc(chart.source)}</b> · ${esc(chart.artist)} · ${esc(chart.title)} · ${esc(chart.license)}</p>
      <p class="small" data-match="${esc(pl.match || found.match || '')}"><b>${esc(m.label)}</b> ${esc(m.how)}${uiText('uiLiedjes.ditSchemaIs')} ${esc(madeBy(found))}${uiText('uiLiedjes.controleerHet')}</p>
      ${fitLine}${pl.structure ? `<p class="small bron-warn" data-structure>${esc(pl.structure)}</p>` : ''}
      ${toggles ? `<div class="row" data-toggles>${toggles}</div>` : ''}
      <ul class="bron-plan">${placed.plan.map(r => `<li data-row="${esc(r.section)}"><b>${esc(r.section)}</b><span>${r.part ? `← ${esc(partLabel(r.part))} · <span class="bron-ch">${r.part.chords.map(esc).join(' ')}</span> · ` : ''}${esc(what(r))}</span></li>`).join('')}</ul>
      ${placed.unused.length ? `<p class="small">${uiText('uiLiedjes.nietGeplaatst')} ${placed.unused.map(p => esc(partLabel(p)) + ' (' + p.chords.map(esc).join(' ') + ')').join(', ')}.</p>` : ''}
      <p class="small">${uiText('uiLiedjes.deAkkoordenStaanAlsVoorstel')}</p>
      <details><summary>${uiText('uiLiedjes.tekstNaToevoegen')}</summary><pre class="bron-text">${esc(placed.body)}</pre></details>
      ${ro ? `<p class="small" role="note">${esc(ro)}</p>` : ''}
      <div class="row"><button type="button" class="pri" data-pv="apply"${ro || working ? ' disabled' : ''}>${uiText('copy.toText')}</button>
        ${host.reviewChart && !ro ? `<button type="button" class="sm" data-pv="review" data-tip="${uiAttribute('uiLiedjes.inDeEditorPerSectie')}">${uiText('uiLiedjes.perSectieNakijken')}</button>` : ''}
        <button type="button" class="sm" data-pv="other">${uiText('uiLiedjes.anderResultaatZoeken')}</button><button type="button" class="sm" data-pv="no">${uiText('uiLiedjes.nietDitSchema')}</button></div>
      <p class="small" role="status" data-msg></p></div>`;
    b.querySelector<HTMLElement>('[data-pv=apply]')?.focus();
    b.onclick = async e => {
      const t = (e.target as Element).closest<HTMLButtonElement>('[data-pv]');
      if (!t || t.disabled) return;
      const act = t.dataset.pv;
      if (act === 'back') { preview = null; restore(); draw(); return }
      if (act === 'move') { pv.moved = !pv.moved; drawPreview(); return }
      if (act === 'power') { pv.power = !pv.power; drawPreview(); return }
      if (act === 'other') { preview = null; restore(); sheet = { slot: 'chords' }; drawSheet(); return }
      if (act === 'review') { host.reviewChart?.(found); return }
      if (act === 'no') {
        const err = await reject(found.id);
        if (err) { const msg = b.querySelector('[data-msg]'); if (msg) msg.textContent = err; return }
        preview = null; restore(); note = uiText('uiLiedjes.ditSchemaKomtVoorNiemand'); draw(); return;
      }
      t.disabled = true;
      const label = sourceLabel(['chords'], 'gekoppeld', chart.via);
      if (host.tryText) {
        if (await host.tryText(body => placeProgression(body, chart).body, uiText('try.watChords'), label)) { preview = null; restore(); return }
        t.disabled = false; return;
      }
      let after = '';
      const err = await host.commit(body => (after = placeProgression(body, chart).body), label);
      if (err) { t.disabled = false; const msg = b.querySelector('[data-msg]'); if (msg) msg.textContent = err; return }
      revs = await host.revisions();
      preview = null; restore();
      note = uiText('uiLiedjes.akkoordenInDeTekstGezet');
      draw();
      undoToast(uiText('uiLiedjes.akkoordenInDeTekstGezet2'), async () => {
        const back = await host.commit(body => body === after ? before : body, uiText('uiLiedjes.bronnenAkkoordenOngedaanGemaakt'));
        if (back || host.body() !== before) throw new Error(back || 'changed');
        revs = await host.revisions(); note = uiText('uiLiedjes.akkoordenWeerWeggehaald'); draw();
      });
    };
  }
  let restore = () => {};
  async function save(changes: Change[], label: string) {
    if (!changes.length) return '';
    working = true; draw();
    const before = host.body();
    let after = '';
    const err = await host.commit(body => (after = apply(body, changes)), label);
    if (!err) revs = await host.revisions();
    working = false;
    note = err || label.replace(/^Bronnen: /, '') + '.';
    draw();
    // Linking or unlinking changes what everyone plays along with: one tap back (J11 row 25).
    if (!err && after && after !== before) undoToast(uiText('bandEdit.forBand', { what: label.replace(/^Bronnen: /, '') }), async () => {
      const back = await host.commit(body => body === after ? before : body, uiText('copy.undone', { label }));
      if (back || host.body() !== before) throw new Error(back || 'changed');
      revs = await host.revisions(); note = uiText('setlist.undone'); draw();
    });
    return err;
  }
  /** On opening: only this server's own catalogue index, by the song's Spotify track. */
  async function local() {
    const ids = cascadeIDs(parseSong(host.body()));
    if (!ids?.spotify || closed()) return;
    const r = await discover({ spotify: 'https://open.spotify.com/track/' + ids.spotify }, true);
    if (closed()) return;
    suggestions = localSuggestions(r.results, r.charts || [], ids.spotify);
    draw();
  }
  /** At the music services, by id only: after the member's tap or a confirmed link. */
  async function cascade() {
    const ids = cascadeIDs(parseSong(host.body()));
    draw();
    if (!ids || !navigator.onLine || closed()) return;
    const before = note;
    note = uiText('uiLiedjes.andereDienstenOpzoekenMetDe'); draw();
    const r = await discover({ ids });
    if (closed()) return;
    const found = suggestionsOf(r.results, r.charts || []);
    // Keep what the own index found for a service the lookup did not answer.
    suggestions = [...found, ...suggestions.filter(o => !found.some(f => f.slot === o.slot))];
    warnings = r.warnings || [];
    note = before;
    draw();
  }
  b.onclick = async e => {
    const t = (e.target as Element).closest<HTMLButtonElement>('[data-act]');
    if (!t || t.disabled) return;
    const act = t.dataset.act!, slot = t.dataset.slot as SlotId, song = parseSong(host.body());
    const v = slotsOf(song, suggestions, dismissed()).find(x => x.id === slot);
    if (act === 'text') { host.importText(); return }
    if (act === 'ids') { void cascade(); return }
    if (act === 'dismiss' && v?.suggestion) {
      // A chart is turned down for the whole band; other suggestions only on this device.
      if (slot === 'chords') { const err = await reject(v.suggestion.value); note = err || uiText('uiLiedjes.ditSchemaKomtVoorNiemand') }
      else store(dkey, [...load<string[]>(dkey, []), dismissKey(v.suggestion)].slice(-200));
      draw(); return;
    }
    if (act === 'search' || act === 'change') { sheet = { slot, replace: act === 'change' ? (v?.links[0] || v?.value) : undefined }; drawSheet(); return }
    if (act === 'take' && v?.suggestion?.chart) { preview = { chart: v.suggestion.chart, others: [] }; drawPreview(); return }
    if (act === 'chart-other') { sheet = { slot: 'chords', auto: true }; drawSheet(); return }
    if (act === 'chart-again') {
      const id = creditParts(slotsOf(song, []).find(x => x.id === 'chords')!.value).id;
      const same = suggestions.find(x => x.slot === 'chords' && x.value === id)?.chart;
      if (same && !rejected().has(id)) { preview = { chart: same, others: [] }; drawPreview() } else { sheet = { slot: 'chords', auto: true }; drawSheet() }
      return;
    }
    if (act === 'chart-unlink' || act === 'chart-wrong') {
      const view = slotsOf(song, []).find(x => x.id === 'chords')!;
      if (act === 'chart-wrong') {
        const err = await reject(creditParts(view.value).id);
        if (err) { note = err; draw(); return }
      }
      const err = await save([{ slot: 'chords', remove: true }], sourceLabel(['chords'], 'ontkoppeld'));
      if (!err) {
        note = (act === 'chart-wrong' ? `${uiText('uiLiedjes.ditSchemaKomtVoorNiemand')} ` : `${uiText('uiLiedjes.akkoordenOntkoppeld')} `) +
          (song.chords.length ? uiText('uiLiedjes.deAkkoordenZelfStaanNog') : '');
        draw();
      }
      return;
    }
    if (act === 'take' && v?.suggestion) {
      const s = v.suggestion;
      if (!(await save(changesFor(s, song), sourceLabel([slot], 'gekoppeld', s.via)))) void cascade();
      return;
    }
    if (act === 'take-all') {
      const sure = slotsOf(song, suggestions, dismissed()).filter(x => x.state === 'suggested' && x.suggestion!.match === 'zeker').map(x => x.suggestion!);
      const vias = new Set(sure.map(s => s.via));
      if (!(await save(sure.flatMap(s => changesFor(s, song)), sourceLabel(sure.map(s => s.slot), 'gekoppeld', vias.size === 1 ? [...vias][0] : undefined)))) void cascade();
      return;
    }
    if (act === 'unlink') {
      const change: Change = isLinkSlot(slot) ? { slot, remove: t.dataset.url! } : slot === 'musicbrainz' ? { slot, remove: true } : { slot: 'cover', remove: true };
      const err = await save([change], sourceLabel([slot], 'ontkoppeld'));
      if (!err) { note = slotName(slot) + ` ${uiText('uiLiedjes.ontkoppeldTerugzettenKanViaGeschiedenis')}`; draw() }
      return;
    }
    if (act === 'own-on' || act === 'own-off') {
      const on = act === 'own-on';
      const err = await save([{ slot: 'none', on }], on ? uiText('uiLiedjes.bronnenEigenNummerNietOpzoeken') : uiText('uiLiedjes.bronnenWeerOpzoeken'));
      if (!err && !on) void local();
    }
  };
  const main = b.onclick;
  restore = () => { b.onclick = main };
  draw();
  // The band's rejections first: a chord search waits for them, so a turned-down chart never shows as fine.
  const bandReady = host.rejections().then(no => { if (no) band = new Set(no) });
  void Promise.all([lookupStatus(), host.revisions(), bandReady]).then(([s, r]) => {
    status = s; revs = r;
    if (!closed()) void local();
  });
}

/**
 * The Bronnen slots in an import preview (a new song, or new text for an
 * existing one): the picked recording's own sources and the id lookup's
 * suggestions, ticked only when zeker. Each slot can still search its own
 * service. Returns the chosen changes for the save.
 */
export function draftSources(box: HTMLElement, o: { current?: Song; hit?: Hit; found?: { results: Hit[]; warnings?: string[] }; artist: string; title: string }) {
  style();
  box.replaceChildren(); box.hidden = true;
  const base = o.current ?? parseSong('');
  if (!o.hit) return () => [] as Change[];
  const picks = new Map<SlotId, { s: Suggestion; on: boolean }>();
  for (const s of [...pickedSuggestions(o.hit), ...suggestionsOf(o.found?.results || [])])
    if (s.slot !== 'chords' && !picks.has(s.slot)) picks.set(s.slot, { s, on: s.match === 'zeker' });
  let status: LookupStatus | null = null, statusAsked = false;
  const art = o.hit.art && /^data:image\/jpeg;base64,[\w+/=]+$/.test(o.hit.art) ? o.hit.art : '';
  function draw() {
    const slots = slotsOf(base, [...picks.values()].map(p => p.s)).filter(v => v.id !== 'chords');
    box.hidden = false;
    box.innerHTML = `<div class="bron-release">${art ? `<img alt="" width="58" height="58" src="${esc(art)}">` : ''}
      <div><strong>${esc(o.hit!.album || o.hit!.title)}</strong><div class="small">${esc([o.hit!.artist, o.hit!.year, o.hit!.source].filter(Boolean).join(' · '))}</div></div></div>
      ${slots.filter(v => v.state !== 'empty').map(v => {
        // One compact row per found source; the album line above already
        // names the recording, so the preview's save button stays in view.
        const p = v.state === 'suggested' ? picks.get(v.id) : undefined, view = p && viewURL(p.s);
        const what = p ? `<label title="${esc(suggestionText(p.s).replace(/<[^>]+>/g, ''))}"><input type="checkbox" name="source" value="${esc(p.s.value)}" data-slot="${v.id}"${p.on ? ' checked' : ''}> ${esc(stateText(v).replace(/^Voorstel/, uiText('songKey.use')))}</label>` : 'Gekoppeld';
        return `<section class="bron bron-c" data-slot="${v.id}" data-state="${v.state}"><b>${esc(v.name)}</b><span class="bron-st">${what}</span>
          ${viewLink(v.id, view || '')}
          ${p && v.id !== 'cover' ? `<button type="button" class="sm" data-find="${v.id}">${uiText('uiLiedjes.zelfZoeken')}</button>` : ''}</section>`;
      }).join('')}
      ${(() => { const open = slots.filter(v => v.state === 'empty' && v.id !== 'cover'); return open.length ? `<div class="bron-c small">${uiText('uiLiedjes.ookZoeken')} ${open.map(v => `<button type="button" class="sm" data-find="${v.id}">${esc(v.name)}</button>`).join(' ')}</div>` : '' })()}
      <p class="small">${o.found?.warnings?.length ? esc(o.found.warnings.join(' ')) + ' ' : ''}${uiText('uiLiedjes.aangevinktZekerViaCodesOp')}</p>`;
  }
  box.oninput = e => {
    const c = e.target as HTMLInputElement;
    const p = c.dataset.slot && picks.get(c.dataset.slot as SlotId);
    if (p) p.on = c.checked;
  };
  box.onclick = async e => {
    const t = (e.target as Element).closest<HTMLElement>('[data-find]');
    if (!t) return;
    if (!statusAsked) { statusAsked = true; status = await lookupStatus() }
    const slot = t.dataset.find as SlotId;
    searchSheet(box, {
      slot, artist: o.artist, title: o.title, status,
      back: draw,
      budget: left => { if (status) status.youtube_remaining = left },
      pick: p => {
        picks.set(slot, { s: { slot, value: p.value, isrc: p.isrc, match: 'zeker', via: p.how, hit: p.hit }, on: true });
        draw();
        box.dispatchEvent(new Event('change', { bubbles: true }));
      },
    });
  };
  draw();
  return () => [...picks.values()].filter(p => p.on).flatMap(p => changesFor(p.s, base));
}
