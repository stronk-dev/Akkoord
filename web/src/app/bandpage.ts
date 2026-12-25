import { saveProblem } from './serverproblem.ts';
import { locale, t as uiText, tn, uiAttribute } from './i18n.ts';
import {mountChannelLive} from './scenelive.ts';
// The band page (DESIGN §6.6), edited in the page itself: Band → Bandpagina
// shows the page as visitors see it, block by block, with a pencil per block
// (UX §4ad). A lid sets the logo, the group photo, the bio, region, genres and
// links (plain links, never fetched or embedded), picks confirmed gigs and
// takes, and switches the public page at /p/{slug} on (off by default). Each
// block has its own Openbaar switch and each gig and take its own state;
// "Bekijken als" shows what signed-in bands or visitors without an account
// see. Takes: "Takes kiezen" searches the band's published takes, and a
// take's own menu in Opnames puts it on or off the page (16 Dec). A take goes
// Openbaar only as the band's own work, with a warning that sung words are
// audible (askPublic, wherever it is switched on); everything is revocable at
// any time. Every member decides for themselves whether their name (and
// photo) is on the page. "Vraag het de band" lets a visitor ask the band
// something; it lands in the channel Algemeen (publicquestion.go).
//
// Journey (a lid, monthly): Band → Bandpagina (2 taps from anywhere) shows
// the page. Bandprofiel (3) opens the fields in place, Bewaren (4) saves them.
// Laten weten opens the same audience choice as the planner.

import { formDialog, api, copy, owner, esc, toast, app, emit, clientId, bp, may, offTip } from './core.ts';
import { gigSheet } from './gigannounce.ts';
import { icon } from './icons.ts';
import { regionOptions, regionName, loadRegions } from './regions.ts';
import { avatarColor, initials } from './avatar.ts';
import { uploadPicture, TYPES } from './profile.ts';
import { takePhoto, captureInput, takeButton } from './camera.ts';

interface Links { spotify?: string; bandcamp?: string; youtube?: string; instagram?: string; website?: string }
interface PublicPage { on: boolean; slug?: string; bio: boolean; links: boolean; logo: boolean; gigs: boolean; takes: boolean; indexable: boolean; ask: boolean; follow?: boolean; photos: boolean }
interface Page { region: string; genres: string[]; links: Links; public: PublicPage }
interface Gig { audience?: string; event: number; day: string; part: string; start?: string; place?: string; shared: boolean; public: boolean }
interface Take { studio?:boolean; master?:boolean; song?: number; live?: boolean; duration?: number; id: number; name: string; subtitle?: string; day: string; pinned: boolean; public: boolean; own_work: boolean }
interface Name { member: number; name: string; roles?: string[]; photo?: number }
interface Doc {
  profile_rev: number; city: string;
  page: Page; gigs: Gig[]; takes: Take[]; names: Name[]; unshown: string[]; my_name: boolean; my_photo: boolean; has_avatar: boolean;
  band: { name: string; bio: string; logo?: number; photo?: number }; public_allowed: boolean; public_refused: string; public_url?: string; mail_follow?: boolean; mail_followers?: number;
}

/** The press kit (presskit.go): the picks, which parts have content, its link. */
type KitPart = 'bio' | 'photos' | 'tracks' | 'live' | 'plot' | 'contact';
/** The clip (W75): one short clip from a public release or an Openbaar take. */
interface KitClip { kind: 'release' | 'take' | 'replay'; id: number; title: string; day?: string; duration?: number; video?: boolean }
interface Kit {
  kit: Record<KitPart | 'on', boolean> & { contact_text: string; contact_at?: number; clip_kind: '' | KitClip['kind']; clip_id?: number; clip_start: number };
  has: { bio: boolean; photos: boolean; tracks: number; live: number; plot: boolean; ask: boolean }; url?: string;
  clips?: KitClip[]; clip_ok?: boolean;
}

export const LINKS: [keyof Links, string, string][] = [
  ['spotify', 'Spotify', 'https://open.spotify.com/artist/…'], ['bandcamp', 'Bandcamp', 'https://jullieband.bandcamp.com'],
  ['youtube', 'YouTube', 'https://www.youtube.com/@…'], ['instagram', 'Instagram', 'https://www.instagram.com/…'], ['website', 'Website', 'https://…'],
];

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

/** A gig's date block: weekday, day, month. */
function dateTile(day: string) {
  const d = new Date(day + 'T12:00');
  const wd = d.toLocaleDateString(locale(), { weekday: 'short' }), mon = d.toLocaleDateString(locale(), { month: 'short' }).replace('.', '');
  return `<time datetime="${esc(day)}"><small>${esc(wd)}</small><b>${d.getDate()}</b><small>${esc(mon)}</small></time>`;
}

/** Upcoming gigs as a timeline: a date block, the place and the time. */
export function gigTimeline(gigs: { day: string; part: string; start?: string; place?: string }[], id = '') {
  return `<ol class="bptl"${id ? ` id="${id}"` : ''}>${gigs.map(g => `<li>${dateTile(g.day)}
      <span class="grow"><b>${esc(g.place || uiText('firstsub.gig'))}</b><br><span class="small">${esc(day(g.day))} · ${esc(g.start || g.part)}</span></span></li>`).join('')}</ol>`;
}

/** Who plays: members who show their name on the band page, with their picture when they ticked it. */
export function faceList(names: { member: number; name: string; roles?: string[]; photo?: string }[], id = '') {
  return names.length ? `<ul class="bpfaces"${id ? ` id="${id}"` : ''}>${names.map(n => `<li data-member="${n.member}">${face(n)}
    <span><b>${esc(n.name)}</b>${n.roles?.length ? `<br><span class="small">${esc(n.roles.join(', '))}</span>` : ''}</span></li>`).join('')}</ul>` : '';
}

const face = (n: { member: number; name: string; photo?: string }) => n.photo
  ? `<img class="av" src="${esc(n.photo)}" alt="" width="48" height="48" style="--s:48px" decoding="async" draggable="false">`
  : `<span class="av" aria-hidden="true" style="--s:48px;--av:${avatarColor(n.member)}">${esc(initials(n.name))}</span>`;

let doc: Doc | null = null;
let kit: Kit | null = null;
let pageRead = 0;
/** Bekijken als: what signed-in bands see, or visitors without an account. */
let view: 'bands' | 'public' | '' = '';
/** The block whose fields are open in place: the hero (logo, photo, bio, region, genres) or the links. */
let editing: '' | 'hero' | 'links' = '';

const day = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const lid = () => may('beheer');
/** A switch's tip, with why it is locked for whoever is not a lid. */
const lidTip = (tip: string) => lid() ? tip : `${tip} ${uiText('uiBand.alleenLedenPassenDeBandpagina')}`;

/** The band's region, genres and links as one line of HTML (the band header). */
export function pageFacts(p: Page | null) {
  if (!p) return '';
  const meta = [regionName(p.region), p.genres.join(', ')].filter(Boolean).join(' · ');
  const links = LINKS.filter(([k]) => p.links[k]).map(([k, label]) => `<a href="${esc(p.links[k])}" target="_blank" rel="noopener nofollow" data-band-link>${esc(label)}</a>`).join(' · ');
  return [meta && `<span class="small">${esc(meta)}</span>`, links && `<span class="small bplinks">${links}</span>`].filter(Boolean).join('<br>');
}

