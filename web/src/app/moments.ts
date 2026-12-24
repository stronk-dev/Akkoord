import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Moment cards (DESIGN §10.13, UX §4z, docs/SOCIAL.md §8.5): one
// calm card at the top of the Liedjes list that suggests the right
// discovery tool a day after a moment called for it. In-app only: never
// the bell, never a push, never a modal. The server decides which card (if
// any) and remembers what became of it (internal/store/moments.go); this
// file writes the words and sends the person on.
//
//   ×        close this card (it does not come back)
//   Niet nu  no tips of this kind for 30 days
//   action   go there (counts as done)
//
// The global switch, "Tips op het juiste moment", lives in Ik →
// Instellingen (momentSwitchHtml / wireMomentSwitch below).

import { t } from './i18n.ts';
import { esc, api, toast, app, nav, owner, full } from './core.ts';
import { onLive } from './live.ts';
import { songRoles } from './songroles.ts';
import { eventPath } from './destinations.ts';
import { icon } from './icons.ts';
import { row } from './settingsui.ts';

export interface MomentCard {
  kind: 'member_left' | 'gig_gap' | 'after_jam' | 'be_found' | 'sub_list' | 'prep';
  check?: 'open' | 'absent' | 'song' | 'place' | 'book' | 'clash' | 'date' | 'next';
  target?: {song:number;version?:number;set?:number;event?:number};
  start?: string;
  label?: string;
  subject: string;
  band?: string;
  name?: string;
  instruments?: string[];
  roles?: string[];
  event?: number;
  day?: string;
  part?: string;
  event_kind?: string;
  region?: string;
}

interface Action { label: string; to: string; pri?: boolean; icon?: string }
interface Words { icon: string; kicker: string; title: string; why: string; actions: Action[] }

const CSS = `
#sMoment{margin:0 0 4px;text-align:left}
.momc{position:relative;display:grid;gap:6px;padding:12px 12px 12px 14px;border:1px solid color-mix(in srgb,var(--sup) 28%,var(--line));border-radius:12px;background:color-mix(in srgb,var(--sup) 5%,var(--card));animation:momin .25s ease-out}
@keyframes momin{from{opacity:0;transform:translateY(-4px)}}
@media (prefers-reduced-motion:reduce){.momc{animation:none}}
.momk{display:flex;gap:6px;align-items:center;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--sup);padding-right:30px;min-width:0}
.momk .ic{flex:none;width:14px;height:14px}.momk span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.slist .momc h3,.momc h3{margin:0;font-size:15px;line-height:1.3;font-weight:700;color:var(--ink);text-transform:none;letter-spacing:0;text-align:left;padding-right:22px}
.momc{overflow-wrap:anywhere}
.prepChecks{display:grid;gap:4px;min-width:0}
.prepChecks summary{cursor:pointer;min-height:44px;align-content:center;font-weight:600}
.prepCheck{display:grid;grid-template-columns:minmax(0,1fr) 44px;align-items:center;gap:6px;border-top:1px solid var(--line);padding:4px 0}
.prepCheck button{background:none;border:0;min-height:44px;padding:4px}
.prepCheck button:first-child{display:grid;gap:4px;justify-items:start;white-space:normal;text-align:left;overflow-wrap:anywhere;justify-content:stretch;line-height:1.35}
.prepCheck button:hover{background:var(--card)}
.prepCheck strong .ic{width:13px;height:13px;color:var(--accent-text)}
.prepCheck small{font-weight:400;color:var(--mut)}
.momc p{margin:0;font-size:13px;line-height:1.45;color:var(--mut)}
.momx{position:absolute;top:6px;right:6px;min-height:0;width:30px;height:30px;padding:0;display:grid;place-items:center;border:0;background:none;color:var(--mut);border-radius:8px}
.momx:hover{background:color-mix(in srgb,var(--mut) 12%,transparent);color:var(--ink)}.momx .ic{width:15px;height:15px}
.moma{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px}
.moma button{min-height:32px;padding:0 10px;font-size:13px;display:inline-flex;gap:6px;align-items:center}
.moma button .ic{width:14px;height:14px}
.moma .momnot{border-color:transparent;background:none;color:var(--mut);padding:0 6px;margin-left:auto}
.moma .momnot:hover{color:var(--ink);text-decoration:underline}
@media (max-width:760px){#sMoment{margin:0 0 6px}.momc{padding:14px 14px 12px 16px}.momc h3{font-size:16px}.momc p{font-size:14px}.moma button{min-height:38px}}
`;

