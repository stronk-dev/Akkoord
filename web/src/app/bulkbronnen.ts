import { t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Bronnen aanvullen for many songs at once (docs/UX.md, Bronnen): from a
// setlist's Meer or the repertoire filter "Zonder bronnen". Opening the
// dialog asks no music service. The member's Start is the request: one song
// at a time, one request at a time, paced per service and stoppable. The
// review is the preview: zeker suggestions can be taken for all songs at
// once, waarschijnlijk ones per song; each song gets one source-only
// revision on the base it was read at. A song changed meanwhile is skipped
// and reported, never overwritten. YouTube stays on the song's own card.
import { formDialog, $, api, esc, full, app } from './core.ts';
import { icon } from './icons.ts';
import { spotifyOpen } from './spotifybrand.ts';
import { lookupStatus, type LookupStatus } from './bronnen.ts';
import { fmtClock, parseSong, type Song } from '../song/parse.ts';
import { slotsOf, slotName, viaText, type Suggestion } from '../song/slots.ts';
import {
  BULK_COLUMNS, BULK_SERVICES, bulkEdit, estimate, estimateText, lookUp, pacer, skipOf, withoutSources,
  type BulkColumn, type BulkService, type Found, type Skip,
} from '../song/bulksources.ts';

type State = 'wacht' | 'bezig' | 'klaar' | 'gestopt' | 'opgeslagen' | 'gewijzigd' | 'fout';
interface Row {
  id: number; rev: number; body: string; song: Song; skip: Skip; state: State;
  found?: Found; take: Set<string>; service?: string;
}

const CSS = `#bulkSources{color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:18px;width:min(1180px,96vw);padding:0;box-shadow:0 12px 60px #0004}
#bulkSources::backdrop{background:#15100c88}
#bulkSources fieldset{border:1px solid var(--line);border-radius:10px;display:flex;flex-wrap:wrap;gap:6px 16px;padding:8px 12px;margin:0}
#bulkSources fieldset label{display:flex;gap:6px;align-items:center}
#bulkSources .bs-off{opacity:.65}
.bs-grid{display:grid;gap:0}
.bs-row{display:grid;grid-template-columns:minmax(9em,1.3fr) repeat(4,minmax(0,1fr)) minmax(9em,1fr);gap:6px 10px;align-items:start;padding:8px 0;border-top:1px solid var(--line)}
.bs-row.bs-head{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);border-top:0;padding-top:0}
.bs-row>div{min-width:0;overflow-wrap:anywhere}
.bs-cell{display:grid;gap:2px;font-size:13.5px}
.bs-cell label{display:flex;gap:6px;align-items:center;font-weight:600}
.bs-cell[data-cell=linked],.bs-cell[data-cell=none],.bs-cell[data-cell=skip],.bs-cell[data-cell=off]{color:var(--mut)}
.bs-song b{display:block}
.bs-act{display:grid;gap:4px;justify-items:start}
.bs-foot{position:sticky;bottom:0;background:var(--bg);border-top:1px solid var(--line);padding:10px 0 2px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.bs-foot .sp{flex:1}
#bsRun{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#bsRun progress{flex:1 1 12em;min-width:0}
@media(max-width:760px){
  .bs-row{grid-template-columns:minmax(0,1fr);border:1px solid var(--line);border-radius:12px;padding:10px;margin-top:8px}
  .bs-row.bs-head{display:none}
  .bs-cell{grid-template-columns:7em minmax(0,1fr);align-items:baseline}
  .bs-cell::before{content:attr(data-name);font-size:12px;color:var(--mut)}
  .bs-cell>*{grid-column:2}
}`;

const SKIP: Record<Exclude<Skip, ''>, string> = uiTable(() => ({
  geen: uiText('uiLiedjes.eigenNummerNietOpzoekenBronnen'),
  titel: uiText('uiLiedjes.zonderTitelNietOpgezocht'),
  compleet: uiText('uiLiedjes.allesAlGekoppeld'),
}));
const SERVICE_NAME: Record<string, string> = uiTable(() => ({ ids: uiText('bulkbronnen.byCode'), musicbrainz: uiText('uiLiedjes.bijMusicBrainz'), deezer: uiText('uiLiedjes.bijDeezer'), spotify: uiText('uiLiedjes.bijSpotify') }));
const hitLine = (s: Suggestion) => {
  const h = s.hit;
  return h ? [h.title, h.artist, h.album, h.year, h.duration ? fmtClock(h.duration) : ''].filter(Boolean).join(' · ') : '';
};
const viewURL = (s: Suggestion) => s.slot === 'musicbrainz' ? 'https://musicbrainz.org/recording/' + s.value : s.value;

/** Open the bulk dialog for these songs (song or version ids, in order). */
export async function openBulkSources(o: { title: string; ids: number[]; onSaved?: () => void }) {
  if (!app.me || !full() || document.getElementById('bulkSources')) return;
  if (!document.getElementById('bulkCss')) document.head.insertAdjacentHTML('beforeend', `<style id="bulkCss">${CSS}</style>`);
  const ids = [...new Set(o.ids)].filter(id => id > 0);
  const { dialog, show: showForm } = formDialog('panel');
  dialog.id = 'bulkSources';
  dialog.setAttribute('aria-labelledby', 'bsTitle');
  dialog.innerHTML = `<div class="imWrap">
    <div class="row"><h2 id="bsTitle">${uiText('setlist.sources')}</h2><span class="sp"></span><button id="bsClose" aria-label="${uiAttribute('firstcard.close')}">×</button></div>
    <p class="small" id="bsWhat">${esc(o.title)} · ${ids.length} ${ids.length === 1 ? 'liedje' : 'liedjes'}</p>
    <div id="bsBody"><p class="small" role="status">${uiText('uiLiedjes.liedjesLaden')}</p></div></div>`;
  document.body.append(dialog);
  showForm({head:dialog.querySelector<HTMLElement>('.row')!});
  let rows: Row[] = [], status: LookupStatus | null = null, running = false, stop = false, note = '', started = false;
  const chosen = new Set<BulkService>();
  let saved = false;
  dialog.onclose = () => { stop = true; dialog.remove(); if (saved) o.onSaved?.() };
  $('bsClose').onclick = () => dialog.close();

  // Read every song once: its text and the revision a save builds on.
  const docs = new Map<number, { rev: number; body: string }>();
  for (let i = 0; i < ids.length; i += 6) {
    await Promise.all(ids.slice(i, i + 6).map(async id => {
      const r = await api<{ rev: number; body: string }>('GET', `/api/songs/${id}`, undefined, true);
      if (r.ok && r.j) docs.set(id, { rev: r.j.rev, body: r.j.body });
    }));
  }
  status = await lookupStatus();
  if (!dialog.isConnected) return;
  const available = (s: BulkService) => s === 'musicbrainz' ? !!status : s === 'deezer' ? !!status?.deezer : !!status?.spotify;
  for (const s of BULK_SERVICES) if (available(s)) chosen.add(s);
  const services = () => BULK_SERVICES.filter(s => chosen.has(s));
  rows = ids.filter(id => docs.has(id)).map(id => {
    const d = docs.get(id)!, song = parseSong(d.body);
    return { id, rev: d.rev, body: d.body, song, skip: skipOf(song, services()), state: 'wacht', take: new Set<string>() };
  });
  const missing = ids.length - rows.length;
  const reskip = () => { if (!started) for (const r of rows) r.skip = skipOf(r.song, services()) };
  const todo = () => rows.filter(r => !r.skip);

  const body = $('bsBody');
  function cell(r: Row, c: BulkColumn) {
    const name = slotName(c);
    const at = (kind: string, html: string) => `<div class="bs-cell" data-col="${c}" data-cell="${kind}" data-name="${esc(name)}">${html}</div>`;
    const view = slotsOf(r.song).find(v => v.id === c)!;
    if (view.state === 'linked') return at('linked', esc(uiText('uiOpnames.gekoppeld')));
    if (r.skip) return at('skip', '—');
    if (c === 'youtube') return at('off', `<span data-tip="${uiAttribute('uiLiedjes.youtubeZoekenKostDagbudgetZoek')}">${uiText('uiLiedjes.perLiedje')}</span>`);
    if (!chosen.has(c as BulkService)) return at('off', uiText('uiLiedjes.nietGezocht'));
    const s = r.found?.suggestions.find(x => x.slot === c);
    if (s) {
      const on = r.take.has(c), lock = running || r.state === 'gewijzigd';
      return at(s.match, `<label><input type="checkbox" data-take="${r.id}" data-slot="${c}"${on ? ' checked' : ''}${lock ? ' disabled' : ''}> ${s.match === 'zeker' ? uiText('bulkbronnen.sure') : uiText('bulkbronnen.likely')}</label>
        <span class="small">${esc([hitLine(s), viaText(s.via) || (s.via === 'zoeken' ? uiText('bulkbronnen.byTitle') : '')].filter(Boolean).join(' · '))}</span>
        ${c === 'spotify' && spotifyOpen(viewURL(s), 'icon') || `<a class="small" target="_blank" rel="noopener noreferrer" href="${esc(viewURL(s))}">${uiText('uiLiedjes.bekijk')}</a>`}`);
    }
    if (r.state === 'bezig') return at('wait', '…');
    if (r.state === 'wacht' || !r.found) return at('wait', r.state === 'gestopt' ? uiText('uiLiedjes.nietGezocht') : '·');
    return at('none', uiText('uiLiedjes.nietsGevonden'));
  }
  function rowState(r: Row) {
    if (r.skip) return SKIP[r.skip];
    switch (r.state) {
      case 'wacht': return started ? uiText('uiAgenda.wacht') : '';
      case 'bezig': return `${uiText('search.label')} ` + (SERVICE_NAME[r.service || ''] || '') + '…';
      case 'gestopt': return uiText('uiLiedjes.gestoptNietHelemaalGezocht');
      case 'opgeslagen': return uiText('uiLiedjes.opgeslagen');
      case 'gewijzigd': return uiText('uiLiedjes.gewijzigdOpenHetLiedje');
      case 'fout': return uiText('uiLiedjes.bewarenLukteNiet');
    }
    const n = r.found?.suggestions.length || 0;
    return n ? tn('bulkbronnen.suggestions', n) : !r.song.artist.trim() && !r.found?.searched.length ? uiText('uiLiedjes.zonderArtiestAlleenOpCode') : uiText('uiLiedjes.nietsGevonden');
  }
  function rowHtml(r: Row) {
    const canTake = !running && r.take.size > 0 && r.state !== 'gewijzigd';
    return `<div class="bs-row" data-song="${r.id}" data-state="${r.skip ? 'skip-' + r.skip : r.state}">
      <div class="bs-song"><b>${esc(r.song.title || uiText('firstday.untitled'))}</b><span class="small">${esc(r.song.artist)}</span></div>
      ${BULK_COLUMNS.map(c => cell(r, c)).join('')}
      <div class="bs-act"><span class="small" data-msg>${esc(rowState(r))}</span>
        ${canTake ? `<button class="sm" data-save="${r.id}">${uiText('uiLiedjes.overnemen')}${r.take.size})</button>` : ''}
        ${r.state === 'gewijzigd' ? `<a class="small" href="/liedjes/${r.id}" target="_blank" rel="noopener">${uiText('uiLiedjes.openHetLiedje')}</a>` : ''}</div></div>`;
  }
  const sure = () => rows.filter(r => r.state !== 'gewijzigd').flatMap(r => (r.found?.suggestions || []).filter(s => s.match === 'zeker'));
  function draw() {
    if (!dialog.isConnected) return;
    const focus = (document.activeElement as HTMLElement | null)?.dataset;
    const focusKey = focus?.take ? `[data-take="${focus.take}"][data-slot="${focus.slot}"]` : focus?.save ? `[data-save="${focus.save}"]` : focus && 'stop' in focus ? '[data-stop]' : '';
    const n = todo().length, done = todo().filter(r => r.state !== 'wacht' && r.state !== 'bezig').length;
    const skipped = rows.filter(r => r.skip === 'geen').length, complete = rows.filter(r => r.skip === 'compleet').length;
    const cur = todo().findIndex(r => r.state === 'bezig');
    const z = sure().length;
    const setup = !started ? `<fieldset><legend class="small">${uiText('uiLiedjes.diensten')}</legend>
        ${BULK_SERVICES.map(s => `<label class="${available(s) ? '' : 'bs-off'}"><input type="checkbox" data-service="${s}"${chosen.has(s) ? ' checked' : ''}${available(s) ? '' : ' disabled'}> ${slotName(s)}${available(s) ? '' : s === 'deezer' ? ` ${uiText('uiLiedjes.staatUitOpDezeServer')}` : s === 'spotify' ? ` ${uiText('uiLiedjes.nietIngesteldOpDezeServer')}` : ` ${uiText('uiLiedjes.geenVerbinding')}`}</label>`).join('')}
        <label class="bs-off"><input type="checkbox" disabled> ${uiText('uiLiedjes.youtubeKostDagbudgetPerLiedje')}</label></fieldset>
      <p class="small">${uiText('uiLiedjes.akkoordVraagtDeDienstenPas')}</p>
      <div class="row"><button class="pri" data-start${n && services().length ? '' : ' disabled'}>${uiText('uiLiedjes.start')} ${n} ${n === 1 ? 'liedje' : 'liedjes'} · ${estimateText(estimate(todo().map(r => r.song), services()))}</button></div>` : '';
    const run = started ? `<div id="bsRun" role="status">${running ? `<progress max="${n}" value="${done}"></progress><span>${uiText('uiLiedjes.liedje')} ${Math.max(cur, done) + 1} ${uiText('uiAgenda.van')} ${n}${cur >= 0 && todo()[cur].service ? ' · ' + esc(SERVICE_NAME[todo()[cur].service!]) : ''}</span><button class="sm" data-stop>${icon('x')} ${uiText('learn.stop')}</button>` :
      `<span>${stop ? 'Gestopt.' : uiText('uiLiedjes.klaarMetZoeken')} ${uiText('uiLiedjes.kijkDeVoorstellenNaZeker')}</span>`}</div>` : '';
    body.innerHTML = `${setup}${run}
      ${skipped || complete || missing ? `<p class="small">${[skipped ? `${skipped} eigen ${skipped === 1 ? 'nummer' : 'nummers'} ${uiText('uiLiedjes.overgeslagenBronnenGeen')}` : '', complete ? `${complete} ${uiText('uiLiedjes.alCompleet')}` : '', missing ? `${missing} ${uiText('uiLiedjes.nietTeOpenen')}` : ''].filter(Boolean).join(' · ')}.</p>` : ''}
      <div class="bs-grid" role="table" aria-label="${uiAttribute('uiLiedjes.bronnenPerLiedje')}">
        <div class="bs-row bs-head" role="row"><div>${uiText('uiLiedjes.liedje')}</div>${BULK_COLUMNS.map(c => `<div>${esc(slotName(c))}</div>`).join('')}<div></div></div>
        ${rows.map(rowHtml).join('')}</div>
      ${started ? `<div class="bs-foot"><button class="pri" data-take-all${z && !running ? '' : ' disabled'}>${uiText('uiLiedjes.alleZekereVoorstellenOvernemen')}${z})</button>
        <span class="small" data-note role="status">${esc(note)}</span><span class="sp"></span><span class="small" data-count>${done} ${uiText('uiAgenda.van')} ${n} ${uiText('uiLiedjes.klaar')}</span></div>` : ''}`;
    if (focusKey) body.querySelector<HTMLElement>(focusKey)?.focus();
  }

  async function start() {
    started = true; running = true; stop = false; note = '';
    const ask = pacer(async q => {
      const r = await api<{ results: Suggestion['hit'][]; warnings?: string[] }>('POST', '/api/song-lookup', q, true);
      return { ok: r.ok, status: r.status, results: (r.ok && r.j?.results || []) as NonNullable<Suggestion['hit']>[], warnings: r.j?.warnings };
    }, {
      sleep: ms => new Promise(res => setTimeout(res, ms)),
      now: () => performance.now(),
      stopped: () => stop || !dialog.isConnected,
      progress: s => { const r = rows.find(x => x.state === 'bezig'); if (r) { r.service = s; draw() } },
    });
    draw();
    for (const r of todo()) {
      if (stop || !dialog.isConnected) break;
      r.state = 'bezig'; draw();
      const f = await lookUp(r.song, services(), ask);
      r.found = f; r.service = '';
      r.state = f.stopped ? 'gestopt' : 'klaar';
      r.take = new Set(f.suggestions.filter(s => s.match === 'zeker').map(s => s.slot));
      draw();
    }
    for (const r of todo()) if (r.state === 'wacht') r.state = 'gestopt';
    running = false;
    const warn = [...new Set(rows.flatMap(r => r.found?.warnings || []))];
    note = warn.join(' ');
    draw();
  }

  /** One revision for one song with the suggestions taken, on the base it was read at. */
  async function save(r: Row, taken: Suggestion[]): Promise<'ok' | 'gewijzigd' | 'fout' | 'niets'> {
    const e = bulkEdit(r.body, r.song, taken);
    if (!e) return 'niets';
    const res = await api<{ rev: number; body: string }>('PUT', `/api/songs/${r.id}`, { body: e.body, base: r.rev, kind: 'text', label: e.label });
    if (res.ok && res.j) {
      saved = true;
      r.rev = res.j.rev; r.body = res.j.body; r.song = parseSong(r.body); r.state = 'opgeslagen';
      const slots = new Set(taken.map(s => s.slot));
      if (r.found) r.found.suggestions = r.found.suggestions.filter(s => !slots.has(s.slot));
      for (const s of slots) r.take.delete(s);
      return 'ok';
    }
    r.state = res.status === 409 ? 'gewijzigd' : 'fout';
    r.take.clear();
    return res.status === 409 ? 'gewijzigd' : 'fout';
  }
  function summary(out: string[]) {
    const n = (k: string) => out.filter(x => x === k).length;
    return [n('ok') ? `${n('ok')} ${n('ok') === 1 ? 'liedje' : 'liedjes'} opgeslagen` : '',
      n('gewijzigd') ? `${n('gewijzigd')} ${uiText('uiLiedjes.intussenGewijzigdEnOvergeslagenOpen')} ${n('gewijzigd') === 1 ? uiText('uiLiedjes.hetLiedje') : uiText('uiLiedjes.dieLiedjes')} ${uiText('uiLiedjes.enVulDaarAan')}` : '',
      n('fout') ? `${n('fout')} ${uiText('uiLiedjes.nietBewaardControleerJeVerbinding')}` : ''].filter(Boolean).join(' · ') + '.';
  }

  body.onchange = e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.service) {
      if (t.checked) chosen.add(t.dataset.service as BulkService); else chosen.delete(t.dataset.service as BulkService);
      reskip(); draw(); return;
    }
    if (t.dataset.take) {
      const r = rows.find(x => x.id === +t.dataset.take!);
      if (!r) return;
      if (t.checked) r.take.add(t.dataset.slot!); else r.take.delete(t.dataset.slot!);
      draw();
    }
  };
  body.onclick = async e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b || b.disabled) return;
    if (b.hasAttribute('data-start')) { void start(); return }
    if (b.hasAttribute('data-stop')) { stop = true; b.disabled = true; return }
    if (b.dataset.save) {
      const r = rows.find(x => x.id === +b.dataset.save!);
      if (!r) return;
      b.disabled = true;
      const out = await save(r, (r.found?.suggestions || []).filter(s => r.take.has(s.slot)));
      note = summary([out]); draw(); return;
    }
    if (b.hasAttribute('data-take-all')) {
      b.disabled = true; running = true; note = 'Bewaren…'; draw();
      const out: string[] = [];
      for (const r of rows) {
        if (r.state === 'gewijzigd') continue;
        const z = (r.found?.suggestions || []).filter(s => s.match === 'zeker');
        if (z.length) out.push(await save(r, z));
      }
      running = false; note = summary(out); draw();
    }
  };
  reskip();
  if (!status) note = uiText('uiLiedjes.geenVerbindingMetDeZoekdiensten');
  draw();
}

