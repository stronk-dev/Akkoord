// The band page (DESIGN §6.6): Band → Bandpagina → Op de bandpagina (UX §4ad). A lid sets
// region, genres and links (plain links, never fetched or embedded), picks
// confirmed gigs for it, and may switch on the public page at /p/{slug} (off
// by default) with exactly what it shows. Takes: the editor lists only the
// takes on the page; "Take kiezen…" searches the band's published takes, and
// a take's own menu in Opnames puts it on or off the page (16 Dec). A take goes Openbaar only as the
// band's own work, with a warning that sung words are audible (askPublic,
// wherever it is switched on); everything is revocable at any time. Every
// member decides for themselves whether their name is on the public page.

import { api, copy, owner, esc, toast, tier, app } from './core.ts';
import { icon } from './icons.ts';
import { regionOptions, regionName, loadRegions } from './regions.ts';
import { avatarColor, initials } from './avatar.ts';

interface Links { spotify?: string; bandcamp?: string; youtube?: string; instagram?: string; website?: string }
interface PublicPage { on: boolean; slug?: string; bio: boolean; links: boolean; logo: boolean; gigs: boolean; takes: boolean; indexable: boolean }
interface Page { region: string; genres: string[]; links: Links; public: PublicPage }
interface Gig { event: number; day: string; part: string; start?: string; place?: string; shared: boolean; public: boolean }
interface Take { id: number; name: string; subtitle?: string; day: string; pinned: boolean; public: boolean; own_work: boolean }
interface Doc { page: Page; gigs: Gig[]; takes: Take[]; names: { member: number; name: string }[]; my_name: boolean; my_photo: boolean; has_avatar: boolean; public_allowed: boolean; public_refused: string; public_url?: string }

export const LINKS: [keyof Links, string, string][] = [
  ['spotify', 'Spotify', 'https://open.spotify.com/artist/…'], ['bandcamp', 'Bandcamp', 'https://jullieband.bandcamp.com'],
  ['youtube', 'YouTube', 'https://www.youtube.com/@…'], ['instagram', 'Instagram', 'https://www.instagram.com/…'], ['website', 'Website', 'https://…'],
];
const SHOW: [keyof PublicPage, string][] = [['bio', 'Over de band'], ['logo', 'Logo'], ['links', 'Links'], ['gigs', 'Optredens die openbaar zijn (met een .ics)'], ['takes', 'Takes die Openbaar zijn']];

/** A service's line icon (drawn here: Akkoord loads nothing from the service). */
const LINK_ICON: Record<keyof Links, string> = {
  spotify: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9.6c3-1 6.6-.7 9.1.8M8 12.7c2.5-.7 5.3-.4 7.4.8M8.6 15.6c2-.5 4.1-.3 5.7.6"/>',
  bandcamp: '<path d="M3 17.5 8.5 6.5h12.5l-5.5 11Z"/>',
  youtube: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9 5 3-5 3Z"/>',
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17 7h.01"/>',
  website: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.7 5.7 3.7 9s-1.2 6.3-3.7 9c-2.5-2.7-3.7-5.7-3.7-9S9.5 5.7 12 3Z"/>',
};

/** The band's links as pills with the service's icon. */
export function linkPills(links: Record<string, string | undefined> | undefined, id = '') {
  const l = LINKS.filter(([k]) => links?.[k]);
  return l.length ? `<p class="bppills"${id ? ` id="${id}"` : ''}>${l.map(([k, label]) => `<a href="${esc(links![k])}" target="_blank" rel="noopener nofollow" data-kind="${k}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${LINK_ICON[k]}</svg>${esc(label)}</a>`).join('')}</p>` : '';
}

/** Region and genres as chips. */
export const factChips = (items: string[], id = '') => items.length ? `<p class="bpchips"${id ? ` id="${id}"` : ''}>${items.map(x => `<span>${esc(x)}</span>`).join('')}</p>` : '';

/** Upcoming gigs as a timeline: a date block, the place and the time. */
export function gigTimeline(gigs: { day: string; part: string; start?: string; place?: string }[], id = '') {
  return `<ol class="bptl"${id ? ` id="${id}"` : ''}>${gigs.map(g => {
    const d = new Date(g.day + 'T12:00');
    const wd = d.toLocaleDateString('nl-NL', { weekday: 'short' }), mon = d.toLocaleDateString('nl-NL', { month: 'short' }).replace('.', '');
    return `<li><time datetime="${esc(g.day)}"><small>${esc(wd)}</small><b>${d.getDate()}</b><small>${esc(mon)}</small></time>
      <span class="grow"><b>${esc(g.place || 'Optreden')}</b><br><span class="small">${esc(day(g.day))} · ${esc(g.start || g.part)}</span></span></li>`;
  }).join('')}</ol>`;
}