function css() {
  if (document.getElementById('mcCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'mcCss', textContent: CSS }));
}

const day = (d: string, long = false) => new Date(d + 'T12:00').toLocaleDateString(locale(), long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
const list = (xs: string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${uiText('uiOpnames.en')} ${xs[xs.length - 1]}`;
const evWord = (c: MomentCard) => c.event_kind === 'repetitie' ? uiText('uiOpnames.deRepetitie') : uiText('uiAgenda.hetOptreden');
const plannerTo = (c: MomentCard) => `/planner/${(c.day ?? '').slice(0, 7)}?dag=${c.day}&inval=${c.event}${c.instruments?.length ? `&inst=${encodeURIComponent(c.instruments.join(','))}` : ''}`;

/** The words and actions of a card (pure, for the tests too). */
export function momentWords(c: MomentCard): Words {
  switch (c.kind) {
    case 'prep': {
      const when = day(c.day!, true);
      const event = eventPath(c.day,c.event);
      const room = `/afspraak/${c.event}#oefenruimte`;
      const tip = (title:string,why:string,label:string,to=event,icon='calendar'):Words=>({
        icon,kicker:`${c.event_kind==='optreden'?uiText('firstsub.gig'):c.event_kind==='studio'?uiText('agenda.studio'):uiText('uiOpnames.repetitie')} · ${day(c.day!)}`,title,why,actions:[{label,to,pri:true,icon}]
      });
      switch(c.check){
        case 'open': return tip(`${c.name} · ${c.label}`,`${uiText('uiOpnames.wieSpeeltDezePartijOp')} ${when}? ${uiText('socialMsg.unassigned')}`,uiText('socialMsg.part'),event,'users');
        case 'absent': return tip(uiText('socialMsg.replacement', {part: c.label ?? '', song: c.name ?? ''}),`${uiText('uiOpnames.geenVanDeSpelersVoor')} ${when}.`,uiText('socialMsg.lineup'),event,'users');
        case 'song': return tip(`${c.name} ${uiText('uiOpnames.nogUitzoeken')}`,`${uiText('uiOpnames.ditLiedjeStaatOpDe')} ${when} ${uiText('uiOpnames.enHeeftNogDeStatus')}`,uiText('context.song'),'/liedjes/'+c.target!.song,'note');
        case 'date': return tip(uiText('socialMsg.confirm', {when}),`${uiText('uiOpnames.dezeDatumIsNogEen')}`,uiText('uiLiedjes.voorstelBekijken'));
        case 'book': return tip(uiText('uiOpnames.isErEenRuimteGeregeld'),`${uiText('copy.for')} ${when} ${uiText('uiOpnames.isGeenLocatieIngevuldEn')}`,uiText('uiOpnames.ruimteBoeken'),room);
        case 'clash': return tip(uiText('socialMsg.double'),`${uiText('uiOpnames.deBoekingVoor')} ${when} ${uiText('uiOpnames.overlaptMetEenAndereReservering')}`,uiText('socialMsg.bookings'),room);
        case 'place': return tip(uiText('uiOpnames.waarRepeterenJullie'),`${uiText('uiOpnames.bijDeRepetitieVan')} ${when} ${uiText('uiOpnames.staatNogGeenLocatie')}`,uiText('uiOpnames.locatieInvullen'));
        case 'next': return tip(uiText('uiOpnames.volgendeRepetitiePlannen'),uiText('socialMsg.after', {when}),uiText('uiOpnames.datumPrikken'),'/planner');
      }
      throw new Error('unknown band check');
    }
    case 'member_left': {
      const plays = c.roles?.length ? c.roles : c.instruments ?? [];
      const acts: Action[] = [{ label: uiText('uiOpnames.nieuwBandlidZoeken'), icon: 'flag', pri: true,
        to: `/scene/prikbord/nieuw?soort=gezocht&vorm=vast${c.instruments?.length ? `&inst=${encodeURIComponent(c.instruments.join(','))}` : ''}` }];
      if (c.event && c.day) acts.push({ label: `${uiText('uiOpnames.invallerVoor')} ${day(c.day)}`, icon: 'users', to: plannerTo(c) });
      return {
        icon: 'users', kicker: c.band ?? uiText('uiBand.jullieBand'),
        title: `${c.name} ${uiText('uiOpnames.isUitDeBandEen')}`,
        why: `${plays.length ? `${c.name} speelde ${list(plays)}. ` : ''}${uiText('uiOpnames.jeMaaktEerstEenConcept')}${c.event ? ` ${uiText('uiOpnames.ofZoekEenInvallerVoor')} ${evWord(c)} ${uiText('uiAgenda.van')} ${day(c.day!, true)}.` : ''}`,
        actions: acts,
      };
    }
    case 'gig_gap': {
      const roles = c.roles ?? [];
      return {
        icon: 'calendar', kicker: `${c.event_kind === 'repetitie' ? uiText('uiOpnames.repetitie') : uiText('firstsub.gig')} · ${day(c.day!)}`,
        title: `${uiText('uiOpnames.niemandVoor')} ${list(roles)} op ${day(c.day!)}`,
        why: `${evWord(c)[0].toUpperCase()}${evWord(c).slice(1)} is bevestigd, en wie ${list(roles)} ${uiText('uiOpnames.speeltKanNiet')}${roles.length > 1 ? ` ${uiText('uiOpnames.ofIsErNiet')}` : ''}${uiText('uiOpnames.vraagMuzikantenVanDeInvallerlijst')}`,
        actions: [{ label: uiText('firstsub.search'), icon: 'users', pri: true, to: plannerTo(c) }],
      };
    }
    case 'after_jam':
      return {
        icon: 'note', kicker: `Jam · ${c.band ?? ''}`,
        title: t('chatlabels.play'),
        why: `${uiText('uiOpnames.jeSpeelde')} ${c.day ? `${day(c.day, true)} ` : ''}${uiText('uiOpnames.meeBij')} ${c.band}${uiText('uiOpnames.vinkAanMetWieJe')}`,
        actions: [{ label: uiText('uiOpnames.naarDeJam'), icon: 'note', pri: true, to: `/scene/${c.event}` }],
      };
    case 'be_found':
      return {
        icon: 'globe', kicker: c.band ?? uiText('uiBand.jullieBand'),
        title: uiText('copy.discovery'),
        why: uiText('uiOpnames.jullieStaanNogNietIn'),
        actions: [{ label: uiText('copy.directory'), icon: 'globe', pri: true, to: '/band/bandpagina#bandgids' }, { label: t('landing.ss1H'), icon: 'calendar', to: '/scene/spelen' }],
      };
    case 'sub_list':
      return {
        icon: 'users', kicker: uiText('firstsub.list'),
        title: uiText('copy.subList'),
        why: `${uiText('uiOpnames.bandsIn')} ${c.region ?? uiText('uiOpnames.jouwRegio')} ${uiText('uiOpnames.zochtenDeAfgelopenWekenEen')}`,
        actions: [{ label: uiText('copy.chooseInstruments'), icon: 'plus', pri: true, to: '/ik/muzikantkaart#invallerlijst' }],
      };
  }
}

export function momentHtml(c: MomentCard) {
  const w = momentWords(c);
  return `<section class="momc" data-kind="${c.kind}" aria-label="${uiAttribute('uiOpnames.tip')} ${esc(w.title)}">
    <div class="momk">${icon(w.icon)}<span>${esc(w.kicker)}</span></div>
    <button class="momx" data-mc="dismiss" aria-label="${uiAttribute('uiOpnames.tipSluiten')}" data-tip="${uiAttribute('uiOpnames.sluitenDezeTipKomtNiet')}">${icon('x')}</button>
    <h3>${esc(w.title)}</h3>
    <p>${esc(w.why)}</p>
    <div class="moma">${w.actions.map((a, i) => `<button class="${a.pri ? 'pri' : ''}" data-mc="act" data-i="${i}">${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`).join('')}
      <button class="momnot" data-mc="mute" data-tip="${uiAttribute('uiOpnames.n30DagenGeenTipsVan')}">${uiText('common.notNow')}</button></div>
  </section>`;
}

let loading = '';

/** Only preparation belongs above the songs. */
export async function fillMoment() {
  const el = document.getElementById('sMoment');
  if (!el) return;
  const who = owner();
  if (!who || !full()) { el.hidden = true; el.replaceChildren(); return }
  if (loading === who) return;
  loading = who;
  const r = await api<{ card: MomentCard | null }>('GET', '/api/momenten?place=songs', undefined, true);
  if (loading !== who) return;
  loading = '';
  if (owner() !== who || !full() || !el.isConnected) return;
  if (!r.ok || !r.j.card) { el.hidden = true; el.replaceChildren(); return }
  mountMoment(el, r.j.card);
}

export function mountMoment(el: HTMLElement, c: MomentCard) {
  const cardOwner = owner();
  css();
  el.innerHTML = momentHtml(c);
  el.hidden = false;
  el.onclick = e => click(e, c, el, cardOwner);
}

async function click(e: MouseEvent, c: MomentCard, el: HTMLElement, cardOwner: ReturnType<typeof owner>) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mc]');
  if (!b || owner()!==cardOwner || !full()) return;
  const how = b.dataset.mc as 'act' | 'dismiss' | 'mute';
  prep=undefined;
  el.hidden = true; el.replaceChildren();
  const who = owner();
  const done = api('POST', '/api/momenten/done', { kind: c.kind, subject: c.subject, how }, true);
  if (how === 'mute') toast(uiText('uiOpnames.dezeTipsZieJe30'), 5000);
  if (how === 'act') {
    await done;
    if (el.isConnected && who===owner()) openMoment(c,+b.dataset.i!);
  }
}

