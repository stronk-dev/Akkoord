import { coffeeButton } from './coffee.ts';
import { guide, subLabel } from './guide.ts';
// The Muzikantkaart (DESIGN §6.6): one per account, off
// by default, edited in Ik → Muzikantkaart (/ik/muzikantkaart). Others who
// are signed in see it in social places (Scene → Muzikanten, and any
// place that calls musicianCard), and on the musician's own page in Scene
// (/scene/muzikanten/{id}, U65): the card, Zo klinkt het, the bands on it
// with their prikbord posts, Volgen, Contact and, for a lid, Vragen om in te
// vallen. Initials of the chosen name, or with "Foto tonen" the member
// picture of the first band on the card (served by a card-scoped route,
// never an account-level picture); other bands only when ticked.

import { $, api, app, bp, esc, modal, toast, nav, uid, may, homeOnly, musician, suggestedInstruments } from './core.ts';
import { icon } from './icons.ts';
import { instSelect, instValue, instStyle, wireInst, instOptions, OTHER } from './instpick.ts';
import { partWord } from '../music/instruments.ts';
import { settingsReady } from './prefs.ts';
import { roleIcon } from './roleicon.ts';
import { avatarColor, avatarUrl, initials } from './avatar.ts';
import { regionOptions, regionName, loadRegions } from './regions.ts';
import { reportButton } from './report.ts';
import { followButton } from './volgen.ts';
import { bindChannel } from './releaseinfo.ts';
import { cardMusic, publishPanel, type CardChannel } from './cardpublish.ts';
import { playedHint } from './samen.ts';
import { cardPrikbord, postItems, type Post } from './prikbord.ts';
import { showOptIn, listOf } from './invaller.ts';
import { tunebook } from './repertoire.ts';
import { eventPath } from './destinations.ts';

export interface Level { step: string; line?: string }
export interface PublicCard {
  id: number; name: string; instruments: string[]; region?: string; region_name?: string; genres: string[]; availability?: string; about?: string;
  bands: { id: number; name: string }[]; mine?: boolean; photo?: string; played_with?: boolean; followed?: boolean; levels?: Record<string, Level>;
}
interface MyCard { id?: number; on: boolean; name: string; instruments: string[]; region: string; genres: string[]; availability: string; about: string; bands: number[]; photo: boolean; levels: Record<string, Level>; sample: number; sample_rec: number; sample_own: number }
interface OwnRec { id: number; upload: boolean; name: string; day: string; audio: string; shareable: boolean }
interface Own { recordings: OwnRec[] }
interface Sample { id: number; band: number; band_name: string; title: string; day: string }
interface InvalEvent { id: number; day: string; part: string; start?: string; kind: string; place?: string }
interface Inval { can: { ok: boolean; message?: string }; events: InvalEvent[]; band: string; instruments: string[]; regions: { id: string; name: string }[]; region: string; ask_max: number }
import { mountVideos, mountShown, type ShownVideo } from './videos.ts';
interface Page extends CardChannel { videos?: ShownVideo[]; card: PublicCard; posts: Post[]; contact?: boolean; inval?: Inval; sample?: { id: number; title: string; band_name: string; day: string; audio: string; page: string; duration?: number; own?: boolean; peaks?: number[] } }

/** The four steps of a level, in words (never a number), lowest first. */
export const STEPS: [string, string][] = [['leert', 'Aan het leren'], ['speelt', 'Speelt mee'], ['podium', 'Speelt op podia'], ['ervaren', 'Ervaren']];
const stepWord = (s: string) => STEPS.find(x => x[0] === s)?.[1] ?? '';
const dots = (s: string) => {
  const n = STEPS.findIndex(x => x[0] === s) + 1;
  return n ? `<b class="mkdots" aria-hidden="true">${STEPS.map((_, i) => `<i${i < n ? ' class="on"' : ''}></i>`).join('')}</b>` : '';
};

