// One person, several bands (docs/BANDS.md): the band chip in the top bar and
// its menu, switching (a full page load into /b/{slug}/…), starting a band,
// joining another one with a code, the read-only agenda over all bands,
// linking two accounts, and copying a song to another band of yours.

import { $, esc, api, app, band, ctxMenu, toast, mascot, account, setSetting, type CtxItem, type MyBand } from './core.ts';
import { icon } from './icons.ts';
import { codePath } from './links.ts';
import { clearOffline } from './offline.ts';
import { dropDrafts } from './songs.ts';
import { dropBandCollecties } from './grepen.ts';

const CSS = `
#bandBtn{display:flex;align-items:center;gap:6px;background:#ffffff14;border:1px solid #ffffff26;color:#f4ece4;border-radius:18px;padding:3px 10px 3px 4px;min-height:0;font-weight:600;font-size:13px;max-width:min(42vw,260px)}
#bandBtn:hover{background:#ffffff24}
#bandBtn .bn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#bandBtn .ic{width:14px;height:14px;flex:none;opacity:.8}
#bandBtn .bdot{min-width:16px;height:16px;border-radius:8px;background:var(--acc);color:#fff;font-size:10px;line-height:16px;text-align:center;padding:0 4px}
.bmark{--s:22px;width:var(--s);height:var(--s);border-radius:6px;flex:none;display:inline-grid;place-items:center;background:#6b645c;color:#fff;font-size:11px;font-weight:700;object-fit:cover}
.bandDlg{border:0;border-radius:14px;padding:0;max-width:min(92vw,440px);width:100%;background:var(--card);color:var(--ink);box-shadow:0 20px 60px #0006}
.bandDlg::backdrop{background:#0006}
.bandDlg form{display:grid;gap:10px;padding:18px}
.bandDlg h2{margin:0;font-size:18px;display:flex;gap:8px;align-items:center}
.bandDlg .row{justify-content:flex-end}
.bandDlg input{font-size:16px}
.agList{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.agList li{display:flex;gap:10px;align-items:center;padding:8px 10px;border-radius:10px;background:var(--card)}
.agList .agd{font-variant-numeric:tabular-nums;min-width:92px;font-weight:600}
.agList .agb{margin-left:auto;font-size:12px;padding:2px 8px;border-radius:10px;background:var(--line,#0001)}
.agList li.clash{outline:2px solid var(--acc)}
.agList .agw{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;min-width:0}
.agList .agst{font-size:11px;font-weight:700;border-radius:6px;padding:1px 6px;background:#2f9e44;color:#fff;flex:none}
.agList .agst.st-voorstel{background:transparent;color:var(--sup);outline:1.5px dashed var(--sup);outline-offset:-1.5px}
.agList .agst.st-optie{background-color:#b88a00;background-image:repeating-linear-gradient(135deg,transparent 0 4px,rgba(255,255,255,.3) 4px 7px)}
.agList .agst.st-geschrapt{background:var(--mut)}.agList li.st-geschrapt .agw{text-decoration:line-through;opacity:.65}
.agList .agclash{color:var(--acc);font-weight:600;font-size:12px;display:inline-flex;gap:3px;align-items:center}
.agList .agfx{color:var(--mut)}
.agHow .ic{vertical-align:-.2em}
@media (max-width:700px){.agList li{flex-wrap:wrap;gap:4px 8px}.agList .agd{min-width:0}.agList .agb{margin-left:0}}
.origin{font-size:12px;color:var(--mut)}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

export const bands = (): MyBand[] => app.me?.bands ?? [];
export const otherBands = () => bands().filter(b => b.slug !== band());
const mark = (b: MyBand, s = 22) => b.logo
  ? `<img class="bmark" src="/api/b/${esc(b.slug)}/band/logo?v=${b.logo}" alt="" style="--s:${s}px">`
  : `<span class="bmark" style="--s:${s}px" aria-hidden="true">${esc((b.name.trim()[0] ?? '?').toLocaleUpperCase('nl'))}</span>`;

/** Go to another band of mine: a fresh page, so nothing of this band stays in memory. */
export function switchTo(slug: string, path = '/liedjes') { location.assign('/b/' + slug + path) }

// ---------- the chip ----------
export function drawChip() {
  style();
  let el = document.getElementById('bandBtn');
  const me = app.me;
  if (!me || !band()) { el?.remove(); return }
  if (!el) {
    el = document.createElement('button');
    el.id = 'bandBtn'; el.setAttribute('aria-haspopup', 'menu');
    el.addEventListener('click', () => bandMenu(el!));
    $('logo').after(el);
  }
  const cur = { ...(bands().find(b => b.slug === band()) ?? { id: me.workspace.id, slug: band(), member: me.id, unread: 0 }), name: me.workspace.name };
  const elsewhere = otherBands().reduce((n, b) => n + b.unread, 0);
  el.innerHTML = `${mark(cur)}<span class="bn">${esc(cur.name)}</span>${elsewhere ? `<span class="bdot" aria-label="${elsewhere} ongelezen in je andere bands">${elsewhere}</span>` : ''}${icon('down')}`;
  el.setAttribute('aria-label', `Band: ${cur.name}${bands().length > 1 ? ` (een van je ${bands().length} bands)` : ''}. Menu`);
  el.dataset.tip = bands().length > 1 ? 'Wissel van band (Alt+1…9)' : 'Je band; hier begin je ook een nieuwe of sluit je je bij een andere aan';
}

export function bandMenu(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  const items: CtxItem[] = [{ label: 'Mijn bands' }];
  bands().forEach((b, i) => items.push({
    label: b.name, icon: b.slug === band() ? 'check' : 'users', on: b.slug === band(),
    hint: [b.unread ? `${b.unread} ongelezen` : '', i < 9 ? `Alt+${i + 1}` : ''].filter(Boolean).join(' · ') || undefined,
    run: () => { if (b.slug !== band()) switchTo(b.slug) },
  }));
  items.push('-',
    { label: 'Agenda van al je bands', icon: 'calendar', run: () => { history.pushState(null, '', '/ik/agenda'); dispatchEvent(new PopStateEvent('popstate')) } },
    { label: 'Bij een andere band aansluiten', icon: 'link', hint: 'Met een uitnodigingscode', run: joinOther },
    { label: 'Nieuwe band beginnen', icon: 'plus', run: newBand });
  ctxMenu(r.left, r.bottom + 6, items);
}

/** A small modal with one field. Resolves with the value, or null. */
export function askDialog(title: string, label: string, opts: { value?: string; ok?: string; note?: string; ic?: string; type?: string } = {}): Promise<string | null> {
  style();
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'bandDlg';
    d.innerHTML = `<form method="dialog"><h2>${opts.ic ? icon(opts.ic) : ''}${esc(title)}</h2>
      <label>${esc(label)}<input name="v" required maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(opts.value ?? '')}"${opts.type ? ` type="${opts.type}"` : ''}></label>
      ${opts.note ? `<p class="small">${opts.note}</p>` : ''}
      <div class="row"><button type="button" value="">Annuleren</button><button class="pri" value="ok">${esc(opts.ok ?? 'OK')}</button></div></form>`;
    document.body.append(d);
    // Settle at once (not on the dialog's close event, which a background tab may hold back).
    let done = false;
    const end = (v: string | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v) };
    const f = d.querySelector('form')!, inp = f.querySelector('input')!;
    f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => end(null);
    f.onsubmit = e => { e.preventDefault(); const v = inp.value.trim(); if (v) end(v) };
    d.onclose = () => end(null);
    d.showModal(); inp.focus(); inp.select();
  });
}

async function joinOther() {
  const v = await askDialog('Bij een andere band aansluiten', 'Uitnodigingscode of -link', { ic: 'link', ok: 'Verder',
    note: 'Je blijft lid van je huidige band(s). Vraag een bandlid van de andere band om een uitnodiging (Band → Leden).' });
  if (!v) return;
  const p = codePath(v);
  if (!p || !p.startsWith('/i/')) { toast('Dat is geen uitnodiging. Gebruik bij een code ook de bandnaam.', 6000, 'shake'); return }
  location.assign(p);
}

async function newBand() {
  const name = await askDialog('Nieuwe band beginnen', 'Naam van de band', { ic: 'plus', ok: 'Beginnen',
    note: `Je wordt het eerste lid, als ${esc(app.me?.name ?? '')}. Je andere bands blijven zoals ze zijn; daarna nodig je de rest uit.` });
  if (!name) return;
  const r = await api<{ slug: string }>('POST', '/api/bands', { name });
  if (!r.ok) { toast('Band beginnen lukte niet.', 5000, 'shake'); return }
  sessionStorage.setItem('akkoord.hello', `Welkom in ${name}! Nodig je bandleden uit onder Leden.`);
  switchTo(r.j.slug, '/band/leden');
}

/** This tab's band is not mine (any more): wipe what this device kept of it, go to another. */
export function bandGone(slug: string) {
  if (localStorage.getItem('akkoord.band') === slug) localStorage.removeItem('akkoord.band');
  clearOffline(slug);
  dropDrafts(slug);
  dropBandCollecties(slug);
  sessionStorage.setItem('akkoord.hello', 'Je bent geen lid (meer) van die band. Wat dit apparaat ervan bewaarde is gewist.');
  location.replace('/liedjes'); // bare: the server picks a band of mine (or none)
}

/** Shows a message left by the page before a band switch. */
export function hello() {
  const m = sessionStorage.getItem('akkoord.hello');
  if (m) { sessionStorage.removeItem('akkoord.hello'); toast(m, 7000, 'nod') }
}

// Alt+1…9: the n-th band.
addEventListener('keydown', e => {
  if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-9]$/.test(e.code)) return;
  const b = bands()[+e.code.slice(5) - 1];
  if (!b || (e.target as HTMLElement).closest?.('input,textarea,[contenteditable]')) return;
  e.preventDefault();
  if (b.slug !== band()) switchTo(b.slug);
});

// ---------- Ik → Agenda: all my bands, read only ----------
interface MyEvent { id: number; day: string; part: string; kind: string; start?: string; place?: string; band: string; slug: string; state?: string }
const STATE_NL: Record<string, string> = { voorstel: 'voorstel', optie: 'optie', bevestigd: 'bevestigd', geschrapt: 'geschrapt' };
/** What a booking does to your answer in your other bands (docs/BANDS.md §13). */
const autoEffect = (e: MyEvent) => e.state === 'optie' || e.state === 'bevestigd' ? (e.kind === 'optreden' && e.state === 'bevestigd' ? 'kan niet' : 'misschien') : '';
const PARTS: Record<string, string> = { ochtend: 'ochtend', middag: 'middag', avond: 'avond', dag: 'hele dag' };
export async function showAgenda(root: HTMLElement) {
  style();
  const from = new Date(), to = new Date(); to.setDate(to.getDate() + 90);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  root.innerHTML = `<h2>Mijn agenda</h2><p class="small">Wat er in al je bands gepland staat, de komende drie maanden. Alleen jij ziet dit overzicht; je bands zien elkaars agenda niet. Aanpassen doe je in de planner van die band.</p>
    <p class="small agHow">${icon('auto')} Een optie of een repetitie zet je in je andere bands automatisch op <i>misschien</i>, een bevestigd optreden op <i>kan niet</i>. Zij zien dan alleen <i>Bezet bij</i> en de bandnaam. Vrijgeven of schrappen haalt het weg; je kunt het daar altijd zelf overschrijven.</p><div id="agBody" class="small">Laden…</div>`;
  const r = await api<MyEvent[]>('GET', `/api/me/agenda?from=${iso(from)}&to=${iso(to)}`);
  const body = root.querySelector('#agBody')!;
  if (!r.ok) { body.textContent = 'Agenda laden lukte niet.'; return }
  if (!r.j.length) { body.textContent = 'Niets gepland.'; return }
  // A clash: something of another band on the same day part. A cancelled
  // event never clashes; a proposal clashes softly (nothing is held yet).
  const busy = new Map<string, Set<string>>();
  for (const e of r.j) if (e.state !== 'geschrapt') { const k = e.day + e.part; (busy.get(k) ?? busy.set(k, new Set()).get(k)!).add(e.slug) }
  body.outerHTML = `<ul class="agList">${r.j.map(e => {
    const others = [...(busy.get(e.day + e.part) ?? [])].filter(s => s !== e.slug);
    const clash = e.state !== 'geschrapt' && others.length > 0;
    const day = new Date(e.day + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
    const fx = autoEffect(e), st = e.state ?? 'bevestigd';
    return `<li class="st-${st}${clash ? ' clash' : ''}"${clash ? ' title="Op dit dagdeel staat ook iets bij een andere band"' : ''}><span class="agd">${esc(day)}</span><span class="agst st-${st}">${esc(STATE_NL[st] ?? st)}</span><span class="agw">${esc(e.kind)} · ${esc(e.start || PARTS[e.part] || e.part)}${e.place ? ' · ' + esc(e.place) : ''}
      ${clash ? `<span class="agclash">${icon('warn')} botst met ${esc(r.j.filter(o => others.includes(o.slug) && o.day === e.day && o.part === e.part && o.state !== 'geschrapt').map(o => o.band).filter((v, i, a) => a.indexOf(v) === i).join(', '))}</span>` : ''}
      ${fx ? `<span class="small agfx">elders: ${fx}</span>` : ''}</span>
      <a class="agb" href="/b/${esc(e.slug)}/planner/${e.day.slice(0, 7)}" data-band-link>${esc(e.band)}</a></li>`;
  }).join('')}</ul>`;
}

// ---------- Ik → Account: link two accounts ----------
export const linkHtml = () => `<h3 id="linkHead">Accounts koppelen</h3>
  <p class="small">Twee accounts die allebei van jou zijn (bijvoorbeeld omdat je met een ander apparaat bij een tweede band kwam)? Koppel ze: daarna log je één keer in en zie je al je bands. In een band waar je twee keer lid bent, worden de twee leden één.</p>
  <div class="row"><button data-b="linkMake">${icon('key')} Koppelcode maken</button><button data-b="linkUse" data-tip="Een koppelcode, of de 12 woorden van het andere account">${icon('link')} Code invullen</button></div>
  <div id="linkMsg" class="msgbox" role="status" hidden></div>`;

export async function linkClick(a: string) {
  const msg = $('linkMsg');
  if (a === 'linkMake') {
    const r = await api<{ code: string }>('POST', '/api/account/link-code');
    if (!r.ok) { toast('Koppelcode maken lukte niet.'); return }
    msg.hidden = false;
    msg.innerHTML = `<p>Vul deze code binnen 5 minuten in op een apparaat dat met je <b>andere</b> account is ingelogd (Ik → Account → Accounts koppelen). Dit account gaat daarin op.</p><p><code class="plate">${esc(r.j.code)}</code></p>`;
    return;
  }
  const v = await askDialog('Accounts koppelen', 'Koppelcode, of de 12 woorden van het andere account', { ic: 'link', ok: 'Koppelen',
    note: 'Het andere account gaat op in dit account: zijn bands, persoonlijke collecties en apparaten komen hierbij.' });
  if (!v) return;
  const words = v.trim().split(/[\s-]+/).length >= 12;
  const r = await api<{ bands: MyBand[]; merged: number }>('POST', '/api/account/link', words ? { phrase: v } : { code: v });
  if (!r.ok) { toast(r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : r.status === 400 ? 'Dat is dit account zelf.' : 'Code onbekend of verlopen.', 6000, 'shake'); return }
  if (app.me) app.me.bands = r.j.bands;
  drawChip();
  msg.hidden = false;
  msg.textContent = `Gekoppeld. Je bands: ${r.j.bands.map(b => b.name).join(', ')}.${r.j.merged ? ` ${r.j.merged} dubbel lid samengevoegd.` : ''}`;
  mascot('nod');
}

// ---------- songs: copy to another band of mine ----------
const RIGHTS = 'rightsSeen';
/** Shows the rights notice once per account (kept in the account's settings). */
async function rightsOnce(): Promise<boolean> {
  if ((account as any)[RIGHTS]) return true;
  style();
  const ok = await new Promise<boolean>(resolve => {
    const d = document.createElement('dialog');
    d.className = 'bandDlg';
    d.innerHTML = `<form method="dialog"><h2>${icon('warn')} Liedjes delen tussen bands</h2>
      <p>Een kopie gaat met tekst en akkoorden naar de andere band. Akkoord weet niet van wie een liedje is: <b>je bent zelf verantwoordelijk voor de rechten</b> op wat je deelt.</p>
      <div class="row"><button type="button">Annuleren</button><button class="pri" value="ok">Begrepen</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v) };
    d.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => end(false);
    d.querySelector('form')!.onsubmit = e => { e.preventDefault(); end(true) };
    d.onclose = () => end(false);
    d.showModal();
  });
  if (ok) setSetting(RIGHTS as any, true as any);
  return ok;
}
export { rightsOnce };

/** Menu items "Kopie naar <band>" for a band song. */
export function copyItems(songId: number): CtxItem[] {
  return otherBands().map(b => ({ label: `Kopie naar ${b.name}`, icon: 'copy', hint: 'Een eigen kopie met eigen geschiedenis', run: () => copySong(songId, b) }));
}
async function copySong(id: number, to: MyBand) {
  if (!(await rightsOnce())) return;
  const r = await api<{ song: { id: number }; slug: string }>('POST', `/api/songs/${id}/copy`, { to: to.slug });
  if (!r.ok) { toast('Kopiëren lukte niet.', 5000, 'shake'); return }
  toast(`Gekopieerd naar ${to.name}.`, 5000, 'nod');
}

/** "Gekopieerd uit X, 3 dec 2026" (at: unix seconds; display only, never a link to the original). */
export function originLine(origin?: string, at?: number) {
  if (!origin) return '';
  const d = at ? ', ' + new Date(at * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return `<div class="origin">${icon('copy')} Gekopieerd uit ${esc(origin)}${d}</div>`;
}