// ---------- Ik → Instellingen: the switch ----------

let switchOn: boolean | null = null;

export function momentSwitchHtml() {
  if (!app.me) return '';
  const on = switchOn ?? true;
  return row({ id: 'moments', label: t('set.tipsRow'), attrs: 'data-field="moments"', words: 'tips momentkaarten',
    hint: uiText('uiOpnames.tipsVoorJouInDe'),
    action: `<div class="seg"><button class="${on ? 'on' : ''}" data-moments="1">${uiText('firstday.yes')}</button><button class="${on ? '' : 'on'}" data-moments="0">${uiText('firstday.no')}</button></div>` });
}

/** Load the switch once and redraw; clicks on [data-moments] save it. */
export function wireMomentSwitch(root: HTMLElement, redraw: () => void) {
  root.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-moments]');
    if (!b) return;
    const on = b.dataset.moments === '1';
    const r = await api<{ on: boolean }>('PUT', '/api/me/momenten', { on });
    if (!r.ok) { toast(uiText('firstday.failedSave'), 4000, 'shake'); return }
    prep=undefined;
    switchOn = r.j.on;
    redraw();
    toast(on ? uiText('uiOpnames.tipsStaanAan') : uiText('uiOpnames.geenTipsMeerAanzettenKan'), 3000);
  });
}