const CSS = `
.bppicklist .grow{overflow-wrap:anywhere;white-space:normal}
.bped{display:grid;gap:12px;min-width:0}
.bpbar{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;padding:10px 14px;background:var(--card);border:1px solid var(--line);border-radius:14px}
.bpbar h3{margin:0 auto 0 0;display:flex;gap:6px;align-items:center;font-size:16px}.bpbar h3 .ic{width:18px;height:18px;color:var(--accent-text)}
.bpbar .seg button{min-height:36px;font-size:13px}
.bpbar>a{display:inline-flex;align-items:center;gap:6px;min-height:36px;font-weight:650;font-size:14px}
.bpview{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:12px;min-width:0}
.bpblk{position:relative;min-width:0;display:grid;gap:10px;align-content:start;padding:16px;background:var(--card);border:1px solid var(--line);border-radius:14px;scroll-margin-top:12px}
.bpblk.wide{grid-column:1/-1}
.bpbh{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;min-width:0}
.bpbh h4{margin:0 auto 0 0;font-size:16px}
.bpedit{display:inline-flex;align-items:center;gap:5px;min-height:32px;padding:0 11px;border-radius:16px;font-size:13px;font-weight:700;color:var(--accent-text);border:1px solid color-mix(in srgb,var(--acc) 35%,var(--line));background:color-mix(in srgb,var(--acc) 7%,var(--bg))}
.bpedit .ic{width:14px;height:14px}
.bpvis{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;min-height:32px}
.bpvis input{margin:0}
/* Hidden from the public page: the text stays readable (AA); the dashed edge and faded pictures say it is off. */
.bpblk.bpoff{border-style:dashed;border-color:var(--mut)}.bphero2.bpoff{outline:2px dashed #79928a;outline-offset:-2px}
.bpblk.bpoff>:not(.bpbh) :is(img,svg,video,canvas),.bpblk.bpoff>:is(img,svg,video,canvas){opacity:.45}
.bpview[data-view=public] .bpitemoff{outline:1px dashed var(--mut);outline-offset:2px;border-radius:6px}.bpview[data-view=public] .bpitemoff :is(img,svg,video,canvas){opacity:.45}
.bpstate{font-size:12px;font-weight:700;border-radius:12px;padding:2px 9px;white-space:nowrap}
.bpstate.pub{background:color-mix(in srgb,#2a9d6a 16%,var(--bg));color:#1d5149}.bpstate.bands{background:color-mix(in srgb,var(--mut) 14%,var(--bg))}
.bphero2{grid-column:1/-1;background:#152c29;color:#fff8e9;border:0;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:14px 18px}
.bphero2 .bpbh{grid-column:1/-1}.bphero2 .bpbh h4{color:#b6dfc8;font-size:13px;letter-spacing:.06em;text-transform:uppercase}
.bphero2 .bpedit{background:#ffffff14;color:#fff8e9;border-color:#79928a}
.bphero2 .bpvis{color:#e1e9e0}
.bphero2 h2{margin:0;font-size:clamp(26px,3.4vw,36px);letter-spacing:-.04em;line-height:1.05}
.bphero2 .bpchips span{background:transparent;color:#e1e9e0;border-color:#79928a}.bphero2 .bpchips span:first-child{background:transparent;color:#e1e9e0;border-color:#79928a}
.bphero2 .bbio{margin:0;white-space:pre-line;color:#e1e9e0}
.bphero2 .small{color:#c7d3cb}
.bpart{display:flex;gap:10px;align-items:flex-end}
.bpart .blogo{border-radius:18px;flex:none}
.bpphoto{width:min(220px,42vw);aspect-ratio:4/3;object-fit:cover;border-radius:14px;border:4px solid #fff8e9;transform:rotate(-2deg);box-shadow:0 8px 18px #0005}
.bphtext{display:grid;gap:8px;min-width:0}
.bphero2 form{grid-column:1/-1;background:var(--bg);color:var(--ink);border-radius:12px;padding:14px;display:grid;gap:10px}
.bphero2 form .small{color:var(--mut)}
.bppicrow{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.bppicrow .blogo,.bppicrow img{flex:none}
.bppicrow img.bpphotosm{width:96px;height:72px;object-fit:cover;border-radius:10px}
.bpgig{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;min-width:0}
.bpgig .grow{flex:1 1 150px;min-width:0}
.bpgig time{display:grid;justify-items:center;width:50px;flex:none;padding:4px 0;border-radius:10px;background:var(--ink);color:var(--bg);line-height:1.1}
.bpgig time b{font-size:19px}.bpgig time small{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
#bpGigs,#bpTakes{list-style:none;margin:0;padding:0;display:grid;gap:10px}
#bpGigs li:first-child time{background:var(--action);color:#fff}
.bpseg button{min-height:32px;font-size:12px;padding:0 9px;white-space:nowrap}.bpseg .ic{width:13px;height:13px}
.bptake{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;min-width:0}
.bptake .grow{flex:1 1 150px;min-width:0}
.bpnote{font-size:13px;color:var(--mut);margin:0}
.bphidden{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--acc) 7%,var(--bg));font-size:14px}
.bpwhoface{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,170px),1fr));gap:12px;list-style:none;margin:0;padding:0}
.bpwhoface li{display:flex;gap:10px;align-items:center;min-width:0;padding:4px}
.bpwhoface li.me{outline:2px dashed var(--acc);outline-offset:2px;border-radius:30px}
.bpwhoface li.empty{border:1px dashed var(--line);border-radius:10px;padding:8px 10px;color:var(--mut);font-size:13px}
#bpMine{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:flex-start}
#bpMine .check{flex:1 1 240px}
.bplinkadd{border-style:dashed!important;color:var(--mut)!important}
#bpLinks{display:grid;gap:8px}
.bpkit{border:0;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:8px 18px;min-width:0}
.bpkit legend{font-weight:700;font-size:14px;padding:0;margin-bottom:6px}
.bpkit i{font-style:normal;color:var(--mut)}
#bpClipForm{margin-top:14px}#bpClipForm h5{margin:0 0 2px;font-size:14px}#bpClipForm .row{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:end}#bpClipForm .row .field:first-child{flex:1 1 260px;min-width:0}#bpClipForm select{max-width:100%}
#bpClipGone{color:var(--warn)}
#bpKitUrl{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center}#bpKitUrl a{display:inline-flex;align-items:center;gap:6px;min-height:36px;font-weight:650}
#bpKitUrl .small{overflow-wrap:anywhere}
.bpPublic{display:grid;min-width:0;gap:10px;padding:12px 14px;background:var(--card);border:1px solid var(--line);border-radius:14px}
@media(max-width:760px){.bpview{grid-template-columns:minmax(0,1fr)}.bphero2{grid-template-columns:minmax(0,1fr)}.bpphoto{width:100%;max-width:none}.bpbar h3{width:100%}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.id = 'bpCss'; s.textContent = CSS; document.head.append(s) }

export async function showBandPage(el: HTMLElement) {
  style();
  const request = ++pageRead, who = owner();
  const [r, k] = await Promise.all([api<Doc>('GET', '/api/band/page', undefined, true), lid() ? api<Kit>('GET', '/api/band/presskit', undefined, true) : null, loadRegions()]);
  if (request !== pageRead || who !== owner() || !el.isConnected) return;
  kit = k?.ok ? k.j : null;
  if (!r.ok) { el.innerHTML = ''; doc = null; fillFacts(); fillState(); return }
  // A switch elsewhere on the page must not wipe fields being typed in a
  // block, including edits made while the refresh was in flight. Never carry
  // them across bands.
  const draft = el.querySelector<HTMLFormElement>('#bEdit,#bpLinks'), kitDraft = el.querySelector<HTMLFormElement>('#bpKitForm'), clipDraft = el.querySelector<HTMLFormElement>('#bpClipForm');
  doc = r.j;
  draw(el);
  if (draft?.dataset.dirty && draft.dataset.owner === who && lid()) el.querySelector(`#${draft.id}`)?.replaceWith(draft);
  if (kitDraft?.dataset.dirty && kitDraft.dataset.owner === who) el.querySelector('#bpKitForm')?.replaceWith(kitDraft);
  if (clipDraft?.dataset.dirty && clipDraft.dataset.owner === who) el.querySelector('#bpClipForm')?.replaceWith(clipDraft);
  fillFacts();
  fillState();
  // From a plein's card picker ("Openbaar maken"): straight to the gigs.
  if (location.hash === '#bpGigsBlk' || location.hash === '#bpKitBlk') el.querySelector(location.hash)?.scrollIntoView({ block: 'start' });
  // Perskit lives at the end of the editor: its jump link shows only when the block is there (a lid, public page on).
  const kitJump = document.querySelector<HTMLElement>('[data-kit-jump]');
  if (kitJump) kitJump.hidden = !el.querySelector('#bpKitBlk');
}

/** Settings are independent forms. Refresh just the profile facts, never
 * the booking contact or any unsaved choice when a hero edit lands. */
export function refreshProfileLinks() {
  const page = document.getElementById('bpEditor');
  const current = page?.dataset.owner === owner() ? doc : null;
  for (const form of document.querySelectorAll<HTMLFormElement>('#tProfile,#bkForm')) {
    const guide = form.id === 'tProfile', field = form.querySelector<HTMLElement>('[data-profile-facts]');
    if (!field) continue;
    const dest = page?.querySelector<HTMLButtonElement>(`[data-profile-jump="${form.id}"]`);
    if (dest) {
      dest.hidden = false;
      dest.textContent = (guide ? 'Bandgids' : uiText('bandset.available')) + (form.dataset.on === 'true' ? ` ${uiText('uiBand.aan')}` : ` ${uiText('uiLiedjes.uit2')}`);
    }
    const region = current?.page.region ?? '';
    field.textContent = !current ? uiText('uiBand.bandprofielLaden') : guide
      ? [current.city, regionName(region), current.page.genres.join(', '), current.band.bio].filter(Boolean).join(' · ') || uiText('uiBand.nogGeenProfielgegevens')
      : regionName(region) || uiText('uiBand.kiesEerstEenRegioIn');
    form.dataset.region = region;
    for (const button of form.querySelectorAll<HTMLButtonElement>('button.pri,[data-edit-profile]')) button.disabled = !current;
  }
}