/** Who plays: members who show their name on the band page, with their picture when they ticked it. */
export function faceList(names: { member: number; name: string; roles?: string[]; photo?: string }[], id = '') {
  return names.length ? `<ul class="bpfaces"${id ? ` id="${id}"` : ''}>${names.map(n => `<li data-member="${n.member}">${n.photo
    ? `<img class="av" src="${esc(n.photo)}" alt="" width="48" height="48" style="--s:48px" decoding="async" draggable="false">`
    : `<span class="av" aria-hidden="true" style="--s:48px;--av:${avatarColor(n.member)}">${esc(initials(n.name))}</span>`}
    <span><b>${esc(n.name)}</b>${n.roles?.length ? `<br><span class="small">${esc(n.roles.join(', '))}</span>` : ''}</span></li>`).join('')}</ul>` : '';
}

let doc: Doc | null = null;
let pageRead = 0;

const day = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

/** The band's region, genres and links as one line of HTML (the band header). */
export function pageFacts(p: Page | null) {
  if (!p) return '';
  const meta = [regionName(p.region), p.genres.join(', ')].filter(Boolean).join(' · ');
  const links = LINKS.filter(([k]) => p.links[k]).map(([k, label]) => `<a href="${esc(p.links[k])}" target="_blank" rel="noopener nofollow" data-band-link>${esc(label)}</a>`).join(' · ');
  return [meta && `<span class="small">${esc(meta)}</span>`, links && `<span class="small bplinks">${links}</span>`].filter(Boolean).join('<br>');
}

export async function showBandPage(el: HTMLElement) {
  const request = ++pageRead, who = owner();
  const [r] = await Promise.all([api<Doc>('GET', '/api/band/page', undefined, true), loadRegions()]);
  if (request !== pageRead || who !== owner() || !el.isConnected) return;
  if (!r.ok) { el.innerHTML = ''; doc = null; fillFacts(); fillState(); return }
  // A visibility toggle must not wipe a separate profile draft, including
  // edits made while the refresh was in flight. Never carry it across bands.
  const draft = el.querySelector<HTMLFormElement>('#bpForm');
  doc = r.j;
  draw(el);
  if (draft?.dataset.dirty && draft.dataset.owner === who && tier() === 'lid') {
    el.querySelector('#bpForm')?.replaceWith(draft);
  }
  fillFacts();
  fillState();
}

/** The line at the top of Band → Bandpagina: public at its address, or only for signed-in bands. */
export function fillState() {
  const slot = document.getElementById('bpState');
  if (!slot) return;
  const d = doc, on = !!d?.page.public.on && !!d.public_url;
  const h = !d ? '' : on
    ? `${icon('globe')} <span>Openbaar op <b>${esc(d.public_url!)}</b></span> · <a href="${esc(d.public_url!)}" target="_blank" rel="noopener" data-band-link>Bekijken</a> · <button type="button" class="sm" data-bp="copy">${icon('copy')} Link kopiëren</button>`
    : `${icon('lock')} <span>Alleen voor ingelogde bands op deze server.</span>`;
  if (slot.dataset.html !== h) { slot.dataset.html = h; slot.innerHTML = h }
  slot.hidden = !h;
  slot.dataset.on = String(on);
  slot.onclick = e => { if ((e.target as HTMLElement).closest('[data-bp=copy]')) void copyLink(slot) };
}

async function copyLink(el: HTMLElement) {
  if (!doc?.public_url) return;
  const link = location.origin + doc.public_url;
  if (await copy(link)) toast('Link naar de bandpagina gekopieerd.');
  else {
    const node = el.querySelector('#bpUrl .small, b');
    if (node) window.getSelection()?.selectAllChildren(node);
    toast('Kopieer de geselecteerde link.');
  }
}

/** The band header's slot: region, genres and links. */
export function fillFacts() {
  const slot = document.querySelector<HTMLElement>('#bHeadBox [data-slot="directory"]');
  if (!slot) return;
  const h = pageFacts(doc?.page ?? null);
  if (slot.dataset.html !== h) { slot.dataset.html = h; slot.innerHTML = h }
  slot.hidden = !h;
}