export async function loadMomentSwitch(redraw: () => void) {
  if (!app.me) return;
  const r = await api<{ on: boolean }>('GET', '/api/me/momenten', undefined, true);
  if (r.ok && r.j.on !== switchOn) { switchOn = r.j.on; redraw() }
}

function openMoment(c:MomentCard,i:number){
  if(c.target && (c.check==='open'||c.check==='absent')) void songRoles(c.target);
  else nav(momentWords(c).actions[i].to);
}

// Rehearsal clocks redraw often. Share only a brief, member-scoped request
// and retain disclosure state on a redraw of the same rehearsal.
let watching=false;
let prep: {key:string;at:number;request:Promise<MomentCard[] | null>;open:boolean} | undefined;
export async function prepChecks(box:HTMLElement,event:number){
  if(!box||!app.me||!full()||!event)return;
  if(!watching){
    watching=true;
    const refresh=()=>{
      const current=document.querySelector<HTMLElement>('#vReh.active #rPrep');
      if(!current?.dataset.event)return;
      if(prep)prep.at=0;
      void prepChecks(current,Number(current.dataset.event));
    };
    onLive(e=>{if(e.type==='changed'&&['planner','agenda','songroles','setlists','members','songs'].includes(e.topic??''))refresh()});
    document.addEventListener('close',e=>{if((e.target as HTMLElement)?.matches?.('.songRoles'))refresh()},true);
  }
  box.dataset.event=String(event);
  const who=owner(),key=who+'/'+event,path='/api/momenten/checks/'+event;
  if(!prep||prep.key!==key||Date.now()-prep.at>5000){
    prep={key,at:Date.now(),open:prep?.key===key&&prep.open,
      request:api<MomentCard[]>('GET',path,undefined,true).then(r=>r.ok?r.j:null)};
  }
  const state=prep;
  const cards=await state.request;
  if(!box.isConnected||owner()!==who||!full()||prep!==state)return;
  if(!cards?.length){box.replaceChildren();return}
  css();
  const heading=(n:number)=>n+' '+(n===1?t('daypanel.prep'):t('daypanel.preps'));
  box.innerHTML=`<details class="prepChecks" ${state.open?'open':''}><summary>${heading(cards.length)}</summary>${cards.map((c,i)=>{
    const w=momentWords(c);
    return `<div class="prepCheck" data-check="${c.check}"><button type="button" data-prep="${i}" data-tip="${esc(w.actions[0].label)}"><strong>${esc(w.title)} ${icon('right')}</strong><small>${esc(w.why)}</small></button>
      <button type="button" data-hide="${i}" aria-label="${uiAttribute('uiOpnames.verbergenVoorMij')} ${esc(w.title)}">${icon('x')}</button></div>`;
  }).join('')}</details>`;
  const details=box.querySelector('details')!;
  details.ontoggle=()=>{if(details.isConnected)state.open=details.open};
  details.onclick=async e=>{
    const button=(e.target as HTMLElement).closest('button');
    if(!button||who!==owner()||!full())return;
    if(button.dataset.prep!==undefined){openMoment(cards[+button.dataset.prep],0);return}
    const c=cards[+button.dataset.hide!];
    button.disabled=true;
    const r=await api('POST',path,{subject:c.subject},true);
    if(who!==owner())return;
    if(!r.ok&&r.status!==404){button.disabled=false;toast(uiText('uiOpnames.verbergenLukteNietProbeerHet'));return}
    if(prep?.key===key)prep.at=0;
    if(!details.isConnected)return;
    button.closest('.prepCheck')?.remove();
    const n=details.querySelectorAll('.prepCheck').length;
    if(!n){box.replaceChildren();return}
    const summary=details.querySelector('summary')!;
    summary.textContent=heading(n);summary.focus();
  };
}
