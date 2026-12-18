import { $, api, app, esc, full, tier, load, owner, store, toast, band } from './core.ts';
import { gearTasks, type GearBoard } from './gear.ts';
import { needsHref, taskHint, taskTitle, type NeedsTask } from './needs.ts';
import { wrapUp } from './sessies.ts';
import { songRoles } from './songroles.ts';
import { state, type Thread } from './threads.ts';
import { icon } from './icons.ts';
import { ago, isoLocal } from './quorum.ts';
import { commitmentPath, commitmentLabel, type Commitment } from './destinations.ts';
import { noticeHtml, visitNotice, type Notice } from './talkview.ts';
import { openAsks, askHtml, bindAsks } from './boekbaar.ts';

interface Learn { song:number; title:string; done:boolean; reference?:number }
import type { WorkItem as Work } from '../music/practice.ts';
const startKey = () => 'akkoord.start.' + owner();
export const startToday = () => !!app.me && full() && load(startKey(), false);
let render = 0;
const date = new Intl.DateTimeFormat('nl-NL',{weekday:'short',day:'numeric',month:'short'});
const empty = (text:string) => `<p class="small">${esc(text)}</p>`;
const link = (href:string,label:string,hint='',extra='') => `<a class="jdrow" href="${esc(href)}" ${extra}><span><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</span>${icon('right')}</a>`;
const panel = (id:string, title:string, url:string, more:string) => `<section class="jcard">
  <div class="jhead"><h3>${title}</h3><a href="${url}">${more}</a></div>
  <div id="${id}" aria-live="polite">${empty('Laden…')}</div></section>`;

/** Only read personal data while the signed-in member has this view open.
 * Opening the overview must not mark the planner, messages or notices seen. */