/** The line at the top of Band → Bandpagina: public at its address, or only for signed-in bands. */
export function fillState() {
  const slot = document.getElementById('bpState');
  if (!slot) return;
  const d = doc, on = !!d?.page.public.on && !!d.public_url;
  const h = !d ? '' : on
    ? `${icon('globe')} <span>${uiText('uiBand.openbaarOp')} <b>${esc(d.public_url!)}</b></span> · <a href="${esc(d.public_url!)}" target="_blank" rel="noopener" data-band-link>${uiText('set.view')}</a> · <button type="button" class="sm" data-bp="copy">${icon('copy')} ${uiText('context.copyLink')}</button>`
    : `${icon('lock')} <span>${uiText('uiBand.alleenVoorIngelogdeBandsOp')}</span>`;
  if (slot.dataset.html !== h) { slot.dataset.html = h; slot.innerHTML = h }
  slot.hidden = !h;
  slot.dataset.on = String(on);
  // The status line itself is not tapped (W57): only its copy button is.
  const copy = slot.querySelector<HTMLButtonElement>('[data-bp=copy]');
  if (copy) copy.onclick = () => void copyLink(slot);
}

async function copyLink(el: HTMLElement) {
  if (!doc?.public_url) return;
  const link = location.origin + doc.public_url;
  if (await copy(link)) toast(uiText('uiBand.linkNaarDeBandpaginaGekopieerd'));
  else {
    const node = el.querySelector('#bpUrl .small, b');
    if (node) window.getSelection()?.selectAllChildren(node);
    toast(uiText('uiBand.kopieerDeGeselecteerdeLink'));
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

/** A block's Openbaar switch (a lid, while the public page is on). */
function vis(k: keyof PublicPage, label = uiText('firstchannel.everyone')) {
  const d = doc!;
  if (!d.public_allowed || !d.page.public.on) return '';
  return `<label class="bpvis" data-tip="${esc(lidTip(uiText('uiBand.opDeOpenbarePaginaVoor')))}"><input type="checkbox" data-show="${k}"${d.page.public[k] ? ' checked' : ''}${offTip(!lid())}>${icon('globe')} ${esc(label)}</label>`;
}
const pencil = (blk: string, label: string) => lid() ? `<button type="button" class="bpedit" data-bp="edit" data-blk="${blk}">${icon('pencil')} ${esc(label)}</button>` : '';
/** Is a block off for visitors? Dimmed when looking as a visitor. */
const offFor = (k: keyof PublicPage) => view === 'public' && !doc!.page.public[k];

function bandLogoImg(b: Doc['band'], size: number) {
  const ws = app.me?.workspace.id ?? 0;
  if (b.logo) return `<img class="blogo" src="${bp('/api/band/logo')}?v=${b.logo}" alt="" width="${size}" height="${size}" style="--s:${size}px;width:${size}px;height:${size}px" decoding="async" draggable="false">`;
  return `<span class="blogo" aria-hidden="true" style="--s:${size}px;--av:${avatarColor(-ws)};font-size:${Math.round(size * 0.38)}px">${esc(initials(b.name))}</span>`;
}
const photoImg = (b: Doc['band'], cls = 'bpphoto') => b.photo ? `<img class="${cls}" id="${cls === 'bpphoto' ? 'bpPhotoImg' : ''}" src="${bp('/api/band/photo')}?v=${b.photo}" alt="${uiAttribute('uiBand.bandfoto')}" decoding="async" draggable="false">` : '';

function heroBlock(d: Doc) {
  const p = d.page, b = d.band, off = view === 'public' && !p.public.logo;
  const chips = [regionName(p.region), ...p.genres].filter(Boolean);
  const form = editing === 'hero' && lid() ? `<form id="bEdit" data-rev="${d.profile_rev}" data-owner="${owner()}" class="form">
      <div class="bpfields">
      <div class="bppicrow">${bandLogoImg(b, 64)}<button type="button" class="sm" data-bp="logo">${icon('upload')} ${b.logo ? uiText('uiBand.anderLogo') : uiText('uiBand.logoKiezen')}</button>
        ${takeButton(`data-bp="takelogo" data-tip="${uiAttribute('uiBand.metDeCameraVanDit')}"`)}
        ${b.logo ? `<button type="button" class="sm" data-bp="rmlogo">${uiText('firstbook.remove')}</button>` : ''}<input type="file" id="bLogoFile" accept="${TYPES.join(',')}" hidden>${captureInput('bLogoCam', 'environment')}</div>
      <p class="small">${uiText('uiBand.hetLogoWordtVierkantVerkleind')}</p>
      <div class="bppicrow">${photoImg(b, 'bpphotosm')}<button type="button" class="sm" data-bp="photo">${icon('image')} ${b.photo ? uiText('uiBand.andereBandfoto') : uiText('uiBand.bandfotoKiezen')}</button>
        ${takeButton(`data-bp="takephoto" data-tip="${uiAttribute('uiBand.eenGroepsfotoMetDeCamera')}"`)}
        ${b.photo ? `<button type="button" class="sm" data-bp="rmphoto">${uiText('firstbook.remove')}</button>` : ''}<input type="file" id="bPhotoFile" accept="${TYPES.join(',')}" hidden>${captureInput('bPhotoCam', 'environment')}</div>
      <p class="small">${uiText('uiBand.eenGroepsfotoNaastHetLogo')}</p>
      <p class="small">${uiText('uiBand.deGidsGebruiktDitProfiel')}</p>
      </div>
      <div class="bpfields">
      <label class="field"><span>${uiText('uiBand.overDeBand')}</span><textarea id="bBio" name="bio" maxlength="600" rows="4" placeholder="${uiAttribute('uiBand.wieZijnJullieWatSpelen')}">${esc(b.bio)}</textarea></label>
      <div class="field-pair">
        <label class="field"><span>${uiText('firstsub.region')}</span><select name="region">${regionOptions(p.region)}</select></label>
        <label class="field"><span>${uiText('firstcard.genres')}</span><input name="genres" maxlength="200" value="${esc(p.genres.join(', '))}" placeholder="${uiAttribute('prikbord.exGenres')}"></label>
      </div>
      <label class="field"><span>${uiText('uiBand.plaatsAlleenInDeBandgids')}</span><input name="city" maxlength="60" autocomplete="address-level2" value="${esc(d.city)}"></label>
      </div>
      <div class="actions"><button class="pri">${icon('check')} ${uiText('firstcard.save')}</button><button type="button" data-bp="noedit">${uiText('firstsub.cancel')}</button></div>
    </form>` : '';
  return `<section class="bpblk bphero2${off ? ' bpoff' : ''}" id="overdeband" aria-label="${uiAttribute('uiBand.deKopVanDePagina')}">
    <div class="bpbh"><h4>${uiText('uiBand.bandprofiel')}</h4>${vis('logo', uiText('uiBand.logoEnFoto'))}${vis('bio', 'Stukje')}${editing === 'hero' ? '' : pencil('hero', 'Bandprofiel')}</div>
    <div class="bpart">${bandLogoImg(b, 88)}${photoImg(b)}</div>
    <div class="bphtext"><h2>${esc(b.name)}</h2>${factChips(chips, 'bpChips')}
      ${b.bio ? `<p class="bbio${view === 'public' && !p.public.bio ? ' bpitemoff' : ''}" id="bpBio">${esc(b.bio)}</p>` : `<p class="small">${uiText('uiBand.nogGeenStukjeOverDe')}${lid() ? ` ${uiText('uiBand.tikOpHetPotlood')}` : ''}</p>`}</div>
    ${form}</section>`;
}

function takesBlock(d: Doc) {
  const items = d.takes.length ? `<ul id="bpTakes">${d.takes.map(t => `<li class="bptake${t.public ? '' : ' bpitemoff'}" data-take="${t.id}"><span class="grow"><b>${esc(t.name)}</b>${t.subtitle ? ` <span class="small">${esc(t.subtitle)}</span>` : ''}<br><span class="small">${esc(day(t.day))}</span></span>
      <span class="seg bpseg bpwho" role="group" aria-label="${uiAttribute('uiBand.wieKanHemAfspelen')}">
        <button type="button" data-bp="tbands" class="${t.public ? '' : 'on'}" aria-pressed="${!t.public}"${offTip(!lid())} data-tip="${esc(lidTip(uiText('uiBand.andereBandsOpDezeServer')))}">${uiText('uiBand.alleenBands')}</button>
        <button type="button" data-bp="tpub" class="${t.public ? 'on' : ''}" aria-pressed="${t.public}"${offTip(!lid())} data-tip="${esc(lidTip(uiText('uiBand.ookOpDeOpenbareBandpagina')))}">${icon('globe')} ${uiText('firstchannel.everyone')}</button></span>
      ${lid() ? `<button type="button" class="sm" data-bp="tdel" aria-label="${uiAttribute('livepub.remove')}" data-tip="${uiAttribute('livepub.remove')}">${icon('x')}</button>` : ''}</li>`).join('')}</ul>`
    : `<p class="bpnote" id="bpNoTakes">${uiText('uiBand.nogGeenTakesOpDe')}</p>`;
  return `<section class="bpblk${offFor('takes') ? ' bpoff' : ''}" id="bpTakesBlk" aria-labelledby="bpTakesH">
    <div class="bpbh"><h4 id="bpTakesH">${uiText('firstchannel.listen')}</h4>${vis('takes')}${lid() ? `<button type="button" class="bpedit" data-bp="tpick">${icon('plus')} ${uiText('uiBand.takesKiezen')}</button>` : ''}</div>${items}</section>`;
}

function gigsBlock(d: Doc) {
  const pubOn = d.public_allowed && d.page.public.on;
  const hidden = d.gigs.filter(g => !g.public).length;
  const items = d.gigs.length ? `<ul id="bpGigs">${d.gigs.map(g => {
    const level = g.public ? uiText('landing.whoIedereen') : g.audience==='aanhang' ? uiText('talk.audAanhang') : g.audience==='hub' ? uiText('rail.scene') : g.shared ? uiText('uiBand.gedeeldMetBands') : uiText('live.band');
    return `<li class="bpgig${g.public ? '' : ' bpitemoff'}" data-gig="${g.event}">${dateTile(g.day)}<span class="grow"><b>${esc(g.place || uiText('firstsub.gig'))}</b><br><span class="small">${esc(day(g.day))} · ${esc(g.start || g.part)}</span></span>
      <span class="small" data-audience>${level}</span>
      ${lid() ? `<button type="button" class="sm" data-bp="audience" aria-label="${uiAttribute('uiBand.latenWeten')} ${esc(day(g.day))}">${icon('megaphone')} ${uiText('firstday.notify')}</button>` : ''}</li>`;
  }).join('')}</ul>${pubOn && hidden && lid() ? `<p class="bphidden" id="bpGigsHidden">${hidden} ${hidden === 1 ? 'optreden' : 'optredens'} ${uiText('uiBand.nietOpenbaar')}</p>` : ''}`
    : `<p class="bpnote">${uiText('uiBand.geenBevestigdeOptredensInDe')}</p>`;
  return `<section class="bpblk${offFor('gigs') ? ' bpoff' : ''}" id="bpGigsBlk" aria-labelledby="bpGigsH">
    <div class="bpbh"><h4 id="bpGigsH">${uiText('firstday.gigs')}</h4>${vis('gigs')}${lid() ? `<a class="bpedit" href="/planner">${icon('calendar')} ${uiText('firstday.planner')}</a>` : ''}</div>${items}
    ${d.gigs.length ? `<p class="bpnote">${uiText('uiBand.alleenBevestigdeOptredensOpenbaarKomt')}</p>` : ''}</section>`;
}

function whoBlock(d: Doc) {
  const me = app.me?.id ?? 0;
  const faces = d.names.map(n => `<li data-member="${n.member}"${n.member === me ? ' class="me"' : ''}>${face({ member: n.member, name: n.name, photo: n.photo ? `${bp(`/api/members/${n.member}/avatar`)}?v=${n.photo}` : '' })}
      <span><b>${esc(n.name)}${n.member === me ? ` ${uiText('firstcard.me')}` : ''}</b>${n.roles?.length ? `<br><span class="small">${esc(n.roles.join(', '))}</span>` : ''}</span></li>`).join('');
  const rest = d.unshown.length ? `<li class="empty" id="bpUnshown">${esc(listNames(d.unshown))} ${d.unshown.length === 1 ? 'staat' : 'staan'} ${uiText('uiBand.erNogNietOpIedereen')}</li>` : '';
  return `<section class="bpblk wide" id="bpWho" aria-labelledby="bpWhoH">
    <div class="bpbh"><h4 id="bpWhoH">${icon('users')} ${uiText('uiBand.wieSpelenEr')}</h4></div>
    ${faces || rest ? `<ul class="bpwhoface" id="bpFaces">${faces}${rest}</ul>` : ''}
    <div id="bpMine"><label class="check"><input type="checkbox" id="bpName"${d.my_name ? ' checked' : ''}><span>${uiText('uiBand.mijnNaam')}${app.me ? ` (${esc(app.me.name)})` : ''} erop<span class="small">${uiText('uiBand.metJeRollenVoorAndere')}</span></span></label>
    <label class="check" id="bpPhotoRow"><input type="checkbox" id="bpPhoto"${d.my_name && d.my_photo ? ' checked' : ''}${d.my_name ? '' : ' disabled'}><span>${uiText('uiBand.mijnFotoErbij')}<span class="small">${!d.my_name ? uiText('uiBand.eerstJeNaamAanzetten') : d.has_avatar ? uiText('uiBand.jeFotoUitDezeBand') : `${uiText('uiBand.jeHebtInDezeBand')} <a href="/ik/profiel" id="bpPhotoSet">${uiText('firstcard.photoEdit')}</a>${uiText('uiBand.totDanJeBeginletters')}`}</span></span></label></div></section>`;
}

const listNames = (n: string[]) => n.length <= 1 ? n.join('') : n.length > 4 ? `${n.slice(0, 3).join(', ')} ${uiText('uiLiedjes.enNog')} ${n.length - 3}` : `${n.slice(0, -1).join(', ')} ${uiText('uiBand.en')} ${n[n.length - 1]}`;

function linksBlock(d: Doc) {
  const p = d.page;
  const form = editing === 'links' && lid() ? `<form id="bpLinks" data-rev="${d.profile_rev}" data-owner="${owner()}" class="form">
      ${LINKS.map(([k, label, ph]) => `<label class="field"><span>${label}</span><input name="${k}" type="url" maxlength="500" value="${esc(p.links[k] ?? '')}" placeholder="${esc(ph)}"></label>`).join('')}
      <p class="small">${uiText('uiBand.gewoneLinksAkkoordHaaltEr')}</p>
      <div class="actions"><button class="pri">${icon('check')} ${uiText('firstcard.save')}</button><button type="button" data-bp="noedit">${uiText('firstsub.cancel')}</button></div></form>` : '';
  const empty = LINKS.filter(([k]) => !p.links[k]);
  const add = lid() && !form && empty.length ? `<p class="bppills">${empty.map(([k, label]) => `<button type="button" class="bplinkadd" data-bp="edit" data-blk="links" data-focus="${k}">${icon('plus')} ${esc(label)}</button>`).join('')}</p>` : '';
  return `<section class="bpblk wide${offFor('links') ? ' bpoff' : ''}" id="bpLinksBlk" aria-labelledby="bpLinksH">
    <div class="bpbh"><h4 id="bpLinksH">${icon('link')} ${uiText('uiBand.links')}</h4>${vis('links')}${editing === 'links' ? '' : pencil('links', 'Links')}</div>
    ${form || linkPills(p.links as Record<string, string>, 'bpLinkPills') || (lid() ? '' : `<p class="bpnote">${uiText('uiBand.nogGeenLinks')}</p>`)}${add}</section>`;
}

function askBlock(d: Doc) {
  if (!d.public_allowed || !d.page.public.on) return '';
  return `<section class="bpblk wide${offFor('ask') ? ' bpoff' : ''}" id="bpAskBlk" aria-labelledby="bpAskH">
    <div class="bpbh"><h4 id="bpAskH">${icon('chat')} ${uiText('uiBand.vraagHetDeBand')}</h4>${vis('ask')}</div>
    <p class="bpnote">${uiText('uiBand.eenFormulierOpDeOpenbare')} <a href="/overleg">${uiText('uiBand.algemeen')}</a>${uiText('uiBand.erStaatGeenEMailadres')}</p></section>`;
}

/** Volgen per e-mail: the band's own switch ("Fans kunnen ons volgen per
 * e-mail", on by default) and how many follow, never who (the server sends
 * only a count). Off: no form, no mail; who follows stays. */
function followBlock(d: Doc) {
  if (!d.public_allowed || !d.page.public.on || !d.mail_follow) return '';
  const n = d.mail_followers ?? 0, on = d.page.public.follow !== false;
  return `<section class="bpblk wide${offFor('follow') ? ' bpoff' : ''}" id="bpFollowBlk" aria-labelledby="bpFollowH">
    <div class="bpbh"><h4 id="bpFollowH">${icon('bell')} ${uiText('uiBand.volgenPerEMail')}</h4>${vis('follow', uiText('uiBand.fansKunnenOnsVolgen'))}</div>
    <p class="bpnote"><b data-follow-count="${n}">${esc(tn('uiBand.volgersPerEMail', n, { n }))}</b> ${uiText('uiBand.volgenPerEMailUitleg')}</p>
    ${on ? '' : `<p class="bpnote" data-follow-off>${uiText('uiBand.volgenPerEMailUit')}</p>`}</section>`;
}
/** Photos of the night (mediapublic.ts): picked per night in its album; this only shows or hides the block. */
function photosBlock(d: Doc) {
  if (!d.public_allowed || !d.page.public.on) return '';
  return `<section class="bpblk wide${offFor('photos') ? ' bpoff' : ''}" id="bpPhotosBlk" aria-labelledby="bpPhotosH">
    <div class="bpbh"><h4 id="bpPhotosH">${icon('image')} ${uiText('pubphotos.blockTitle')}</h4>${vis('photos')}</div>
    <p class="bpnote">${uiText('pubphotos.blockNote')} <a href="/opnames">${uiText('pubphotos.blockAlbums')}</a></p></section>`;
}

/** Switching the kit on (S43): what the band page already shows publicly
 *  (Stukje, band photo and logo, public releases, public replays) starts
 *  ticked, so the kit is not empty; Podiumplan and Contact are new to the
 *  public and wait for a tick. Only when nothing was ticked yet: a band that
 *  chose its parts before keeps them. */
function kitStart(): Partial<Kit['kit']> {
  if (!kit) return {};
  const k = kit.kit, h = kit.has;
  if ((['bio', 'photos', 'tracks', 'live', 'plot', 'contact'] as KitPart[]).some(p => k[p])) return {};
  return { bio: h.bio, photos: h.photos, tracks: h.tracks > 0, live: h.live > 0 };
}

/** Perskit (E98): one link for venues and press, off by default; switched on,
 * what is already public starts ticked (kitStart); each part lists whether the band has it yet. */
function kitBlock(d: Doc) {
  if (!lid() || !d.public_allowed || !d.page.public.on || !kit) return '';
  const k = kit.kit, h = kit.has;
  const parts: [KitPart, string, string, boolean][] = [
    ['bio', uiText('uiBand.kitBio'), '', h.bio],
    ['photos', uiText('uiBand.kitPhotos'), uiText('uiBand.kitPhotosHint'), h.photos],
    ['tracks', uiText('uiBand.kitTracks'), uiText('uiBand.kitTracksHint') + (h.tracks ? ` (${h.tracks})` : ''), h.tracks > 0],
    ['live', uiText('uiBand.kitLive'), uiText('uiBand.kitLiveHint') + (h.live ? ` (${h.live})` : ''), h.live > 0],
    ['plot', uiText('uiBand.kitPlot'), uiText('uiBand.kitPlotHint'), h.plot],
    ['contact', uiText('uiBand.kitContact'), uiText('uiBand.kitContactHint'), true],
  ];
  const ticks = k.on ? `<fieldset class="bpkit" id="bpKitParts"><legend>${uiText('uiBand.kitParts')}</legend>${parts.map(([key, label, hint, has]) =>
    `<label class="check"><input type="checkbox" data-kit="${key}"${k[key] ? ' checked' : ''}><span>${esc(label)}<span class="small">${esc(hint)}${has ? '' : `${hint ? ' ' : ''}<i data-kit-empty>${uiText('uiBand.kitEmpty')}</i>`}</span></span></label>`).join('')}</fieldset>
    <form id="bpKitForm" class="form" data-owner="${owner()}"><label class="field"><span>${uiText('uiBand.kitContactLabel')}</span><textarea name="contact_text" maxlength="300" rows="2" placeholder="${uiAttribute('uiBand.kitContactPh')}">${esc(k.contact_text)}</textarea></label>
    <div class="actions"><button class="pri">${icon('check')} ${uiText('uiBand.kitSaveContact')}</button></div></form>${clipForm()}` : '';
  const link = k.on && kit.url ? `<div class="row" id="bpKitUrl"><a href="${esc(kit.url)}" target="_blank" rel="noopener" data-band-link>${icon('eye')} ${uiText('set.view')}</a>
    <button type="button" class="sm" data-bp="kitcopy">${icon('copy')} ${uiText('context.copyLink')}</button><span class="small">${esc(location.origin + kit.url)}</span></div>` : '';
  return `<section class="bpblk wide" id="bpKitBlk" aria-labelledby="bpKitH">
    <div class="bpbh"><h4 id="bpKitH">${icon('file')} ${uiText('uiBand.kitTitle')}</h4></div>
    <label class="check"><input type="checkbox" id="bpKitOn"${k.on ? ' checked' : ''}><span>${uiText('uiBand.kitOn')}<span class="small">${uiText('uiBand.kitOnHint')}</span></span></label>
    ${link}${ticks}</section>`;
}

/** m:ss (or plain seconds) to whole seconds; null when it does not read. */
function clipSeconds(v: string): number | null {
  const m = /^\s*(?:(\d{1,3}):)?(\d{1,4})\s*$/.exec(v);
  if (!m) return null;
  const min = Number(m[1] || 0), sec = Number(m[2]);
  if (m[1] !== undefined && sec > 59) return null;
  return min * 60 + sec;
}
const clipClock = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;

/** Clip (W75, M63): which public release, Openbaar take or public replay,
 *  and from which second. The kit and the public page play it as-is from
 *  there: audio as audio, a video release or replay as video, no cap. */
function clipForm() {
  if (!kit) return '';
  const k = kit.kit, clips = kit.clips || [];
  const val = (c: { kind: string; id: number }) => `${c.kind}:${c.id}`;
  const cur = k.clip_kind ? `${k.clip_kind}:${k.clip_id}` : '';
  const opt = (c: KitClip) => `<option value="${val(c)}"${val(c) === cur ? ' selected' : ''}>${esc(c.title)}${c.video ? ` · ${uiText('uiBand.kitClipVideo')}` : ''}${c.duration ? ` · ${clipClock(c.duration)}` : ''}</option>`;
  const group = (kind: KitClip['kind'], label: string) => {
    const list = clips.filter(c => c.kind === kind);
    return list.length ? `<optgroup label="${esc(label)}">${list.map(opt).join('')}</optgroup>` : '';
  };
  const gone = k.clip_kind && !kit.clip_ok ? `<p class="small warn" id="bpClipGone" role="status">${uiText('uiBand.kitClipGone')}</p>` : '';
  const none = !clips.length ? `<p class="small" id="bpClipEmpty">${uiText('uiBand.kitClipEmpty')}</p>` : '';
  return `<form id="bpClipForm" class="form" data-owner="${owner()}"><h5>${uiText('uiBand.kitClip')}</h5><p class="small">${uiText('uiBand.kitClipHint')}</p>${gone}${none}
    ${clips.length || k.clip_kind ? `<div class="row"><label class="field"><span>${uiText('uiBand.kitClipLabel')}</span><select name="clip"><option value="">${uiText('uiBand.kitClipNone')}</option>${group('release', uiText('uiBand.kitClipReleases'))}${group('take', uiText('uiBand.kitClipTakes'))}${group('replay', uiText('uiBand.kitClipReplays'))}</select></label>
    <label class="field"><span>${uiText('uiBand.kitClipFrom')}</span><input name="start" inputmode="numeric" autocomplete="off" size="6" value="${clipClock(k.clip_start || 0)}"></label></div>
    <div class="actions"><button class="pri">${icon('check')} ${uiText('uiBand.kitClipSave')}</button></div>` : ''}</form>`;
}

async function saveKit(patch: Partial<Kit['kit']>) {
  if (!kit) return false;
  const r = await api<Kit['kit']>('PUT', '/api/band/presskit', { ...kit.kit, ...patch });
  if (!r.ok) { toast(r.status === 403 ? uiText('uiBand.openbarePaginaSMogenHier') : saveProblem(r.status), 5000, 'shake'); return false }
  kit = { ...kit, kit: r.j };
  return true;
}

function publicPane(d: Doc) {
  const p = d.page;
  if (!d.public_allowed) return `<div class="bpPublic"><p class="small" id="bpOff">${icon('lock')} ${d.public_refused === 'plan' ? uiText('uiBand.julliePlanHeeftGeenOpenbare') : uiText('uiBand.openbareBandpaginaSStaanOp')}</p></div>`;
  return `<div class="bpPublic"><label class="check"><input type="checkbox" id="bpOn"${p.public.on ? ' checked' : ''}${lid() ? '' : ' disabled'}><span>${uiText('uiBand.openbareBandpagina')}<span class="small">${uiText('uiBand.voorMensenZonderAccountOp')}</span></span></label>
    ${p.public.on ? `<div id="bpUrl">${d.public_url ? `<a href="${esc(d.public_url)}" target="_blank" rel="noopener" data-band-link>${icon('eye')} ${uiText('uiBand.bekijkenAlsBezoeker')}</a>
      <button type="button" class="sm" data-bp="copy">${icon('copy')} ${uiText('context.copyLink')}</button>
      <span class="small">${esc(location.origin + d.public_url)}</span>` : ''}</div>
    <label class="check"><input type="checkbox" data-show="indexable"${p.public.indexable ? ' checked' : ''}${lid() ? '' : ' disabled'}><span>${uiText('uiBand.vindbaarVoorZoekmachines')}<span class="small">${uiText('uiBand.uitDePaginaVraagtZoekmachines')}</span></span></label>` : ''}</div>`;
}

function draw(el: HTMLElement) {
  const d = doc!, pubOn = d.public_allowed && d.page.public.on;
  if (!pubOn) view = 'bands';
  else if (!view) view = 'public';
  el.innerHTML = `<div class="bped" id="bpEditor" data-owner="${owner()}">
    <header class="bpbar"><h3 id="opdebandpagina">${icon('globe')} ${uiText('uiBand.bandpaginaBewerken')}</h3>
      <span class="seg" role="group" aria-label="${uiAttribute('uiBand.bekijkenAls')}">
        <button type="button" data-bp="view" data-v="bands" class="${view === 'bands' ? 'on' : ''}" aria-pressed="${view === 'bands'}" data-tip="${uiAttribute('uiBand.watAndereBandsOpDeze')}">${uiText('uiBand.ingelogdeBands')}</button>
        <button type="button" data-bp="view" data-v="public" class="${view === 'public' ? 'on' : ''}" aria-pressed="${view === 'public'}"${pubOn ? '' : `${offTip(true)} data-tip="${uiAttribute('uiBand.eerstDeOpenbareBandpaginaAanzetten')}"`}>${icon('globe')} ${uiText('firstchannel.everyone')}</button></span>
      ${pubOn && d.public_url ? `<a href="${esc(d.public_url)}" target="_blank" rel="noopener" data-band-link>${icon('eye')} ${uiText('uiBand.bekijkenAlsBezoeker')}</a>` : ''}</header>
    ${lid() ? '' : `<p class="small">${uiText('uiBand.alleenLedenPassenDePagina')}</p>`}
    ${lid() ? `<nav class="row" aria-label="${uiAttribute('uiBand.waarGebruikenJullieHetBandprofiel')}">
      <button type="button" class="sm" data-profile-jump="tProfile" hidden>${uiText('uiBand.bandgids')}</button>
      <button type="button" class="sm" data-profile-jump="bkForm" hidden>${uiText('bandset.available')}</button>
    </nav>` : ''}
    ${publicPane(d)}
    <article class="bpview" data-view="${view}">${heroBlock(d)}${takesBlock(d)}${gigsBlock(d)}${whoBlock(d)}${linksBlock(d)}${photosBlock(d)}${askBlock(d)}${followBlock(d)}${kitBlock(d)}</article></div>`;
  if(view==='bands'&&app.me?.workspace.id){
    const live=document.createElement('section');
    live.hidden=true;live.id='bpLive';
    el.querySelector('.bpview')!.before(live);
    mountChannelLive(live,{kind:'band',id:app.me.workspace.id});
  }
  refreshProfileLinks();
}

async function savePage(patch: Partial<Page> & { bio?: string; city?: string }, rev = doc!.profile_rev) {
  const p = { ...doc!.page, ...patch, profile_rev: rev };
  const r = await api('PUT', '/api/band/page', p);
  if (!r.ok) {
    toast(r.j?.lyrics ? uiText('uiError.lyricsBio') : r.j?.link ? uiText('uiError.profile_link', { site: r.j.link }) : r.status === 403 ? uiText('uiBand.openbarePaginaSMogenHier') : r.status === 409 ? uiText('uiError.profile_stale') : r.status === 400 ? uiText('uiError.profile_region') : saveProblem(r.status), 5000, 'shake');
    return false;
  }
  return true;
}

/** Switch the band's public page on (a lid, from the release dialog): the
 *  same PUT as the switch in Band → Bandpagina. Resolves the page's slug, or ''
 *  with a toast when it could not. */
export async function publicPageOn(): Promise<string> {
  const r = await api<Doc>('GET', '/api/band/page', undefined, true);
  if (!r.ok) { toast(uiText('uiBand.lukteNietProbeerHetOnder'), 5000, 'shake'); return '' }
  if (!r.j.public_allowed) { toast(r.j.public_refused === 'plan' ? uiText('uiBand.julliePlanHeeftGeenOpenbare') : uiText('uiBand.openbareBandpaginaSStaanOp'), 5000, 'shake'); return '' }
  doc = r.j;
  if (!(await savePage({ public: { ...r.j.page.public, on: true } }))) return '';
  const again = await api<Doc>('GET', '/api/band/page', undefined, true);
  return again.ok ? again.j.page.public.slug || 'on' : 'on';
}

/** A wide picture (the group photo): long edge at most 1600 px, never cropped; WebP where the browser can, else JPEG. Re-encoding drops the file's metadata; the server strips it again. */
async function shrinkWide(f: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(f), max = 1600, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const blob = (type: string) => new Promise<Blob | null>(res => c.toBlob(res, type, 0.84));
  let out = await blob('image/webp');
  if (!out || out.type !== 'image/webp') out = await blob('image/jpeg');
  if (!out) throw new Error('encode');
  return out;
}

async function uploadPhoto(f: File): Promise<number> {
  if (!f.type.startsWith('image/')) { toast(uiText('uiBand.datIsGeenAfbeelding'), 5000, 'shake'); return 0 }
  if (f.size > 25 << 20) { toast(uiText('uiBand.fotoTeGroot'), 5000, 'shake'); return 0 }
  let img: Blob;
  try { img = await shrinkWide(f) } catch { toast(uiText('uiBand.dezeAfbeeldingKanDeBrowser'), 6000, 'shake'); return 0 }
  const who = owner();
  const r = await fetch(bp('/api/band/photo'), {
    method: 'PUT', credentials: 'same-origin', body: img,
    headers: { 'Content-Type': img.type, 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, ...(who ? { 'X-Akkoord-Owner': who } : {}) },
  }).catch(() => null);
  if (who !== owner()) return 0;
  if (!r?.ok) { toast(r?.status === 413 ? uiText('uiBand.dieFotoIsTeGroot') : uiText('uiBand.fotoOpslaanLukteNietBen'), 5000, 'shake'); return 0 }
  return (await r.json()).photo ?? 0;
}

export function initBandPage(el: HTMLElement) {
  const reload = () => showBandPage(el);
  /** The hero or links fields were changed: redraw that block's form only (the typed text stays). */
  const picChanged = async (band: Partial<Doc['band']>, msg: string) => {
    if (!doc) return;
    doc = { ...doc, band: { ...doc.band, ...band } };
    const form = el.querySelector<HTMLFormElement>('#bEdit'), keep = form ? new FormData(form) : null;
    draw(el);
    const again = el.querySelector<HTMLFormElement>('#bEdit');
    if (again && keep && form) {
      again.dataset.rev = form.dataset.rev;
      for (const name of ['city','bio','region','genres']) (again.elements.namedItem(name) as HTMLInputElement).value = String(keep.get(name) ?? '');
      if (form.dataset.dirty) again.dataset.dirty = form.dataset.dirty;
    }
    emit('band');
    toast(msg, 3000, 'nod');
  };
  const saveLogo = async (f: File) => { const j = await uploadPicture(f, '/api/band/logo'); if (j) await picChanged({ logo: j.logo }, 'Logo opgeslagen.') };
  const savePhoto = async (f: File) => { const v = await uploadPhoto(f); if (v) await picChanged({ photo: v }, 'Bandfoto opgeslagen.') };
  el.addEventListener('input', e => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('#bEdit,#bpLinks,#bpKitForm,#bpClipForm');
    if (f) f.dataset.dirty = String(1 + Number(f.dataset.dirty || 0));
  });
  el.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    if (f.id === 'bpClipForm' && kit) {
      e.preventDefault();
      const pick = (f.elements.namedItem('clip') as HTMLSelectElement | null)?.value || '';
      const start = clipSeconds((f.elements.namedItem('start') as HTMLInputElement | null)?.value || '0');
      if (pick && start === null) { toast(uiText('uiBand.kitClipBadStart'), 4000, 'shake'); (f.elements.namedItem('start') as HTMLInputElement).focus(); return }
      const [kind, id] = pick.split(':');
      const r = await api<Kit['kit']>('PUT', '/api/band/presskit', { ...kit.kit, clip_kind: kind || '', clip_id: Number(id) || 0, clip_start: pick ? start : 0 });
      if (!r.ok) { toast(r.status === 422 ? uiText('uiBand.kitClipNotPublic') : r.status === 403 ? uiText('uiBand.openbarePaginaSMogenHier') : saveProblem(r.status), 5000, 'shake'); return }
      kit = { ...kit, kit: r.j };
      delete f.dataset.dirty;
      toast(pick ? uiText('uiBand.kitClipSaved') : uiText('uiBand.kitClipRemoved'), 3000, 'nod');
      await reload();
      el.querySelector<HTMLElement>('#bpClipForm select')?.focus();
      return;
    }
    if (f.id === 'bpKitForm') {
      e.preventDefault();
      const text = (f.elements.namedItem('contact_text') as HTMLTextAreaElement).value.trim();
      const ok = await saveKit({ contact_text: text }); // the Contact tick stays the band's own choice
      if (!ok) return;
      delete f.dataset.dirty;
      toast(uiText('uiBand.kitSaved'), 3000, 'nod');
      await reload();
      return;
    }
    if (f.id !== 'bEdit' && f.id !== 'bpLinks') return;
    e.preventDefault();
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
    const stamp = f.dataset.dirty;
    let ok = false;
    if (f.id === 'bpLinks') {
      const links: Links = {};
      for (const [k] of LINKS) links[k] = v(k);
      ok = await savePage({ links }, Number(f.dataset.rev));
    } else {
      ok = await savePage({ bio: v('bio'), city: v('city'), region: v('region'),
        genres: v('genres').split(',').map(x => x.trim()).filter(Boolean) }, Number(f.dataset.rev));
      if (ok) emit('band');
    }
    if (!ok) return;
    if (f.dataset.dirty === stamp) delete f.dataset.dirty;
    editing = '';
    toast(uiText('copy.bandPageSaved'), 3000, 'nod');
    await reload();
  });
  el.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement, d = doc;
    if (!d) return;
    if (t.id === 'bLogoFile' || t.id === 'bLogoCam' || t.id === 'bPhotoFile' || t.id === 'bPhotoCam') {
      const f = t.files?.[0]; t.value = '';
      if (f) await (t.id.startsWith('bLogo') ? saveLogo(f) : savePhoto(f));
      return;
    }
    if (t.id === 'bpName' || t.id === 'bpPhoto') {
      const photo = t.id === 'bpPhoto', body = photo ? { on: true, photo: t.checked } : { on: t.checked };
      const r = await api('PUT', '/api/band/page/name', body);
      if (!r.ok) { t.checked = !t.checked; toast(uiText('firstday.failedAction')); return }
      toast(photo ? (t.checked ? uiText('uiBand.jeFotoStaatBijJe') : uiText('uiBand.jeFotoStaatErNiet')) : t.checked ? uiText('uiBand.jeNaamStaatOpDe') : uiText('uiBand.jeNaamEnFotoStaan'), 3000);
      reload();
      return;
    }
    if (t.id === 'bpKitOn' || t.dataset.kit) {
      const boxes = el.querySelectorAll<HTMLInputElement>('#bpKitOn,[data-kit]');
      boxes.forEach(input => input.disabled = true);
      const ok = await saveKit(t.id === 'bpKitOn' ? { on: t.checked, ...(t.checked ? kitStart() : {}) } : { [t.dataset.kit!]: t.checked });
      if (!ok) { t.checked = !t.checked; boxes.forEach(input => input.disabled = false); return }
      if (t.id === 'bpKitOn') toast(t.checked ? uiText('uiBand.kitIsOn') : uiText('uiBand.kitIsOff'), 4000, 'nod');
      else toast(uiText('uiBand.kitSaved'), 2500, 'nod');
      await reload();
      el.querySelector<HTMLElement>(t.id === 'bpKitOn' ? '#bpKitOn' : `[data-kit="${t.dataset.kit}"]`)?.focus();
      return;
    }
    if (t.id === 'bpOn' || t.dataset.show) {
      const switches = el.querySelectorAll<HTMLInputElement>('#bpOn,[data-show]');
      switches.forEach(input => input.disabled = true);
      const pub = { ...d.page.public };
      if (t.id === 'bpOn') pub.on = t.checked; else (pub as any)[t.dataset.show!] = t.checked;
      if (await savePage({ public: pub })) {
        // This switch advanced the page revision by one. Keep a draft
        // based on that same version usable, never rebase a stale draft.
        const draft = el.querySelector<HTMLFormElement>('#bEdit,#bpLinks');
        if (draft && Number(draft.dataset.rev) === d.profile_rev) draft.dataset.rev = String(d.profile_rev+1);
        if (t.id === 'bpOn') { view = ''; toast(t.checked ? uiText('uiBand.deOpenbareBandpaginaStaatAan') : uiText('uiBand.deOpenbareBandpaginaStaatUit'), 4000, 'nod') }
        await reload();
      } else { t.checked = !t.checked; switches.forEach(input => input.disabled = false) }
      return;
    }
  });
  el.addEventListener('click', async e => {
    const target = e.target as HTMLElement;
    const jump = target.closest<HTMLElement>('[data-profile-jump]');
    if (jump) {
      const field = document.getElementById(jump.dataset.profileJump!)?.querySelector<HTMLInputElement>('input[type=checkbox]');
      field?.scrollIntoView({block:'center'});
      field?.focus({preventScroll:true});
      return;
    }
    if (target.closest('[data-bp=copy]') && doc?.public_url) { await copyLink(el); return }
    if (target.closest('[data-bp=kitcopy]') && kit?.url) {
      if (await copy(location.origin + kit.url)) toast(uiText('uiBand.kitCopied'));
      else { const node = el.querySelector('#bpKitUrl .small'); if (node) window.getSelection()?.selectAllChildren(node); toast(uiText('uiBand.kopieerDeGeselecteerdeLink')) }
      return;
    }
    const b = target.closest<HTMLButtonElement>('[data-bp]');
    if (!b || !doc || b.disabled || b.dataset.bp === 'copy') return;
    const act = b.dataset.bp!;
    if (act === 'view') { view = b.dataset.v as typeof view; draw(el); el.querySelector<HTMLElement>(`[data-bp=view][data-v=${view}]`)?.focus(); return }
    if (act === 'edit') {
      editing = b.dataset.blk as typeof editing; draw(el);
      const focus = b.dataset.focus ? `#bpLinks [name=${b.dataset.focus}]` : editing === 'hero' ? '#bBio' : '#bpLinks input';
      el.querySelector<HTMLElement>(focus)?.focus();
      return;
    }
    if (act === 'noedit') { const was = editing; editing = ''; draw(el); el.querySelector<HTMLElement>(`[data-bp=edit][data-blk=${was}]`)?.focus(); return }
    if (act === 'logo') { el.querySelector<HTMLInputElement>('#bLogoFile')?.click(); return }
    if (act === 'photo') { el.querySelector<HTMLInputElement>('#bPhotoFile')?.click(); return }
    if (act === 'takelogo') { takePhoto({ input: el.querySelector<HTMLInputElement>('#bLogoCam')!, facing: 'environment', title: uiText('uiBand.logoMaken'), done: saveLogo, pick: () => el.querySelector<HTMLInputElement>('#bLogoFile')?.click() }); return }
    if (act === 'takephoto') { takePhoto({ input: el.querySelector<HTMLInputElement>('#bPhotoCam')!, facing: 'environment', title: uiText('uiBand.bandfotoMaken'), done: savePhoto, pick: () => el.querySelector<HTMLInputElement>('#bPhotoFile')?.click() }); return }
    if (act === 'rmlogo' || act === 'rmphoto') {
      const logo = act === 'rmlogo';
      const r = await api('DELETE', logo ? '/api/band/logo' : '/api/band/photo');
      if (!r.ok) { toast(uiText('uiBand.weghalenLukteNiet'), 5000, 'shake'); return }
      await picChanged(logo ? { logo: 0 } : { photo: 0 }, logo ? 'Logo weggehaald.' : 'Bandfoto weggehaald.');
      return;
    }
    if (act === 'audience') {
      const gig = b.closest<HTMLElement>('[data-gig]')!;
      await gigSheet(+gig.dataset.gig!, reload);
      return;
    }
    if (act === 'tpick') { e.preventDefault(); if (await pickTake(doc.takes.map(t => t.id))) reload(); return }
    if (act === 'tbands' || act === 'tpub' || act === 'tdel') {
      e.preventDefault();
      const id = +b.closest<HTMLElement>('[data-take]')!.dataset.take!, t = doc.takes.find(x => x.id === id);
      if (!t) return;
      if (act === 'tbands') { if (t.public && await markTake(id, 'bands')) reload(); return }
      if (act === 'tpub') { if (!t.public && await markTake(id, 'public', t.name)) reload(); return }
      if (await markTake(id, '')) reload();
    }
  });
}