function draw(el: HTMLElement) {
  const d = doc!, p = d.page, lid = tier() === 'lid';
  const gigs = d.gigs.length ? `<ul class="bplist" id="bpGigs">${d.gigs.map(g => `<li data-gig="${g.event}"><span class="grow"><b>${esc(day(g.day))}</b> · ${esc(g.start || g.part)}${g.place ? `<br><span class="small">${esc(g.place)}</span>` : ''}</span>
      <label class="small"><input type="checkbox" data-bp="gshare"${g.shared ? ' checked' : ''}${lid ? '' : ' disabled'}> Op de bandpagina</label>
      <label class="small" data-tip="Iedereen ziet het, ook zonder account: op de openbare bandpagina en op de uitagenda van deze server (die noemt alleen de regio, niet de plaats)"><input type="checkbox" data-bp="gpub"${g.public ? ' checked' : ''}${lid ? '' : ' disabled'}> Openbaar</label></li>`).join('')}</ul>`
    : '<p class="small">Geen bevestigde optredens in de planner.</p>';
  const takes = (d.takes.length ? `<ul class="bplist" id="bpTakes">${d.takes.map(t => `<li data-take="${t.id}"><span class="grow"><b>${esc(t.name)}</b>${t.subtitle ? ` <span class="small">${esc(t.subtitle)}</span>` : ''}<br><span class="small">${esc(day(t.day))}</span></span>
      <span class="seg bpwho" role="group" aria-label="Wie kan hem afspelen">
        <button type="button" data-bp="tbands" class="${t.public ? '' : 'on'}" aria-pressed="${!t.public}"${lid ? '' : ' disabled'} data-tip="Andere bands op deze server (ingelogd) kunnen hem afspelen op jullie bandpagina">Alleen ingelogde bands</button>
        <button type="button" data-bp="tpub" class="${t.public ? 'on' : ''}" aria-pressed="${t.public}"${lid ? '' : ' disabled'} data-tip="Ook op de openbare bandpagina: iedereen met de link, zonder account">${icon('globe')} Openbaar</button></span>
      ${lid ? `<button type="button" class="sm" data-bp="tdel" aria-label="Van de bandpagina halen" data-tip="Van de bandpagina halen">${icon('x')}</button>` : ''}</li>`).join('')}</ul>`
    : `<p class="small" id="bpNoTakes">Nog geen takes op de bandpagina. Kies een gepubliceerde take, of zet er een op vanuit Opnames (het menu van de take).</p>`)
    + (lid ? `<div class="row bptakeadd"><button type="button" class="sm" data-bp="tpick">${icon('plus')} Take kiezen…</button></div>` : '');
  const pub = !d.public_allowed ? `<p class="small" id="bpOff">${icon('lock')} ${d.public_refused === 'plan' ? 'Jullie plan heeft geen openbare bandpagina.' : 'Openbare bandpagina’s staan op deze server uit.'}</p>`
    : `<label class="check"><input type="checkbox" id="bpOn"${p.public.on ? ' checked' : ''}${lid ? '' : ' disabled'}><span>Openbare bandpagina<span class="small">Voor mensen zonder account, op een eigen adres. Nooit teksten, akkoorden, setlijsten, of namen en foto's van leden (behalve wie dat zelf aanzet bij Wie spelen er).</span></span></label>
      ${p.public.on ? `<div id="bpUrl">${d.public_url ? `<a href="${esc(d.public_url)}" target="_blank" rel="noopener" data-band-link>${icon('eye')} Bandpagina bekijken</a>
        <button type="button" class="sm" data-bp="copy">${icon('copy')} Link kopiëren</button>
        <span class="small">${esc(location.origin + d.public_url)}</span>` : ''}</div>
      <fieldset class="bpshow"><legend class="small">Wat staat erop</legend>${SHOW.map(([k, l]) => `<label class="check"><input type="checkbox" data-show="${k}"${p.public[k] ? ' checked' : ''}${lid ? '' : ' disabled'}><span>${esc(l)}</span></label>`).join('')}
        <label class="check"><input type="checkbox" data-show="indexable"${p.public.indexable ? ' checked' : ''}${lid ? '' : ' disabled'}><span>Vindbaar voor zoekmachines<span class="small">Uit: de pagina vraagt zoekmachines hem over te slaan.</span></span></label></fieldset>` : ''}`;
  el.innerHTML = `<h3 id="opdebandpagina">${icon('globe')} Op de bandpagina</h3>
    <p class="small">Wat andere bands op deze server zien als jullie in de bandgids staan of een ruimte delen. ${lid ? '' : 'Alleen leden passen dit aan.'}</p>
    <form id="bpForm" data-owner="${owner()}" class="form">
      <div class="field-pair">
        <label class="field"><span>Regio</span><select name="region"${lid ? '' : ' disabled'}>${regionOptions(p.region)}</select></label>
        <label class="field"><span>Genres</span><input name="genres" maxlength="200" value="${esc(p.genres.join(', '))}" placeholder="bv. folk, americana"${lid ? '' : ' disabled'}></label>
      </div>
      ${LINKS.map(([k, label, ph]) => `<label class="field"><span>${label}</span><input name="${k}" type="url" maxlength="500" value="${esc(p.links[k] ?? '')}" placeholder="${esc(ph)}"${lid ? '' : ' disabled'}></label>`).join('')}
      <p class="small">Gewone links: Akkoord haalt er niets op en sluit niets in.</p>
      ${lid ? `<div class="actions"><button class="pri">${icon('check')} Bewaren</button></div>` : ''}
    </form>
    <h3>Optredens op de bandpagina</h3>${gigs}
    <h3>Takes op de bandpagina</h3>${takes}
    <h3 id="bpWho">${icon('users')} Wie spelen er</h3>
    <div id="bpMine"><label class="check"><input type="checkbox" id="bpName"${d.my_name ? ' checked' : ''}><span>Mijn naam${app.me ? ` (${esc(app.me.name)})` : ''} op de bandpagina<span class="small">Bij <i>Wie spelen er</i>, met je rollen: voor andere bands op deze server en op de openbare pagina als die aan staat. Alleen jij zet dit aan of uit.</span></span></label>
    <label class="check" id="bpPhotoRow"><input type="checkbox" id="bpPhoto"${d.my_name && d.my_photo ? ' checked' : ''}${d.my_name ? '' : ' disabled'}><span>Mijn foto erbij<span class="small">${!d.my_name ? 'Eerst je naam aanzetten.' : d.has_avatar ? 'Je foto uit deze band. Uit: je beginletters.' : 'Je hebt in deze band nog geen foto. <a href="/ik/profiel" id="bpPhotoSet">Foto kiezen of maken</a>; tot dan je beginletters.'}</span></span></label></div>
    <div class="bpPublic"><h3>${icon('globe')} Openbaar</h3>${pub}</div>`;
}