// ---------- the repertoire filter "Zonder bronnen" ----------
export const BARE_FILTER = 'bronnen';
export const bareChip = (filter: string) =>
  `<button class="sm${filter === BARE_FILTER ? ' on' : ''}" data-f="${BARE_FILTER}" aria-pressed="${filter === BARE_FILTER}" data-tip="${uiAttribute('uiLiedjes.liedjesZonderYouTubeSpotifyDeezer')}">${uiText('uiLiedjes.zonderBronnen')}</button>`;
const bare = new Map<string, boolean>();
let loading = false;
/**
 * The songs for the filter, or null when another filter is on. Texts load
 * on first use (keyed by revision); `redraw` runs once they are in.
 */
export function bareList<S extends { id: number; rev: number }>(filter: string, band: S[], redraw: () => void): S[] | null {
  if (filter !== BARE_FILTER) return null;
  const key = (s: S) => s.id + ':' + s.rev;
  const need = band.filter(s => !bare.has(key(s)));
  if (need.length && !loading) {
    loading = true;
    void (async () => {
      for (let i = 0; i < need.length; i += 6) await Promise.all(need.slice(i, i + 6).map(async s => {
        const r = await api<{ body: string }>('GET', `/api/songs/${s.id}`, undefined, true);
        if (r.ok && r.j) bare.set(key(s), withoutSources(parseSong(r.j.body)));
      }));
      loading = false;
      redraw();
    })();
  }
  return band.filter(s => bare.get(key(s)));
}
export const bareLoading = () => loading;
/** The button above the filtered list. */
export const bareBar = (n: number) => n ? `<p class="row bs-bar"><button class="sm pri" data-bulk-sources>${icon('link')} Bronnen aanvullen (${n})</button></p>` : '';