const MK_CSS = `
#mkSuggest button{min-height:44px;min-width:44px;white-space:normal;overflow-wrap:anywhere}
.mkcard .mkname{color:inherit;text-decoration:none}.mkcard a.mkname:hover{text-decoration:underline}
.mkchips span{display:inline-flex;align-items:center;gap:6px}
.mkdots{display:inline-flex;gap:2px;font-weight:400}.mkdots i{width:6px;height:6px;border-radius:50%;background:color-mix(in srgb,var(--ink) 18%,transparent)}.mkdots i.on{background:var(--acc)}
.mklevels{list-style:none;margin:4px 0;padding:0;display:grid;gap:4px}
.mklevels li{display:grid;grid-template-columns:minmax(70px,auto) auto minmax(0,1fr);gap:4px 10px;align-items:center;font-size:14px}
.mklevels .mkdots i{width:16px;height:5px;border-radius:3px}
.mklevels .small{color:var(--mut)}
.mkcard .acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
@media (max-width:560px){#mkList .mkcard{flex-wrap:wrap}#mkList .mkcard .acts{flex-basis:100%;justify-content:flex-start;padding-left:60px}}
.mklvedit{border:0;margin:0;padding:0;display:grid;gap:6px}
.mkinsts{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 6px}.mkinst{display:inline-flex;align-items:center;gap:4px;padding:2px 2px 2px 8px;border:1px solid var(--line);border-radius:999px;background:var(--card)}.mkinst .ic{width:16px;height:16px}.mkinst button{min-height:32px;min-width:32px;border:0;background:none}
.mklvedit legend{font-size:12.5px;font-weight:600;color:var(--mut);padding:0;margin-bottom:2px}
.mklvrow{display:grid;grid-template-columns:minmax(80px,140px) minmax(130px,190px) minmax(0,1fr);gap:6px 8px;align-items:center}
.mklvrow b{font-weight:600;overflow:hidden;text-overflow:ellipsis}
@media (max-width:560px){.mklvrow{grid-template-columns:1fr 1fr}.mklvrow input{grid-column:1/-1}}

.mppage{display:grid;gap:14px;max-width:1080px;grid-template-columns:minmax(0,1fr)}
.mppage:has(.mpchannel),#ikCard{container-type:inline-size}
.mplayout{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}
.mplayout>*{min-width:0;display:grid;gap:12px}
#vIk .pagewrap:has(#ikCard:not([hidden])){max-width:1180px;grid-template-columns:minmax(0,1fr)}
@container(min-width:820px){
  .mplayout:has(.mpchannel:not([hidden])){grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:32px}
  .mplayout .mpchannel{border-left:1px solid var(--line);padding-left:24px}
}
.mpchannel{display:grid;gap:18px;min-width:0;overflow-wrap:anywhere;align-content:start}
@container (max-width:759px){.mplayout:has(#mpChannel [data-channel-play]) #mpChannel{order:-1}}
.mpchannel h3,.mpchannel p{margin:0}
.mpchannel :is(button,.btn){min-height:44px}
.mpchannel select,.mpchannel textarea{width:100%;min-width:0}
.mpchannel form,.mpchannel details[open]>*{display:grid;gap:8px;min-width:0;margin:0}
.mpchannel summary{display:flex;align-items:center;gap:8px;cursor:pointer;min-height:44px;font-weight:650}
.mpchannel summary::after{content:'+';margin-left:auto}.mpchannel [open]>summary::after{content:'−'}
.mpchannel .mptrack{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)}
.mpchannel .mptrack span.grow{flex:1 1 144px;min-width:0}
.mpchannel audio{width:100%;height:44px}
.mpchannel .mptrack a{display:inline-flex;align-items:center;min-height:44px}
.mpchannel #mkCompose{border-top:1px solid var(--line);padding-top:14px}

.mphero{display:grid;gap:10px;border:1px solid var(--line);border-radius:16px;padding:16px;background:var(--card)}
.mphero .mkcard .mkav{--s:64px!important;width:64px;height:64px;font-size:22px}
.mphero .mkcard b.mkn{font-size:20px}
.mpacts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.mpacts .sp{flex:1}
.mpsec{display:grid;gap:8px}
.mpsec h3{margin:0;font-size:15px;display:flex;gap:6px;align-items:center}
.mpsample{display:grid;gap:6px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--bg)}
.mpsample audio{width:100%}
.mkwave{display:block;width:100%;height:28px;color:var(--mut)}
#mkListen audio{width:100%;height:40px}
.mpbands{display:flex;flex-wrap:wrap;gap:6px}
.mpfine{font-size:12px;color:var(--mut);margin:0}
.ivcard{display:grid;gap:10px}
.ivcard .ivchips{display:flex;flex-wrap:wrap;gap:6px}
.ivcard .ivchip{min-height:32px;padding:0 12px;border-radius:999px;font-size:13px}
.ivcard .ivchip[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.ivcard label{display:grid;gap:4px;font-size:12.5px;font-weight:600;color:var(--mut)}
.ivcard label select,.ivcard label textarea{font-weight:400;color:var(--ink);width:100%}
`;
function css() {
  if (document.getElementById('mkCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'mkCss', textContent: MK_CSS }));
}

/** A card as others see it (the photo when ticked, else initials). page: the
 *  musician's own page (levels in full, no actions on the card itself). */
export function musicianCard(c: PublicCard, preview = false, page = false) {
  css();
  const lv = c.levels ?? {};
  const chips = [...c.instruments.map(x => `<span>${esc(x)}${page ? '' : dots(lv[x]?.step ?? '')}</span>`), c.region_name ? `<span class="mkreg">${esc(c.region_name)}</span>` : ''].join('');
  const levels = page ? c.instruments.filter(x => lv[x]) : [];
  const name = `<b class="mkn">${esc(c.name)}</b>`;
  const ask = !c.mine && !preview && !page && may('beheer') ? `<button type="button" class="sm" data-mk="inval" data-card="${c.id}" data-name="${esc(c.name)}">${icon('users')} Vragen om in te vallen</button>` : '';
  return `<div class="mkcard" data-card="${c.id}">${c.photo ? `<img class="av mkav" src="${esc(preview ? c.photo : bp(c.photo))}" alt="" width="48" height="48" style="--s:48px" decoding="async" draggable="false">`
    : `<span class="av mkav" aria-hidden="true" style="--s:48px;--av:${avatarColor(-1000 - c.id)}">${esc(initials(c.name))}</span>`}
    <span class="grow">${preview || page || !c.id ? name : `<a class="mkname" href="/scene/muzikanten/${c.id}">${name}</a>`}${c.mine ? ' <span class="small">(jij)</span>' : ''}${playedHint(c.played_with)}
    ${chips ? `<span class="mkchips">${chips}</span>` : ''}
    ${levels.length ? `<ul class="mklevels" aria-label="Niveau per instrument">${levels.map(x => `<li><span>${esc(x)}</span>${dots(lv[x].step)}<span class="small">${esc(stepWord(lv[x].step))}${lv[x].line ? ` · ${esc(lv[x].line)}` : ''}</span></li>`).join('')}</ul>` : ''}
    ${c.genres.length ? `<span class="small mkline">${esc(c.genres.join(', '))}</span>` : ''}
    ${c.availability ? `<span class="small mkline">${icon('calendar')} ${esc(c.availability)}</span>` : ''}${c.about ? `<span class="small mkline">${esc(c.about)}</span>` : ''}
    ${c.bands.length ? `<span class="small mkline">Speelt in ${c.bands.map(b => `<a href="/scene/bands/${b.id}">${esc(b.name)}</a>`).join(', ')}</span>` : ''}</span>${c.mine || preview || page ? '' : `<span class="acts">${ask}${coffeeButton(c.name, { card: c.id })}${followButton('card', c.id, !!c.followed, c.name)}${reportButton('card', c.id).replace('class="ctxi"', 'class="sm"')}</span>`}</div>`;
}

/** The list for a social place: every card that is on. */
export async function musicianList(el: HTMLElement) {
  const r = await api<PublicCard[]>('GET', '/api/muzikanten', undefined, true);
  if (!el.isConnected) return;
  if (!r.ok) { el.innerHTML = '<p class="small">Muzikanten laden lukt nu niet.</p>'; return }
  if (!r.j.length) { el.innerHTML = '<p class="small" id="mkList">Nog niemand heeft een Muzikantkaart aangezet.</p>'; return }
  el.innerHTML = '<div id="mkViews"></div><ul class="tkcards" id="mkList"></ul>';
  const list = el.querySelector<HTMLElement>('#mkList')!;
  guide(el.querySelector<HTMLElement>('#mkViews')!, list, r.j, true, results => {
    list.innerHTML = results.map(c => `<li>${musicianCard(c)}</li>`).join('') ||
      '<li class="small">Geen muzikanten gevonden. Probeer minder filters.</li>';
  });
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mk=inval]');
    if (b) askInval(+b.dataset.card!, b.dataset.name!);
  };
}