async function savePage(patch: Partial<Page> & { public?: PublicPage }) {
  const p = { ...doc!.page, ...patch };
  const r = await api('PUT', '/api/band/page', p);
  if (!r.ok) {
    toast(r.j?.link ? `Die ${r.j.link}-link klopt niet.` : r.status === 403 ? 'Openbare pagina’s mogen hier niet.' : 'Bewaren lukte niet.', 5000, 'shake');
    return false;
  }
  return true;
}

/** Switch the band's public page on (a lid, from the release dialog): the
 *  same PUT as the switch in Band → Bandpagina. Resolves the page's slug, or ''
 *  with a toast when it could not. */
export async function publicPageOn(): Promise<string> {
  const r = await api<Doc>('GET', '/api/band/page', undefined, true);
  if (!r.ok) { toast('Lukte niet. Probeer het onder Band, Profiel.', 5000, 'shake'); return '' }
  if (!r.j.public_allowed) { toast(r.j.public_refused === 'plan' ? 'Jullie plan heeft geen openbare bandpagina.' : 'Openbare bandpagina’s staan op deze server uit.', 5000, 'shake'); return '' }
  doc = r.j;
  if (!(await savePage({ public: { ...r.j.page.public, on: true } }))) return '';
  const again = await api<Doc>('GET', '/api/band/page', undefined, true);
  return again.ok ? again.j.page.public.slug || 'on' : 'on';
}