/** Where a take stands on the band page: "" (not on it), "bands" (signed-in bands) or "public". */
export type PageMark = '' | 'bands' | 'public';

/** Puts a published take on the band page, makes it Openbaar (after askPublic) or takes it off. */
export async function markTake(id: number, to: PageMark, name = ''): Promise<boolean> {
  if (to === 'public' && !await askPublic(name)) return false;
  const body = to === 'public' ? { pinned: true, public: true, own_work: true } : to === 'bands' ? { pinned: true, public: false } : { pinned: false, public: false };
  const r = await api('PUT', `/api/band/page/takes/${id}`, body);
  if (!r.ok) { toast(r.status === 403 ? uiText('uiBand.alleenLedenPassenDeBandpagina') : uiText('firstday.failedAction'), 4000, 'shake'); return false }
  toast(to === 'public' ? uiText('uiBand.openbaarUitzettenKanAltijd') : to === 'bands' ? uiText('uiBand.opDeBandpaginaVoorIngelogde') : uiText('uiBand.vanDeBandpaginaGehaaldEen'), 4000, to ? 'nod' : undefined);
  return true;
}

/** The Openbaar warning: sung words are audible, own work only. Resolves true once "Eigen werk" is ticked and confirmed. */
export function askPublic(name = ''): Promise<boolean> {
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask');
    d.className = 'dlg'; d.id = 'bpAsk'; d.setAttribute('aria-labelledby', 'bpAskT');
    d.innerHTML = `<form method="dialog"><h2 id="bpAskT">${icon('globe')}<span>${name ? `${esc(name)} ${uiText('uiBand.openbaarMaken')}` : uiText('uiBand.openbaarMaken2')}</span></h2>
      <p>${icon('warn')} <b>${uiText('firstchannel.everyone')}</b> ${uiText('uiBand.betekentIedereenMetDeLink')}</p>
      <label class="check"><input type="checkbox" id="bpOwn"><span>${uiText('uiBand.eigenWerkWeMogenDit')}<span class="small">${uiText('uiBand.geenCoverZonderToestemming')}</span></span></label>
      <div class="dlga"><button type="button" data-bp="pubno">${uiText('firstsub.cancel')}</button><button class="pri" data-bp="pubok">${uiText('uiBand.openbaarMaken2')}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    d.querySelector<HTMLButtonElement>('[data-bp=pubno]')!.onclick = () => end(false);
    d.querySelector('form')!.onsubmit = e => {
      e.preventDefault();
      if (!d.querySelector<HTMLInputElement>('#bpOwn')!.checked) { toast(uiText('uiBand.vinkEerstAanDatHet'), 5000, 'shake'); return }
      end(true);
    };
    d.onclose = () => end(false);
    showForm();
    d.querySelector<HTMLInputElement>('#bpOwn')!.focus();
  });
}

/** Pick and pin a take for the band's signed-in visitors. */
export async function pickTake(on: number[]): Promise<boolean> {
  return !!await takePicker({ purpose: 'page', on });
}

/** Read-only selection. The caller opens the take or manages its existing release. */
export async function chooseReleaseTake(existing: ReadonlySet<number>, song?: number, file?: () => void): Promise<Take | null> {
  return takePicker({ purpose: 'release', existing, song, file });
}

type TakePicker = { purpose: 'page'; on: number[] } | { purpose: 'release'; song?: number; file?: () => void; existing: ReadonlySet<number> };

function takePicker(mode: TakePicker): Promise<Take | null> {
  const who = owner(), url = location.href, release = mode.purpose === 'release';
  if (!who || !lid() || document.getElementById('bpPick')) return Promise.resolve(null);
  style();
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask');
    d.className = 'dlg bppick'; d.id = 'bpPick'; d.dataset.purpose = mode.purpose;
    d.setAttribute('aria-labelledby', 'bpPickT');
    d.innerHTML = `<form method="dialog"><h2 id="bpPickT">${icon(release ? 'send' : 'plus')}<span>${release ? uiText('uiBand.takeKiezen') : uiText('uiBand.takeKiezen')}</span></h2>
      <label class="dlgf"><span>${uiText('uiBand.zoekenOpNaamLiedjeOf')}</span><input id="bpPickQ" type="search" maxlength="200" autocomplete="off" placeholder="${uiAttribute('uiBand.bvLantaarnOfDecember')}"></label>
      <ul class="bppicklist" id="bpPickList" aria-live="polite"></ul>
      <p class="small">${release ? uiText('publish.bandPickerHint') : uiText('uiBand.gekozenTakesKunnenAndereBands')}</p>
      <div class="dlga"><button type="button" data-bp="pickno">${uiText('firstcard.close')}</button></div></form>`;
    const q = d.querySelector<HTMLInputElement>('#bpPickQ')!, list = d.querySelector<HTMLElement>('#bpPickList')!;
    const events = new AbortController();
    let seq = 0, timer = 0, rows: Take[] = [];
    const current = () => d.open && d.isConnected && who === owner() && lid() && location.href === url;
    const end = (take: Take | null) => {
      if (events.signal.aborted) return;
      events.abort(); clearTimeout(timer);
      if (d.open) d.close();
      d.remove(); resolve(take);
    };
    const cancel = () => end(null);
    for (const event of ['popstate', 'hashchange', 'pagehide']) addEventListener(event, cancel, { signal: events.signal });
    const search = async (n: number) => {
      if (!current()) return cancel();
      const query = q.value.trim();
      const r = await api<Take[]>('GET', `/api/band/page/takes?limit=20&purpose=${mode.purpose}&song=${mode.purpose === 'release' ? mode.song ?? 0 : 0}&q=${encodeURIComponent(query)}`, undefined, true);
      if (n !== seq || events.signal.aborted) return;
      if (!current()) return cancel();
      list.removeAttribute('aria-busy');
      if (!r.ok) { list.innerHTML = `<li class="small">${uiText('uiBand.zoekenLukteNiet')}</li>`; return }
      rows = r.j;
      if (!rows.length) {
        if (mode.purpose === 'release' && !query && mode.file) {
          list.innerHTML = `<li>${uiText('rs.emptyTake')} <button type="button" class="sm">${uiText('rs.file')}</button></li>`;
          list.querySelector('button')!.onclick = () => { end(null); mode.file!() };
          return;
        }
        const open = release && !query ? ` <a class="btn sm" data-pick-recordings href="/opnames">${uiText('rail.opnames')} ${icon('right')}</a>` : '';
        list.innerHTML = `<li class="small">${query ? uiText('uiBand.geenGepubliceerdeTakeGevonden') : uiText('uiBand.nogGeenGepubliceerdeTakesPubliceer')}${open}</li>`;
        return;
      }
      list.innerHTML = rows.map(t => {
        const pinned = mode.purpose === 'page' && (mode.on.includes(t.id) || t.pinned || t.public);
        const manage = mode.purpose === 'release' && mode.existing.has(t.id);
        const action = pinned ? `<span class="small bpon">${icon('check')} ${uiText('uiBand.staatErop')}</span>`
          : manage ? `<span class="small bpon">${uiText('firstday.manage')} ${icon('right')}</span>` : icon(release ? 'right' : 'plus');
        return `<li><button type="button" data-pick="${t.id}"${pinned ? ' disabled aria-disabled="true"' : ''}${manage ? ' data-manage' : ''}><span class="grow"><b>${esc(t.name)}</b>${t.subtitle ? ` <span class="small">${esc(t.subtitle)}</span>` : ''}<br><span class="small">${[day(t.day),t.studio?uiText('uiOpnames.studio'):'',t.master?uiText('songWork.master'):''].filter(Boolean).map(esc).join(' · ')}</span></span>${action}</button></li>`;
      }).join('');
    };
    q.addEventListener('input', () => {
      // Invalidate immediately, including while the new query is debouncing.
      const n = ++seq;
      rows = []; list.replaceChildren(); list.setAttribute('aria-busy', 'true');
      clearTimeout(timer); timer = window.setTimeout(() => void search(n), 150);
    });
    list.addEventListener('click', async e => {
      const t = e.target as HTMLElement;
      if (!current() || t.closest('[data-pick-recordings]')) return cancel();
      const b = t.closest<HTMLButtonElement>('[data-pick]');
      if (!b || b.disabled) return;
      const take = rows.find(row => row.id === Number(b.dataset.pick));
      if (!take) return;
      if (release) return end(take);
      b.disabled = true;
      if (await markTake(take.id, 'bands')) end(current() ? take : null); else b.disabled = false;
    });
    d.querySelector<HTMLButtonElement>('[data-bp=pickno]')!.onclick = cancel;
    d.querySelector('form')!.onsubmit = e => e.preventDefault();
    d.onclose = cancel;
    showForm();
    void search(seq);
  });
}