// ---------- the page per musician (Scene, U65) ----------

const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
const KIND_NL: Record<string, string> = { optreden: 'Optreden', repetitie: 'Repetitie' };

/** Scene → Muzikanten → a name: the musician's page. */
export async function showMusician(main: HTMLElement, id: number) {
  if (!musician() && !homeOnly()) {
    const r = await api<{ name: string; followed: boolean; posts: CardChannel['channel_posts']; releases: CardChannel['releases']; public_url?: string }>('GET', `/api/muzikanten/${id}/channel`, undefined, true);
    if (!main.isConnected) return;
    main.innerHTML = `<header><a class="sm btn tkback" href="/scene/luisteren" aria-label="Terug naar Luisteren">${icon('back')}</a><h2>${esc(r.ok ? r.j.name : 'Muzikant')}</h2></header>`;
    if (!r.ok) { main.insertAdjacentHTML('beforeend', '<p>Hier is geen muziek of bericht voor je beschikbaar.</p>'); return }
    css();
    main.insertAdjacentHTML('beforeend', followButton('card', id, r.j.followed, r.j.name) + cardMusic({ ...r.j, channel_posts: r.j.posts }));
    bindChannel(main, r.j.releases, r.j.followed);
    return;
  }
  css();
  const back = `<a class="sm btn tkback" href="/scene/muzikanten" aria-label="Terug naar Muzikanten">${icon('back')}</a>`;
  main.innerHTML = `<header>${back}${icon('user')}<h2>Muzikant</h2></header><p class="small">Laden…</p>`;
  const r = await api<Page>('GET', `/api/muzikanten/${id}`, undefined, true);
  if (!main.isConnected) return;
  if (!r.ok) {
    main.innerHTML = `<header>${back}${icon('user')}<h2>Muzikant</h2></header><p class="tkpanel" id="mpGone">Deze Muzikantkaart staat uit of bestaat niet (meer).</p>`;
    return;
  }
  const p = r.j, c = p.card;
  document.title = `${c.name} · Muzikanten · Akkoord`;
  const s = p.sample;
  main.innerHTML = `<header>${back}${icon('user')}<h2 id="mpTitle">${esc(c.name)}</h2></header>
    <div class="mppage" id="mpPage" data-card="${c.id}">
      <div class="mplayout"><div><section class="mphero">${musicianCard(c, false, true)}
        <div class="mpacts">${c.mine ? `<a class="btn sm" href="/ik/muzikantkaart">${icon('pencil')} Mijn Muzikantkaart</a>` : `
          ${p.inval ? `<button class="pri" id="mpInval">${icon('users')} Vragen om in te vallen</button>` : ''}
          ${coffeeButton(c.name, { card: c.id })}
          ${p.contact ? `<button id="mpContact">${icon('chat')} Contact</button>` : ''}
          ${followButton('card', c.id, !!c.followed, c.name, '')}<span class="sp"></span>${reportButton('card', c.id).replace('class="ctxi"', 'class="sm"')}`}</div>
      </section>
      ${s ? `<section class="mpsec" id="mpSample"><h3>${icon('play')} Zo klinkt het</h3>
        <div class="mpsample"><span><b>${esc(s.title)}</b> <span class="small">· ${s.own ? 'eigen opname' : esc(s.band_name)} · ${esc(longDay(s.day))}</span></span>
          ${s.own ? waveSvg(s.peaks, 'mpWave') : ''}<audio controls preload="none" src="${esc(bp(s.audio))}"></audio>
          ${s.own ? '' : `<a class="small" href="${esc(s.page)}">Naar de uitgave</a>`}</div></section>` : ''}
      ${p.videos?.length ? '<section class="mpsec" id="mpVideos"></section>' : ''}
      ${c.bands.length ? `<section class="mpsec" id="mpBands"><h3>${icon('people')} Speelt in</h3>
        <div class="mpbands">${c.bands.map(b => `<a class="btn sm" href="/scene/bands/${b.id}">${esc(b.name)}</a>`).join('')}</div></section>` : ''}
      ${p.posts.length ? `<section class="mpsec" id="mpPosts"><h3>${icon('flag')} Op het prikbord</h3><ul class="pklist">${postItems(p.posts)}</ul></section>` : ''}
      <p class="mpfine">${c.mine ? 'Je kiest zelf wat je hier deelt.' : 'Op de kaart staat wat ' + esc(c.name) + ' zelf deelt.'} Beschikbaarheid is alleen te zien voor wie inlogt.</p>
      </div>${cardMusic(p)}</div>
    </div>`;
  if (p.videos?.length) mountShown($('mpVideos'), p.videos);
  bindChannel(main, p.releases, c.followed);
  if (p.inval) $('mpInval').onclick = () => askInval(c.id, c.name, p);
  if (p.contact) $('mpContact').onclick = () => contact(c);
}