export function initBandPage(el: HTMLElement) {
  const reload = () => showBandPage(el);
  el.addEventListener('input', e => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('#bpForm');
    if (f) f.dataset.dirty = String(1 + Number(f.dataset.dirty || 0));
  });
  el.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    if (f.id !== 'bpForm') return;
    e.preventDefault();
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
    const stamp = f.dataset.dirty;
    const links: Links = {};
    for (const [k] of LINKS) links[k] = v(k);
    if (await savePage({ region: v('region'), genres: v('genres').split(',').map(x => x.trim()).filter(Boolean), links })) {
      if (f.dataset.dirty === stamp) delete f.dataset.dirty;
      toast('Bandpagina bewaard.', 3000, 'nod');
      reload();
    }
  });
  el.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement, d = doc;
    if (!d) return;
    if (t.id === 'bpName' || t.id === 'bpPhoto') {
      const photo = t.id === 'bpPhoto', body = photo ? { on: true, photo: t.checked } : { on: t.checked };
      const r = await api('PUT', '/api/band/page/name', body);
      if (!r.ok) { t.checked = !t.checked; toast('Lukte niet.'); return }
      toast(photo ? (t.checked ? 'Je foto staat bij je naam op de bandpagina.' : 'Je foto staat er niet meer bij.') : t.checked ? 'Je naam staat op de bandpagina.' : 'Je naam en foto staan er niet meer op.', 3000);
      reload();
      return;
    }
    if (t.id === 'bpOn' || t.dataset.show) {
      const switches = el.querySelectorAll<HTMLInputElement>('#bpOn,[data-show]');
      switches.forEach(input => input.disabled = true);
      const pub = { ...d.page.public };
      if (t.id === 'bpOn') pub.on = t.checked; else (pub as any)[t.dataset.show!] = t.checked;
      if (await savePage({ public: pub })) { if (t.id === 'bpOn') toast(t.checked ? 'De openbare bandpagina staat aan.' : 'De openbare bandpagina staat uit.', 4000, 'nod'); await reload() }
      else { t.checked = !t.checked; switches.forEach(input => input.disabled = false) }
      return;
    }
    const gig = t.closest<HTMLElement>('[data-gig]');
    if (gig && (t.dataset.bp === 'gshare' || t.dataset.bp === 'gpub')) {
      const other = gig.querySelector<HTMLInputElement>(t.dataset.bp === 'gshare' ? '[data-bp=gpub]' : '[data-bp=gshare]')!.checked;
      const shared = t.dataset.bp === 'gshare' ? t.checked : t.checked || other, pub = t.dataset.bp === 'gpub' ? t.checked : t.checked && other;
      const r = await api('PUT', `/api/band/page/gigs/${gig.dataset.gig}`, { shared, public: pub });
      if (!r.ok) toast('Lukte niet.', 4000, 'shake');
      reload();
      return;
    }
  });
  el.addEventListener('click', async e => {
    if ((e.target as HTMLElement).closest('[data-bp=copy]') && doc?.public_url) { await copyLink(el); return }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-bp=tpick],[data-bp=tbands],[data-bp=tpub],[data-bp=tdel]');
    if (!b || !doc || b.disabled) return;
    e.preventDefault();
    if (b.dataset.bp === 'tpick') { if (await pickTake(doc.takes.map(t => t.id))) reload(); return }
    const id = +b.closest<HTMLElement>('[data-take]')!.dataset.take!, t = doc.takes.find(x => x.id === id);
    if (!t) return;
    if (b.dataset.bp === 'tbands') { if (t.public && await markTake(id, 'bands')) reload(); return }
    if (b.dataset.bp === 'tpub') { if (!t.public && await markTake(id, 'public', t.name)) reload(); return }
    if (await markTake(id, '')) reload();
  });
}

/** Where a take stands on the band page: "" (not on it), "bands" (signed-in bands) or "public". */
export type PageMark = '' | 'bands' | 'public';

/** Puts a published take on the band page, makes it Openbaar (after askPublic) or takes it off. */
export async function markTake(id: number, to: PageMark, name = ''): Promise<boolean> {
  if (to === 'public' && !await askPublic(name)) return false;
  const body = to === 'public' ? { pinned: true, public: true, own_work: true } : to === 'bands' ? { pinned: true, public: false } : { pinned: false, public: false };
  const r = await api('PUT', `/api/band/page/takes/${id}`, body);
  if (!r.ok) { toast(r.status === 403 ? 'Alleen leden passen de bandpagina aan.' : 'Lukte niet.', 4000, 'shake'); return false }
  toast(to === 'public' ? 'Openbaar. Uitzetten kan altijd.' : to === 'bands' ? 'Op de bandpagina, voor ingelogde bands.' : 'Van de bandpagina gehaald. Een openbare link werkt niet meer.', 4000, to ? 'nod' : undefined);
  return true;
}