export async function showToday() {
  const who = owner(), turn = ++render, root = $('vToday');
  document.title = 'Vandaag · Akkoord';
  if (!app.me || !full()) { root.innerHTML = empty('Log in om je overzicht te bekijken.'); return }
  const now = new Date(), end = new Date(now);
  end.setDate(now.getDate()+90);
  const from = isoLocal(now);
  root.innerHTML = `<div class="jdwrap">
    <div class="jhead"><div><span class="small">${esc(date.format(now))} · ${esc(app.me.workspace.name)}</span><h2>Vandaag</h2></div>
      <button class="sm" id="jdRefresh">Vernieuwen</button></div>
    <section id="jdWrapUp" class="jcard" aria-live="polite" hidden></section>
    <section id="jdCatchup" aria-live="polite"></section>
    <div class="jdgrid">
      ${panel('jdNext','Eerstvolgende afspraken','/ik/agenda','Mijn agenda')}
      ${panel('jdRequests','Te beantwoorden','/overleg/inbox','Inbox')}
      ${panel('jdLearn','Oefenen','/oefenen?lijst=1','Werklijst')}
      ${panel('jdRecent','Recente activiteit','/overleg','Overleg')}
    </div>
    <label class="jdstart"><input type="checkbox" id="jdStart"${startToday() ? ' checked' : ''}> Open Vandaag bij het starten op dit apparaat voor deze band</label>
  </div>`;
  $('jdRefresh').onclick = () => void showToday();
  $('jdStart').onchange = e => {
    const box = e.target as HTMLInputElement;
    if (!store(startKey(),box.checked)) { box.checked = !box.checked; toast('Voorkeur bewaren lukte niet.') }
  };
  const active = () => turn === render && who === owner() && full() && root.classList.contains('active');
  const get = <T>(path:string) => api<T>('GET',path,undefined,true);
  const schedule = get<Commitment[]>(`/api/me/agenda?from=${from}&to=${isoLocal(end)}`).then(r => {
    if (!active()) return;
    const upcoming = r.ok ? r.j.filter(e => e.state !== 'geschrapt').slice(0,4) : [];
    $('jdNext').innerHTML = !r.ok ? empty('Agenda niet bereikbaar.') : upcoming.map(e => {
      const label = date.format(new Date(e.day+'T12:00'))+' · '+(e.start || e.part);
      const rehearsal = e.slug === band() && !e.source && e.kind === 'repetitie';
      return link(commitmentPath(e),label,[e.band,commitmentLabel(e),e.state !== 'bevestigd' && e.state].filter(Boolean).join(' · '),e.source ? '' : 'data-band-link') +
        (rehearsal ? `<a class="btn sm" href="/repetitie/${e.id}">Repetitie voorbereiden</a>` : '');
    }).join('') || empty('De komende drie maanden staat er nog niets gepland.');
  });
  const practice = Promise.all([get<{items:Learn[]}>('/api/leerlijst'),get<{work:Work[]}>('/api/practice?today='+from)]).then(async ([l,w]) => {
    if (!active()) return;
    const mine = w.ok ? (w.j.work || []).filter(it => !it.done).slice(0,3) : [];
    const learn = l.ok ? l.j.items.filter(it => !it.done).slice(0,3) : [];
    const songs = mine.length ? await get<{id:number;title:string}[]>('/api/songs') : null;
    if (!active()) return;
    const names = new Map((songs?.ok ? songs.j : []).map(s => [s.id,s.title]));
    const work = mine.map(it=>link(!it.song||it.change ? '/oefenen?item='+it.id :
      '/liedjes/'+it.song+(it.section ? '?oefen='+encodeURIComponent(it.section) : ''),it.song ? names.get(it.song)||'Liedje' : it.collection||'Collectie',
      [it.part_label,it.section,it.change?.replace('>',' → ')].filter(Boolean).join(' · ') || 'Werklijst')).join('');
    $('jdLearn').innerHTML = (learn.length ? link('/band/leerlijst','Mijn leerlijst',learn.map(it=>it.title).join(' · ')) : '') + work ||
      empty(w.ok && (l.ok || l.status===404) ? 'Voeg een liedje of sectie toe aan je werklijst.' : 'Werklijst niet bereikbaar.');
  });
  const updates = Promise.all([get<Notice[]>('/api/notices'), get<{id:number;band:string;instrument:string;day:string;answer:string;picked:boolean}[]>('/api/invaller/vragen'),get<{incoming:unknown[]}>('/api/me/privacy'),get<Thread[]>('/api/threads'),tier()==='lid' ? get<GearBoard>('/api/gear') : null,openAsks(),tier()==='lid' ? get<NeedsTask[]>('/api/needs/tasks') : null]).then(([r,q,privacy,threads,gear,med,needs])=>{
    if (!active()) return;
    const notices = r.ok ? r.j : [];
    const requests = notices.filter(n=>!n.read && ['approval','scene-request','connect','scene-wbw'].includes(n.kind));
    const list = (items:Notice[]) => items.slice(0,5).map(n=>`<button class="jdrow" data-notice="${n.id}"><span>${noticeHtml(n)}<small>${esc([n.home,ago(Date.now()-n.at)].filter(Boolean).join(' · '))}</small></span>${icon('right')}</button>`).join('');
    const asks = q.ok ? q.j.filter(i=>!i.answer && !i.picked).map(i=>link('/ik/muzikantkaart?vraag='+i.id,i.band+' · '+i.instrument,i.day)).join('') : '';
    const count = privacy.ok ? privacy.j.incoming?.length || 0 : 0;
    const contacts = count ? link('/ik/privacy#pvIn', count === 1 ? '1 contactverzoek' : count + ' contactverzoeken','Beantwoorden in Privacy') : '';
    const votes = threads.ok ? threads.j.filter(t => state(t)==='open' && !t.votes?.some(v => v.member===app.me?.id)) : [];
    const decisions = votes.slice(0,3).map(t=>link('/overleg/'+t.id,t.title,'Stemmen · '+app.me?.workspace.name)).join('');
    const equipment = gear?.ok && tier()==='lid' ? gearTasks(gear.j).slice(0,3).map(t=>link('/band/spullen#spul-'+t.item,t.title,t.hint)).join('') : '';
    const rooms = needs?.ok ? needs.j.slice(0,3).map(t=>link(needsHref(t.day,t.part,t.event),taskTitle(t),taskHint(t))).join('') : '';
    // Bemiddeling: the calm request, answered right here (boekbaar.ts).
    const evenings = med.asks.map(a=>askHtml(a,med.may)).join('');
    $('jdRequests').innerHTML = rooms + evenings + equipment + contacts + asks + decisions + list(requests) || empty(r.ok && q.ok && privacy.ok && threads.ok ? 'Geen nieuwe verzoeken.' : 'Verzoeken niet bereikbaar.');
    $('jdRecent').innerHTML = list(notices.filter(n=>!requests.includes(n))) || empty(r.ok ? 'Nog geen meldingen.' : 'Meldingen niet bereikbaar.');
    if (evenings) bindAsks($('jdRequests'),()=>void showToday());
    root.querySelectorAll<HTMLButtonElement>('[data-notice]').forEach(b=>b.onclick=()=>{
      const n = notices.find(n=>n.id===Number(b.dataset.notice));
      if(n) void visitNotice(n);
    });
  });
  await Promise.all([schedule,practice,updates,wrapUp($('jdWrapUp')),catchup($('jdCatchup'),active)]);
}