/** Contact from a musician's page: one message; the other accepts, ignores or blocks. */
function contact(c: PublicCard) {
  const d = document.createElement('dialog'), hid = 'mpc' + uid();
  d.className = 'dlg'; d.setAttribute('aria-labelledby', hid);
  d.innerHTML = `<form method="dialog" id="mpContactForm"><h2 id="${hid}">${icon('chat')}<span>Contact met ${esc(c.name)}</span></h2>
    <p class="small">Eén bericht. ${esc(c.name)} accepteert, negeert of blokkeert; pas als ${esc(c.name)} accepteert, praten jullie verder in een gesprek. Je hoort niet of het genegeerd wordt.</p>
    <label class="dlgf">Bericht<textarea name="text" rows="4" maxlength="500" required placeholder="Wie je bent en waarom je ${esc(c.name)} wilt spreken"></textarea></label>
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" value="ok">${icon('send')} Versturen</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!, end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    const text = (f.elements.namedItem('text') as HTMLTextAreaElement).value.trim();
    if (!text) return;
    const r = await api('POST', '/api/contact', { card: c.id, text });
    end();
    toast(r.ok ? `Verstuurd. Accepteert ${c.name}, dan vind je het gesprek onder Overleg → Gesprekken.`
      : r.j?.reach ? r.j.message : r.j?.closed ? `${c.name} neemt geen contactverzoeken aan.` : r.j?.already ? `Jullie kunnen elkaar al bereiken: jullie delen een band of ruimte.`
      : r.j?.sent ? 'Je vroeg dit al eerder.' : r.status === 429 ? 'Genoeg verzoeken voor vandaag. Morgen kan het weer.' : 'Versturen lukte niet.', 6000, r.ok ? 'nod' : 'shake');
  };
  d.showModal();
  f.querySelector('textarea')!.focus();
}

/** Vragen om in te vallen from a card: the invallerlijst request, pre-filled
 *  with the card's instrument and region; that person is asked first when the
 *  list's own rules let them be asked at all (the server decides, nobody learns whether). */
async function askInval(id: number, name: string, page?: Page) {
  if (!page) {
    const r = await api<Page>('GET', `/api/muzikanten/${id}`, undefined, true);
    if (!r.ok || !r.j.inval) { toast('Dat kan nu niet.', 4000, 'shake'); return }
    page = r.j;
  }
  const iv = page.inval!, c = page.card;
  const picked = new Set<string>();
  for (const x of c.instruments) for (const y of listOf(x, iv.instruments).slice(0, 1)) picked.add(y);
  if (picked.size > 1) { const first = [...picked][0]; picked.clear(); picked.add(first) }
  const chips = [...new Set([...c.instruments.flatMap(x => listOf(x, iv.instruments))])];
  const d = document.createElement('dialog'), hid = 'mpi' + uid();
  d.className = 'dlg'; d.setAttribute('aria-labelledby', hid);
  const evs = iv.events;
  const body = !iv.can.ok ? `<p class="small" id="mpInvalWhy">${esc(iv.can.message ?? 'Dat kan nu niet.')}</p>`
    : !evs.length ? `<p class="small" id="mpInvalNone">${esc(iv.band)} heeft geen bevestigd optreden of repetitie gepland. Zet er eerst een vast in de agenda.</p>`
    : `<div class="ivcard">
      <label>Wanneer<select name="event">${evs.map(e => `<option value="${e.id}" data-day="${esc(e.day)}">${esc(KIND_NL[e.kind] ?? e.kind)} · ${esc(longDay(e.day))}${e.start ? ` ${esc(e.start)}` : `, ${esc(e.part)}`}${e.place ? ` · ${esc(e.place)}` : ''}</option>`).join('')}</select></label>
      <fieldset class="mklvedit"><legend>Welk instrument</legend><div class="ivchips" role="group">${chips.map(x => `<button type="button" class="ivchip" data-chip="${esc(x)}" aria-pressed="${picked.has(x)}">${esc(x)}</button>`).join('')}
        <select data-more aria-label="Ander instrument"><option value="">Ander…</option>${instOptions(iv.instruments.filter(x => !chips.includes(x)))}</select></div></fieldset>
      <label>Regio<select name="region">${iv.regions.map(x => `<option value="${esc(x.id)}"${x.id === iv.region ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label>Erbij zeggen <span class="small">(optioneel)</span><textarea name="note" rows="2" maxlength="200" placeholder="bv. covers, twee sets, soundcheck 19:00"></textarea></label>
      <p class="small">We vragen ${esc(name)} als eerste, als ${esc(name)} op de invallerlijst staat voor dit instrument en die dag vrij is. Verder vragen we anderen van de lijst in deze regio die vrij zijn, hoogstens ${iv.ask_max}. Jullie zien alleen wie Kan zegt; nooit wie bezet is.</p></div>`;
  d.innerHTML = `<form method="dialog" id="mpInvalForm"><h2 id="${hid}">${icon('users')}<span>${esc(name)} vragen om in te vallen</span></h2>
    ${body}
    <div class="dlga"><button type="button" value="">${iv.can.ok && evs.length ? 'Annuleren' : 'Sluiten'}</button>${iv.can.ok && evs.length ? `<button class="pri" value="ok">${icon('send')} Vragen</button>` : !evs.length && iv.can.ok ? `<a class="btn pri" href="/planner">${icon('calendar')} Naar de planner</a>` : ''}</div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!, end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-chip]');
    if (!b) return;
    const x = b.dataset.chip!;
    if (picked.has(x)) picked.delete(x); else picked.add(x);
    b.setAttribute('aria-pressed', String(picked.has(x)));
  };
  f.onchange = e => {
    const t = e.target as HTMLSelectElement;
    if (!t.matches('[data-more]') || !t.value) return;
    picked.add(t.value);
    t.insertAdjacentHTML('beforebegin', `<button type="button" class="ivchip" data-chip="${esc(t.value)}" aria-pressed="true">${esc(t.value)}</button>`);
    t.querySelector(`option[value="${CSS.escape(t.value)}"]`)?.remove(); t.value = '';
  };
  f.onsubmit = async e => {
    e.preventDefault();
    if (!picked.size) { toast('Kies welk instrument jullie missen.', 3500, 'shake'); return }
    const sel = f.elements.namedItem('event') as HTMLSelectElement, ev = +sel.value, day = sel.selectedOptions[0]?.dataset.day;
    const btn = f.querySelector<HTMLButtonElement>('.pri')!;
    btn.disabled = true;
    const r = await api('POST', `/api/planner/events/${ev}/invaller`, { instruments: [...picked], region: (f.elements.namedItem('region') as HTMLSelectElement).value,
      note: (f.elements.namedItem('note') as HTMLTextAreaElement).value, card: id });
    btn.disabled = false;
    if (!r.ok) { toast(r.j?.message ?? 'Vragen lukte niet.', 6000, 'shake'); return }
    end();
    toast('Gevraagd. Wie kan, zie je bij het optreden in de agenda.', 6000, 'nod');
    nav(eventPath(day, ev));
  };
  d.showModal();
}

// ---------- Ik → Muzikantkaart ----------

/** A small decorative waveform from int8 min/max pairs. */
function waveSvg(peaks: number[] | undefined, id: string) {
  if (!peaks || peaks.length < 4) return '';
  const n = peaks.length / 2, w = 2, top = Math.max(8, ...peaks.map(Math.abs)); // scaled to the loudest moment
  return `<svg class="mkwave" id="${id}" viewBox="0 0 ${n * w} 32" preserveAspectRatio="none" aria-hidden="true">${Array.from({ length: n }, (_, i) => {
    const lo = peaks[2 * i], hi = peaks[2 * i + 1], h = Math.max(1, (hi - lo) / (2 * top) * 30);
    return `<rect x="${i * w}" y="${(16 - h / 2).toFixed(1)}" width="${w * 0.7}" height="${h.toFixed(1)}" fill="currentColor"/>`;
  }).join('')}</svg>`;
}

const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

export async function showCardEditor() {
  css();
  const el = $('ikCard');
  const [r] = await Promise.all([api<{ card: MyCard; bands: { id: number; name: string }[]; samples: Sample[]; own?: Own }>('GET', '/api/me/muzikantkaart?library=1'), loadRegions(), settingsReady()]);
  if (!r.ok) { el.innerHTML = '<h2>Muzikantkaart</h2><p class="small">Je Muzikantkaart komt er zodra een band je heeft toegelaten.</p>'; return }
  const c = r.j.card, bands = r.j.bands, samples = r.j.samples ?? [];
  const own = r.j.own;
  const levels: Record<string, Level> = { ...(c.levels ?? {}) };
  el.innerHTML = `<h2>Muzikantkaart</h2>
    <p class="small">Eén kaart voor jou, los van je bands: wat je speelt, waar en wanneer je kunt. Andere muzikanten op deze server (ingelogd) zien hem onder Scene → Muzikanten, met een eigen pagina. Standaard staat hij uit. Hij toont je beginletters (of je foto, als je dat aanvinkt) en alleen de bands die je hieronder aanvinkt.</p>
    <div class="mplayout"><div>${!c.on && location.hash.startsWith('#mkChannel') ? '<p id="mkPublishHint">Om je opname uit te brengen moet je eerst je Muzikantkaart aanzetten en bewaren.</p>' : ''}<div class="mkpreview" id="mkPreview" aria-live="polite"></div>
    <form id="mkForm" class="form">
      <label class="check"><input type="checkbox" name="on" id="mkOn"${c.on ? ' checked' : ''}><span>Mijn Muzikantkaart laten zien<span class="small">Uit: niemand ziet hem.</span></span></label>
      <div class="field-pair">
        <label class="field"><span>Naam op de kaart</span><input name="name" maxlength="40" value="${esc(c.name)}"></label>
        <div class="field"><span id="mkInstL">Instrumenten</span><div class="mkinsts" id="mkInsts" role="list" aria-labelledby="mkInstL"></div>
          <div class="row" id="mkSuggest" hidden></div>
          ${instSelect({ name: 'addinst', as: 'part', empty: 'Instrument toevoegen…', label: 'Instrument toevoegen' })}
          <input type="hidden" name="instruments" value="${esc(c.instruments.join(', '))}"></div>
      </div>
      <fieldset class="mklvedit" id="mkLevels"></fieldset>
      <div class="field-pair">
        <label class="field"><span>Regio</span><select name="region">${regionOptions(c.region)}</select></label>
        <label class="field"><span>Genres</span><input name="genres" maxlength="200" value="${esc(c.genres.join(', '))}" placeholder="bv. folk, funk"></label>
      </div>
      <label class="field"><span>Wanneer kun je</span><input name="availability" maxlength="200" value="${esc(c.availability)}" placeholder="bv. doordeweeks 's avonds, niet in juli"><span class="small">Wat je hier typt. Akkoord haalt niets uit je agenda.</span></label>
      <div class="row"><button type="button" class="sm" id="mkSubLabel"></button>
        <span class="small">Met #invaller vinden muzikanten je via het filter Invallers in de Gids. De invallerlijst staat hier los van.</span></div>
      <label class="field"><span>Over jou</span><textarea name="about" maxlength="400" rows="3">${esc(c.about)}</textarea></label>
      <fieldset class="mkbands"><legend class="small">Bands op de kaart (standaard geen)</legend>${bands.map(b => `<label class="check"><input type="checkbox" name="band" value="${b.id}"${c.bands.includes(b.id) ? ' checked' : ''}><span>${esc(b.name)}</span></label>`).join('')}</fieldset>
      <label class="field" id="mkSampleField"><span>Zo klinkt het</span><select name="sample" id="mkSample"></select><span class="small" id="mkSampleHint"></span></label>
      ${own ? `<div id="mkListen"></div><a id="mkLibrary" href="/ik/opnames">Naar Mijn opnames ›</a>` : ''}
      <label class="check"><input type="checkbox" name="photo" id="mkPhoto"${c.photo ? ' checked' : ''}><span>Foto tonen<span class="small">Je foto uit de eerste band die je hierboven aanvinkt. Uit: je beginletters. <a href="/ik/profiel" id="mkPhotoSet">Foto kiezen of maken</a> doe je bij Jij in je band.</span></span></label>
      <div class="actions"><button class="pri">${icon('check')} Bewaren</button></div>
    </form>
    ${c.id ? `<p class="small mkdelp"><button type="button" class="sm" id="mkDelete">${icon('x')} Kaart verwijderen…</button> Je opnames blijven bewaard bij Mijn opnames.</p>` : ''}
    </div><section id="mkChannel" class="mpchannel" aria-label="Mijn kanaal" hidden></section></div>
    <section id="mkVideos"></section>
    <section id="ivOptIn" class="mkinval" hidden></section>
    <section id="rpOwnBox" hidden></section>
    <section id="mkPrikbord" class="mkprik" hidden></section>`;
  void publishPanel($('mkChannel'), c.on, own?.recordings ?? []);
  mountVideos($('mkVideos'), 'card');
  const f0 = $<HTMLFormElement>('mkForm');
  const v = (n: string) => (f0.elements.namedItem(n) as HTMLInputElement).value;
  const ticked = () => [...f0.querySelectorAll<HTMLInputElement>('[name=band]:checked')].map(x => +x.value);
  // Niveau per instrument: one row per instrument on the card, optional.
  let shownInsts = '';
  // Instrumenten: chips from the one list (instpick.ts), kept in the hidden field as "bas, zang".
  const instField = f0.elements.namedItem('instruments') as HTMLInputElement;
  const setInsts = (xs: string[]) => { instField.value = [...new Set(xs)].slice(0, 12).join(', '); f0.dispatchEvent(new Event('input')) };
  const addInst = (x: string) => { if (x) setInsts([...list(v('instruments')), x]) };
  const suggestions = suggestedInstruments();
  const drawLevels = () => {
    shownInsts = v('instruments');
    const insts = list(shownInsts);
    const known = new Set(insts.map(partWord));
    const remaining = suggestions.filter(x => !known.has(x));
    const offer = $('mkSuggest');
    offer.hidden = !remaining.length || insts.length >= 12;
    offer.innerHTML = `<span class="small">Uit je profiel</span>${remaining.map(x =>
      `<button type="button" class="sm" data-addinst="${esc(x)}">${icon('plus')} ${esc(x)}</button>`).join('')}`;
    $('mkInsts').innerHTML = insts.map(x => `<span class="mkinst" role="listitem">${roleIcon(x)}${esc(x)}<button type="button" class="sm" data-rminst="${esc(x)}" aria-label="${esc(x)} weghalen">${icon('x')}</button></span>`).join('') || '<span class="small">Nog geen instrument.</span>';
    $('mkLevels').innerHTML = insts.length ? `<legend>Niveau per instrument <span class="small">(niet verplicht, in woorden)</span></legend>${insts.map(x => `<div class="mklvrow" data-lvinst="${esc(x)}"><b>${esc(x)}</b>
      <select data-lv="step" aria-label="Niveau ${esc(x)}"><option value="">Niet invullen</option>${STEPS.map(([k, w]) => `<option value="${k}"${levels[x]?.step === k ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>
      <input data-lv="line" maxlength="60" aria-label="Over ${esc(x)}" placeholder="bv. tweede stem, alleen akoestisch" value="${esc(levels[x]?.line ?? '')}"${levels[x]?.step ? '' : ' hidden'}></div>`).join('')}` : '';
  };
  // Preview only the selected recording. The two sources have independent ids.
  const key = (x: OwnRec) => (x.upload ? 'o:' : 'd:') + x.id;
  const listen = () => {
    if (!own) return;
    const x = own.recordings.find(r => key(r) === v('sample'));
    $('mkListen').innerHTML = x ? `<audio controls preload="none" aria-label="${esc(x.name)}" src="${esc(bp(x.audio))}"></audio>` : '';
  };
  const drawSample = (keep: string) => {
    const t = ticked(), opts = samples.filter(s => t.includes(s.band)), mine = (own?.recordings ?? []).filter(x => x.shareable);
    $('mkSample').innerHTML = `<option value="">Geen</option>${mine.length ? `<optgroup label="Mijn opnames">${mine.map(x => `<option value="${key(x)}"${key(x) === keep ? ' selected' : ''}>${esc(x.name || 'Opname')} · ${esc(x.day)}</option>`).join('')}</optgroup>` : ''}${opts.length ? `<optgroup label="Uitgaven van je bands">${opts.map(s => `<option value="r:${s.id}"${'r:' + s.id === keep ? ' selected' : ''}>${esc(s.title)} · ${esc(s.band_name)}</option>`).join('')}</optgroup>` : ''}`;
    $('mkSampleHint').textContent = mine.length || opts.length ? 'Kies één opname of uitgave. Na het bewaren hoort iedereen die je kaart ziet de hele opname.'
      : own ? 'Voeg een bestand toe bij Mijn opnames of kies een uitgave van een band op je kaart.' : 'Kies een uitgave van een band op je kaart.';
    listen();
  };
  const availability = f0.elements.namedItem('availability') as HTMLInputElement;
  const label = $<HTMLButtonElement>('mkSubLabel');
  label.onclick = () => {
    const text = availability.value;
    const next = subLabel.test(text) ? text.replace(/(^|\s)#invaller(?=\s|$)/gi, '').trim() : (text.trimEnd() + ' #invaller').trimStart();
    if (next.length > availability.maxLength) {
      toast('Maak bij ‘Wanneer kun je’ wat ruimte voor #invaller.');
      availability.focus();
      return;
    }
    availability.value = next;
    availability.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const preview = () => {
    label.textContent = subLabel.test(availability.value) ? '#invaller weghalen' : '#invaller toevoegen';
    const on = $<HTMLInputElement>('mkOn').checked, t = ticked();
    const me = app.me, photo = $<HTMLInputElement>('mkPhoto').checked && t.length && me?.avatar && me.workspace.id === t[0] ? bp(avatarUrl(me.id, me.avatar)) : '';
    const card: PublicCard = { id: 0, name: v('name').trim() || '…', instruments: list(v('instruments')), region_name: regionName(v('region')), genres: list(v('genres')), availability: v('availability'), about: v('about'),
      bands: bands.filter(b => t.includes(b.id)), mine: true, photo: photo || undefined, levels };
    $('mkPreview').innerHTML = `<p class="small">${icon(on ? 'eye' : 'lock')} ${on ? 'Zo zien andere muzikanten je kaart' : 'Zo zou je kaart eruitzien. Hij staat uit: niemand ziet hem.'}</p>${musicianCard(card, true)}`;
  };
  drawLevels(); drawSample(c.sample_rec ? 'o:' + c.sample_rec : c.sample_own ? 'd:' + c.sample_own : c.sample ? 'r:' + c.sample : '');
  f0.addEventListener('input', e => {
    const t = e.target as HTMLInputElement, row = t.closest<HTMLElement>('.mklvrow');
    if (row) { const x = row.dataset.lvinst!; if (t.dataset.lv === 'line' && levels[x]) levels[x].line = t.value }
    if (!row && v('instruments') !== shownInsts) drawLevels();
    preview();
  });
  instStyle(); wireInst(f0);
  f0.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (e.key === 'Enter' && t.matches('.instother')) { e.preventDefault(); t.dispatchEvent(new Event('change', { bubbles: true })) }
  });
  f0.addEventListener('click', e => {
    const add = (e.target as HTMLElement).closest<HTMLElement>('[data-addinst]');
    if (add) { addInst(add.dataset.addinst!); return }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rminst]');
    if (b) setInsts(list(v('instruments')).filter(x => x !== b.dataset.rminst));
  });
  f0.addEventListener('change', e => {
    const t = e.target as HTMLSelectElement, row = t.closest<HTMLElement>('.mklvrow');
    const pick = f0.querySelector<HTMLSelectElement>('select[name=addinst]')!;
    if ((t === pick && t.value && t.value !== OTHER) || t.matches?.('.instother')) {
      addInst(instValue(pick, 'part'));
      pick.value = ''; const box = pick.parentElement!.querySelector<HTMLInputElement>('.instother')!; box.value = ''; box.hidden = true;
      return;
    }
    if (row && t.dataset.lv === 'step') {
      const x = row.dataset.lvinst!, line = row.querySelector<HTMLInputElement>('[data-lv=line]')!;
      if (t.value) levels[x] = { step: t.value, line: line.value }; else delete levels[x];
      line.hidden = !t.value;
    }
    if (t.name === 'band') drawSample(v('sample'));
    if (t.name === 'sample') listen();
    if (!row && v('instruments') !== shownInsts) drawLevels();
    preview();
  });
  preview();
  showOptIn($('ivOptIn'), [...c.instruments, ...suggestions]);
  tunebook($('rpOwnBox'));
  cardPrikbord($('mkPrikbord'));
  document.getElementById('mkDelete')?.addEventListener('click', async () => {
    const n = own?.recordings.length ?? 0;
    const kept = n ? `<b>Je ${n === 1 ? 'eigen opname blijft' : n + ' eigen opnames blijven'}</b> bij Ik → Mijn opnames, alleen voor jou.` : '';
    if (!await modal({ title: 'Kaart verwijderen?', icon: 'warn', ok: 'Kaart verwijderen',
      note: `Je kaart, je openbare pagina, je uitgaven, je volgers en je berichten met reacties verdwijnen. Andere muzikanten vinden je niet meer onder Scene → Muzikanten. Dit kan niet ongedaan. ${kept}
        <br>Alleen even onzichtbaar? Zet dan <b>Mijn Muzikantkaart laten zien</b> uit: dan blijft alles staan.` })) return;
    const d = await api('DELETE', '/api/me/muzikantkaart');
    toast(d.ok ? (n ? 'Je kaart is weg. Je eigen opnames staan er nog.' : 'Je kaart is weg.') : 'Verwijderen lukte niet.', 4000, d.ok ? 'nod' : 'shake');
    if (d.ok) void refreshMusician();
    if (d.ok) void showCardEditor();
  });
  $('mkForm').onsubmit = async e => {
    e.preventDefault();
    const insts = list(v('instruments'));
    const body = { on: $<HTMLInputElement>('mkOn').checked, name: v('name'), instruments: insts, region: v('region'), genres: list(v('genres')),
      availability: v('availability'), about: v('about'), bands: ticked(), photo: $<HTMLInputElement>('mkPhoto').checked,
      levels: Object.fromEntries(Object.entries(levels).filter(([k]) => insts.includes(k))),
      sample: v('sample').startsWith('r:') ? +v('sample').slice(2) : 0, sample_own: v('sample').startsWith('d:') ? +v('sample').slice(2) : 0, sample_rec: v('sample').startsWith('o:') ? +v('sample').slice(2) : 0 };
    const s = await api('PUT', '/api/me/muzikantkaart', body);
    toast(s.ok ? (body.on ? 'Je Muzikantkaart staat aan.' : 'Bewaard. Je kaart staat uit.') : 'Bewaren lukte niet.', 3500, s.ok ? 'nod' : 'shake');
    if (s.ok) void refreshMusician(); // the card on makes a musician: the Scene's Pleinen (sceneview.ts)
    if (s.ok) { mountVideos($('mkVideos'), 'card'); if (body.on) document.getElementById('mkPublishHint')?.remove(); void publishPanel($('mkChannel'), body.on, own?.recordings ?? []); cardPrikbord($('mkPrikbord')); showOptIn($('ivOptIn'), [...body.instruments, ...suggestions]) }
  };
}

/** Whether this account is a musician everywhere (lid or invaller in any band, or the card on): the server says (store.Musician). */
async function refreshMusician() {
  const r = await api<{ musician?: boolean }>('GET', '/api/me', undefined, true);
  if (r.ok && app.me) app.me.musician = !!r.j.musician;
}