/** The Openbaar warning: sung words are audible, own work only. Resolves true once "Eigen werk" is ticked and confirmed. */
export function askPublic(name = ''): Promise<boolean> {
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dlg'; d.id = 'bpAsk'; d.setAttribute('aria-labelledby', 'bpAskT');
    d.innerHTML = `<form method="dialog"><h2 id="bpAskT">${icon('globe')}<span>${name ? `${esc(name)} openbaar maken` : 'Openbaar maken'}</span></h2>
      <p>${icon('warn')} <b>Openbaar</b> betekent: iedereen met de link kan deze take afspelen, ook zonder account. Gezongen woorden zijn te horen. Je kunt het altijd weer uitzetten.</p>
      <label class="check"><input type="checkbox" id="bpOwn"><span>Eigen werk / we mogen dit delen<span class="small">Geen cover zonder toestemming.</span></span></label>
      <div class="dlga"><button type="button" data-bp="pubno">Annuleren</button><button class="pri" data-bp="pubok">Openbaar maken</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    d.querySelector<HTMLButtonElement>('[data-bp=pubno]')!.onclick = () => end(false);
    d.querySelector('form')!.onsubmit = e => {
      e.preventDefault();
      if (!d.querySelector<HTMLInputElement>('#bpOwn')!.checked) { toast('Vink eerst aan dat het eigen werk is (of dat jullie het mogen delen).', 5000, 'shake'); return }
      end(true);
    };
    d.onclose = () => end(false);
    d.showModal();
    d.querySelector<HTMLInputElement>('#bpOwn')!.focus();
  });
}

/** "Take kiezen…": search the band's published takes (newest first) and put one on the page for signed-in bands. on: the takes already on it. */
export function pickTake(on: number[]): Promise<boolean> {
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dlg bppick'; d.id = 'bpPick'; d.setAttribute('aria-labelledby', 'bpPickT');
    d.innerHTML = `<form method="dialog"><h2 id="bpPickT">${icon('plus')}<span>Take kiezen</span></h2>
      <label class="dlgf"><span>Zoeken op naam, liedje of datum</span><input id="bpPickQ" type="search" maxlength="200" autocomplete="off" placeholder="bv. Lantaarn of december"></label>
      <ul class="bppicklist" id="bpPickList" aria-live="polite"></ul>
      <p class="small">Gekozen takes kunnen andere bands (ingelogd) afspelen op jullie bandpagina. Openbaar maken kan daarna.</p>
      <div class="dlga"><button type="button" data-bp="pickno">Sluiten</button></div></form>`;
    document.body.append(d);
    const q = d.querySelector<HTMLInputElement>('#bpPickQ')!, list = d.querySelector<HTMLElement>('#bpPickList')!;
    let done = false, seq = 0, timer = 0;
    const end = (v: boolean) => { if (done) return; done = true; clearTimeout(timer); if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    const search = async () => {
      const n = ++seq;
      const r = await api<Take[]>('GET', `/api/band/page/takes?limit=20&q=${encodeURIComponent(q.value.trim())}`, undefined, true);
      if (n !== seq || done) return;
      if (!r.ok) { list.innerHTML = '<li class="small">Zoeken lukte niet.</li>'; return }
      list.innerHTML = r.j.length ? r.j.map(t => {
        const has = on.includes(t.id) || t.pinned || t.public;
        return `<li><button type="button" data-pick="${t.id}"${has ? ' disabled aria-disabled="true"' : ''}><span class="grow"><b>${esc(t.name)}</b>${t.subtitle ? ` <span class="small">${esc(t.subtitle)}</span>` : ''}<br><span class="small">${esc(day(t.day))}</span></span>${has ? `<span class="small bpon">${icon('check')} Staat erop</span>` : icon('plus')}</button></li>`;
      }).join('') : `<li class="small">${q.value.trim() ? 'Geen gepubliceerde take gevonden.' : 'Nog geen gepubliceerde takes. Publiceer er een in Opnames.'}</li>`;
    };
    q.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(search, 150) });
    list.addEventListener('click', async e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pick]');
      if (!b || b.disabled) return;
      b.disabled = true;
      if (await markTake(+b.dataset.pick!, 'bands')) end(true); else b.disabled = false;
    });
    d.querySelector<HTMLButtonElement>('[data-bp=pickno]')!.onclick = () => end(false);
    d.querySelector('form')!.onsubmit = e => e.preventDefault();
    d.onclose = () => end(false);
    d.addEventListener('pointerdown', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) end(false) } });
    d.showModal();
    q.focus();
    void search();
  });
}