interface BandChange {
  kind:'role'|'add'|'drop'|'reference'|'recording';
  at:number;title:string;label?:string;mine?:boolean;
  thread?:number;recording?:number;start?:number;
  song:number;version?:number;set?:number;event?:number;day?:string;
}
interface Catchup {items:BandChange[];receipt?:string;since?:number}

async function catchup(box:HTMLElement,active:()=>boolean){
  const res=await api<Catchup>('GET','/api/catchup',undefined,true);
  if(!active()||!box.isConnected)return;
  const title='Wat heb ik gemist?';
  if(!res.ok){
    box.innerHTML=empty(title+' Het overzicht is nu niet bereikbaar.');
    return;
  }
  const {items,receipt,since}=res.j;
  const when=since?' sinds '+new Date(since).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
  if(!items.length){
    box.className='';
    box.innerHTML=empty('Geen nieuwe bandafspraken of opnames voor jouw partijen'+when+'.');
    return;
  }
  box.className='jcard';
  const describe=(it:BandChange)=>{
    const day=it.day?date.format(new Date(it.day+'T12:00')):'';
    const action={role:it.mine?'Jouw partij':'Bezetting gewijzigd',add:'Toegevoegd aan het repertoire',drop:'Uit het repertoire',recording:'Nieuwe opname',reference:'Nieuwe referentie'}[it.kind];
    const context=day||(it.set?'Setlijst':it.version?'Versie':'');
    return [action,it.label,context,ago(Date.now()-it.at)].filter(Boolean).join(' · ');
  };
  const row=(it:BandChange,i:number)=>{
    const hint=describe(it),name=it.title||'Naamloos';
    if(it.kind==='role')return `<button type="button" class="jdrow" data-change="${i}"><span><b>${esc(name)}</b><small>${esc(hint)}</small></span>${icon('right')}</button>`;
    return link(it.thread?'/overleg/'+it.thread:'/opnames/'+it.recording+'?t='+(it.start||0),name,hint);
  };
  // Do not mark unseen rows below a collapsed disclosure as read.
  const draw=(all:boolean)=>{
    const n=all?items.length:Math.min(items.length,3);
    box.innerHTML=`<div class="jhead"><h3>${title}</h3><span class="small">${items.length} nieuw${esc(when)}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));column-gap:20px">${items.slice(0,n).map(row).join('')}</div>
      <div class="row"><button class="sm" data-catchup="${n<items.length?'more':'read'}">${n<items.length?'Nog '+(items.length-n)+' tonen':'Alles als gelezen markeren'}</button></div>`;
    box.querySelectorAll<HTMLButtonElement>('[data-change]').forEach(b=>b.onclick=()=>{
      if(active())void songRoles(items[+b.dataset.change!]);
    });
    const button=box.querySelector<HTMLButtonElement>('[data-catchup]')!;
    button.onclick=async()=>{
      if(!active())return;
      if(n<items.length){
        draw(true);
        box.querySelectorAll<HTMLElement>('.jdrow')[n]?.focus();
        return;
      }
      button.disabled=true;
      const mark=await api('POST','/api/catchup',{receipt},true);
      if(!active())return;
      if(!mark.ok&&mark.status!==409){button.disabled=false;toast('Opslaan lukte niet. Je overzicht blijft staan.');return}
      if(mark.status===409)toast('Er is iets veranderd. Bekijk het bijgewerkte overzicht.');
      await catchup(box,active);
    };
  };
  draw(false);
}
