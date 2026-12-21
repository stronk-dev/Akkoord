// Gig tasks stay out of the cached planner. Only the server knows whether a
// member or invited musician may still see a task and its handover.
import { $, api, app, bp, copy, esc, here, modal, on, owner } from './core.ts';
import { icon } from './icons.ts';
import { t, locale } from './i18n.ts';
import { crewRole } from './firstday.ts';
import { onLive, onLiveOpen } from './live.ts';

interface Gig { id:number; rev?:number; day:string; state:string; place:string; start:string }
type State = 'pending' | 'confirmed' | 'declined';
interface Person { id:number; name:string; state:State; outside:boolean }
interface Asset { id:number; name:string; video:boolean }
interface Job {
  id:number; role:string; day:string; place:string; band:string; start:string;
  expires:number; rev:number; filled:boolean; mine?:State; brief?:string; contact?:string;
  media?:Asset[]; times?:Record<string,string>; titles?:string[]; plot?:boolean;
  invite?:boolean; people?:Person[];
}
interface Board { event?:number; rev?:number; expires?:number; host:boolean; jobs:Job[]; media?:Asset[] }
const roles: Record<string,string> = {
  welcome:'smile', door:'key', merch:'card', photo:'camera', sound:'sliders', house:'note', close:'archive',
};
const times = {load_in:'Laden en lossen', soundcheck:'Soundcheck', doors:'Deuren open', set_start:'Aanvang', curfew:'Einde'};
const date = (d:Date) => d.toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short',year:'numeric'});
const when = (e:Gig|Job) => [date(new Date(e.day+'T12:00')),e.start,e.place].filter(Boolean).join(' · ');
const roleName = (role:string) => roles[role] ? crewRole(role) : t('myCrew.task');
const button = (action:string, text:string, primary=false, person?:number) =>
  `<button type="button" class="sm${primary?' pri':''}" data-crew="${action}" ${person?'data-person="'+person+'"':''}>${text}</button>`;

export function crewButton(e:Gig) {
  const end = new Date(e.day+'T12:00');
  end.setDate(end.getDate()+1);
  if (e.state !== 'bevestigd' || +end <= Date.now()) return '';
  return `<button class="sm" data-crew-event="${e.id}" data-rev="${e.rev??''}" data-when="${esc(when(e))}" aria-haspopup="dialog">${icon('people')} Taken</button>`;
}

// A login redirect can carry a fragment. Never save a token in history state,
// local storage or a query string, or consume the invitation just by opening it.
export const crewInvite = () => /^\/ik\/?$/.test(here()) && location.hash.startsWith('#crew=');
export function crewInbox() {
  const token = crewInvite() ? location.hash.slice(6) : '';
  const params = new URLSearchParams(location.search);
  const job = Number(params.get('crew'));
  if (!crewInvite() && !params.has('crew')) return;
  params.delete('crew');
  history.replaceState(history.state,'',here()+(params.size?'?'+params:''));
  openBoard(undefined,job,token);
}
export function myCrew() { openBoard() }
export function openCrew(e:Gig, job:number) { openBoard({id:e.id,rev:e.rev,caption:when(e)},job) }

function details(j:Job) {
  const rows = Object.entries(times).filter(([k])=>j.times?.[k]);
  const path = bp('/api/crew/'+j.id);
  return `${j.brief ? `<p class="crewBrief">${esc(j.brief)}</p>` : ''}
    ${j.contact ? `<p><b>Contact</b> · ${esc(j.contact)}</p>` : ''}
    ${rows.length ? `<dl>${rows.map(([k,label])=>`<div><dt>${label}</dt><dd>${esc(j.times![k])}</dd></div>`).join('')}</dl>` : ''}
    ${j.titles?.length ? `<details><summary>Setlijst · ${j.titles.length}</summary><ol>${j.titles.map(t=>`<li>${esc(t)}</li>`).join('')}</ol></details>` : ''}
    ${j.plot ? `<a target="_blank" rel="noopener noreferrer" href="${path}/plot">${icon('layout')} Podiumplan en priklijst</a>` : ''}
    ${(j.media??[]).map(a=>`<a target="_blank" rel="noopener noreferrer" href="${path}/media/${a.id}">${icon(a.video?'video':'image')} ${esc(a.name)}</a>`).join('')}`;
}

function hostControls(j:Job) {
  const people = j.people??[];
  const row = (p:Person) => `<div class="crewPerson">
    <span><b>${esc(p.name)}</b> ${p.outside?'<small>Gast</small>':''}<br><small>${p.state==='confirmed'?'Bevestigd':p.state==='declined'?'Afgewezen':j.filled?'Reserve':'Aangemeld'}</small></span>
    ${p.state==='pending' ? button('accept',j.filled?'In plaats hiervan kiezen':'Bevestigen',!j.filled,p.id)+button('decline','Afwijzen',false,p.id)
    : p.state==='confirmed' ? button('remove','Plek vrijmaken',false,p.id) : ''}
  </div>`;
  const declined = people.filter(p=>p.state==='declined');
  return `${people.filter(p=>p.state==='confirmed').map(row).join('')}
    ${people.filter(p=>p.state==='pending').map(row).join('')}
    ${declined.length ? `<details><summary>Afgewezen · ${declined.length}</summary>${declined.map(row).join('')}</details>` : ''}
    <div class="crewActions">
      ${button('edit',icon('pencil')+' Taak bewerken')}
      ${button('invite',icon('link')+(j.invite?' Link vervangen':' Gast uitnodigen'))}
      ${j.invite?button('revoke','Link intrekken'):''}
      ${button('cancel','Taak schrappen')}
    </div>`;
}

function jobCard(j:Job, host:boolean, own:boolean) {
  const state = j.mine==='confirmed'?t('myCrew.confirmed'):j.mine==='declined'?t('myCrew.declined'):
    j.mine==='pending' ? t(j.filled?'myCrew.reserve':'myCrew.pending') : (j.filled?'Bezet':'Open');
  return `<article data-crew-job="${j.id}" tabindex="-1">
    <div class="crewHead"><h3>${icon(roles[j.role]??'user')} ${esc(roleName(j.role))}</h3>
      <strong class="crewState" data-state="${j.mine??''}">${state}</strong></div>
    ${own ? `<p><b>${esc(j.band)}</b><br>${esc(when(j))}</p>` : ''}
    ${host || j.mine==='confirmed' ? details(j) : ''}
    ${j.mine==='confirmed'?`<p class="small">Beschikbaar tot ${esc(new Date(j.expires*1000).toLocaleString('nl-NL',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}))}.</p>`:''}
    ${j.mine==='pending' || j.mine==='confirmed' ? `<div>${button('withdraw',j.mine==='pending'?'Aanmelding intrekken':'Afmelden')}</div>` :
      !j.mine ? `<div>${button('apply',j.filled?'Als reserve aanmelden':host?'Mezelf aanmelden':'Ik help mee',!host)}</div>` : ''}
    ${host ? hostControls(j) : ''}
  </article>`;
}

function formHTML(b:Board, j?:Job) {
  return `<form id="crewForm" autocomplete="off">
    ${j ? `<h3>${esc(roleName(j.role))} bewerken</h3>` :
    `<label>Taak<select id="crewRole">${Object.keys(roles).map(v=>`<option value="${v}">${esc(roleName(v))}</option>`).join('')}</select></label>`}
    <p class="small">${icon('lock')} Na bevestiging ziet de helper de tijden, de titels van de setlijst en wat je hier deelt. Vraag toestemming voor je contactgegevens of bestanden deelt.</p>
    <p id="crewScope" class="small"></p>
    <label>Instructies<textarea id="crewBrief" rows="3" maxlength="400" placeholder="Waar en hoe laat spreken we af? Wat moet er gebeuren?">${esc(j?.brief)}</textarea></label>
    <label>Contact voor deze taak<input id="crewContact" maxlength="160" value="${esc(j?.contact)}" placeholder="Naam en bereikbaarheid"></label>
    ${b.media?.length ? `<fieldset><legend>Foto’s en video’s van het optreden</legend>
      ${b.media.map(a=>`<label><input type="checkbox" name="media" value="${a.id}" ${j?.media?.some(m=>m.id===a.id)?'checked':''}>${icon(a.video?'video':'image')} ${esc(a.name)}</label>`).join('')}</fieldset>`:''}
    <div class="crewActions"><button type="submit" class="pri" data-crew="save">${j?'Opslaan':'Taak plaatsen'}</button>${button('back','Terug')}</div>
  </form>`;
}


type EventRef = {id:number; rev?:number; caption:string};
let active: {close:()=>void; refresh:()=>void; hide:()=>void} | undefined;
export const closeCrew = () => active?.close();
export function initCrew() {
  document.addEventListener('click',e=>{
    const b = (e.target as Element).closest<HTMLElement>('[data-crew-event]');
    if (b) openBoard({id:Number(b.dataset.crewEvent),rev:Number(b.dataset.rev),caption:b.dataset.when!});
  });
  on('me',closeCrew);
  window.addEventListener('pagehide',closeCrew);
  window.addEventListener('offline',closeCrew);
  document.addEventListener('visibilitychange',()=>document.hidden ? active?.hide() : active?.refresh());
  onLiveOpen(()=>active?.refresh());
  onLive(e=>{
    if (e.type==='changed' && ['crew','notices','members','bands','planner','media','setlists','plot','trust'].includes(e.topic??'')) active?.refresh();
  });
}

function openBoard(event?:EventRef, target=0, token='') {
  closeCrew();
  const invitation = !!token;
  const who = owner();
  if (!who) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'dlg';
  dialog.id = 'crewDialog';
  dialog.setAttribute('aria-labelledby','crewTitle');
  dialog.innerHTML = `<header><h2 id="crewTitle">${icon('people')} <span></span></h2>
    <button data-crew="close" aria-label="Sluiten" autofocus>${icon('x')}</button></header>
    <div id="crewMessage" role="status"></div><div id="crewBody"></div>`;
  document.body.append(dialog);
  const title = dialog.querySelector('#crewTitle span')!;
  const body = $('crewBody'), msg = $('crewMessage');
  let view:Board|undefined, expiry = 0, serial = 0, busy = false;
  let link: {id:number;url:string;rev?:number}|undefined;
  let draft: {id:number; rev:number; role:string; brief:string; contact:string; media:number[]; changed?:boolean}|undefined;
  // Unsaved edits ask in the app's own dialog before they go (never the browser's confirm).
  const discard = async () => !draft?.changed || !!await modal({ title:'Aanpassingen weggooien?', icon:'warn', ok:'Weggooien', cancel:'Verder bewerken',
    note:'Wat je aan deze taak veranderde is nog niet opgeslagen en gaat verloren.' });
  const valid = () => dialog.open && owner()===who;
  // A different band's events are not guaranteed to reach this tab's stream.
  const poll = window.setInterval(()=>{ if (view && !document.hidden) refresh() },15000);
  function hide() {
    serial++;
    clearTimeout(expiry);
    view = undefined;
    body.replaceChildren();
    msg.textContent = '';
    busy = false;
  }
  function close() {
    if (active?.close!==close) return;
    active = undefined;
    clearInterval(poll);
    hide();
    token = ''; draft = link = undefined;
    dialog.close(); dialog.remove();
    if (!event && !invitation && here() === '/ik') document.getElementById('ikCrew')?.focus();
  }
  function unavailable(reason:string,retry=false) {
    hide();
    draft = link = undefined;
    body.innerHTML = `<p>${reason}</p>${retry?button('retry','Opnieuw proberen'):''}`;
    body.inert = false;
  }
  function draw(note='') {
    if (!view) return;
    const {host,jobs} = view;
    msg.textContent = note;
    body.inert = false;
    title.textContent = token?'Uitnodiging om te helpen':event?'Taken bij dit optreden':t('myCrew.title');
    const intro = event ? `<p>${esc(event.caption)}</p>` : '';
    if (draft && host) {
      const job = jobs.find(j=>j.id===draft!.id);
      if ((draft.id ? job?.rev : view.rev)===draft.rev) {
        const d = draft;
        body.innerHTML = intro+formHTML(view,job);
        const form = $<HTMLFormElement>('crewForm');
        const role = $<HTMLSelectElement>('crewRole');
        const brief = $<HTMLTextAreaElement>('crewBrief'), contact = $<HTMLInputElement>('crewContact');
        if (role) role.value = d.role;
        brief.value = d.brief;
        contact.value = d.contact;
        const media = [...form.querySelectorAll<HTMLInputElement>('input[name=media]')];
        for (const a of media) a.checked = d.media.includes(+a.value);
        function snapshot() {
          d.role = role?.value ?? d.role;
          d.brief = brief.value;
          d.contact = contact.value;
          d.media = media.filter(a=>a.checked).map(a=>+a.value);
          $('crewScope').textContent = d.role==='sound'?'De helper krijgt ook het podiumplan en de priklijst te zien.':'';
        }
        form.oninput = () => { d.changed=true; snapshot() };
        snapshot();
        form.onsubmit = e => {
          e.preventDefault();
          snapshot();
          const {role,brief,contact,media} = d;
          if (media.length>100) { msg.textContent='Kies maximaal 100 bestanden.'; return }
          void write(job ? {action:'edit',id:job.id,rev:d.rev,brief,contact,media} :
            {action:'create',event:event!.id,rev:d.rev,role,brief,contact,media});
        };
        return;
      }
      msg.textContent = 'De taak is intussen gewijzigd. Controleer de nieuwe gegevens voor je verdergaat.';
      if (job && draft.changed) {
        // A signup also changes the revision. Keep a draft available only
        // while the same host may still read this job. Never rebase silently.
        const selected = (view.media??[]).filter(a=>draft!.media.includes(a.id));
        body.innerHTML = intro+`<h3>Nu opgeslagen</h3><section>${details(job)||'Geen instructies'}</section>
          <h3>Je eigen invoer</h3><p class="crewBrief">${esc(draft.brief)}</p><p>${esc(draft.contact)}</p>
          <p>${selected.map(a=>esc(a.name)).join(' · ')}</p>
          <div class="crewActions">${button('resume','Verder met mijn invoer',true)}${button('back','Mijn invoer weggooien')}</div>`;
        return;
      }
    }
    draft = undefined;
    const explanation = token ? `Je meldt je aan als <b>${esc(app.me?.name)}</b>. De band ziet je naam en beslist wie helpt. Je wordt geen bandlid.` :
      host ? 'Per taak bevestig je één helper. Andere aanmeldingen blijven op de reservelijst.' :
      event ? 'De band ziet je naam als je je aanmeldt. Na bevestiging vind je de instructies hier en onder Ik.' :
      t('myCrew.note');
    body.innerHTML = `${intro}<div class="crewActions"><p class="small">${explanation}</p>${host?button('create',icon('plus')+' Taak plaatsen',true):''}</div>
      ${jobs.length ? jobs.map(j=>jobCard(j,host,!event)).join('') :
      `<p>${event?'Voor dit optreden zijn nog geen taken geplaatst.':t('myCrew.empty')}</p>`}`;
    const card = (id:number)=>body.querySelector<HTMLElement>(`[data-crew-job="${id}"]`);
    if (link) {
      const j = jobs.find(j=>j.id===link!.id);
      if (host && j?.invite && (!link.rev || link.rev===j.rev)) {
        link.rev = j.rev;
        card(j.id)!.insertAdjacentHTML('beforeend',`<div class="crewShare"><p>Deel deze privélink met één persoon met een Akkoord-account. De link werkt één keer. Na sluiten kun je alleen een nieuwe maken.</p>
          <div class="crewActions"><input id="crewLink" readonly autocomplete="off" aria-label="Privélink">${button('copy',icon('copy')+' Kopiëren',true)}</div></div>`);
        $<HTMLInputElement>('crewLink').value = link.url;
      } else link = undefined;
    }
    if (target>0) {
      const selection = card(target);
      if (selection) { selection.focus({preventScroll:true}); selection.scrollIntoView({block:'nearest'}) }
      else if (!note) msg.textContent = 'Deze taak is niet meer beschikbaar.';
      target = 0;
    }
  }

  async function refresh(note='') {
    if (!valid() || document.hidden || busy) return;
    if (!navigator.onLine) { unavailable('De taken zijn alleen online beschikbaar.',true); return }
    const request = ++serial;
    const r = token ? await api<Board>('POST','/api/crew/preview',{token},true) :
      await api<Board>('GET','/api/crew'+(event?'?event='+event.id:''),undefined,true);
    if (!valid() || serial!==request) return;
    if (!r.ok) {
      const retry = !r.status || r.status>=500 || r.status===429;
      unavailable(retry?'Taken laden lukt nu niet. Probeer het straks opnieuw.' :
        token?'Deze uitnodiging is ongeldig, verlopen of niet beschikbaar voor jouw account.':'Je hebt hier geen toegang meer tot de taken.',retry);
      return;
    }
    const b = r.j;
    b.jobs ??= [];
    if (event?.rev && b.rev && b.rev!==event.rev) {
      unavailable('Het optreden is gewijzigd. Sluit dit venster en open de bijgewerkte afspraak.');
      return;
    }
    const end = Math.min((b.expires||Infinity)*1000,...b.jobs.map(j=>j.expires*1000));
    clearTimeout(expiry);
    if (end<=Date.now()) { unavailable('Deze taak is verlopen.',true); return }
    if (end-Date.now()<2147483647) expiry = window.setTimeout(()=>{hide(); draft=link=undefined; void refresh()},end-Date.now()+1);
    // Keep an active editor and keyboard focus intact on routine rechecks.
    if (!note && JSON.stringify(view)===JSON.stringify(b)) return;
    view = b;
    draw(note);
  }

  async function write(payload:{action:string;id?:number;[k:string]:unknown}) {
    if (!valid() || !view || busy) return;
    const request = ++serial;
    busy = body.inert = true;
    const r = await api<{token?:string}>('POST','/api/crew',payload,true);
    if (!valid() || request!==serial) return;
    busy = body.inert = false;
    if (!r.ok) {
      if (!r.status || r.status>=500) { unavailable('Opslaan is niet bevestigd. Controleer de taken opnieuw.',true); return }
      if (r.status===400 || r.status===429) { msg.textContent = r.status===429?'Probeer het over een minuut opnieuw.':'Controleer de ingevulde gegevens.'; return }
      await refresh(r.status===409?'Iemand heeft de taak al aangepast. Controleer de nieuwe stand.':'Deze actie is niet meer mogelijk.');
      return;
    }
    const action = payload.action;
    if (action==='invite' && r.j.token) link = {id:payload.id!,url:location.origin+'/ik#crew='+r.j.token};
    if (action==='apply') token = '';
    draft = view = undefined;
    target = action==='cancel' ? 0 : payload.id??0;
    body.replaceChildren();
    await refresh(({create:'Taak geplaatst.',edit:'Taak bijgewerkt.',cancel:'Taak geschrapt.',apply:'Aangemeld. Je vindt de taak terug onder Ik.',withdraw:'Afgemeld.',revoke:'Link ingetrokken.',invite:'Privélink gemaakt.',accept:'Helper bevestigd.',decline:'Aanmelding afgewezen.',remove:'De taak is weer open.'} as Record<string,string>)[action]);
    if (action==='invite' && valid()) $('crewLink')?.focus();
  }

  dialog.onclick = async e=>{
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-crew]');
    const action = b?.dataset.crew;
    if (!action || action==='save') return;
    if (action==='close') { if (await discard()) close(); return }
    if (action==='retry') { void refresh(); return }
    if (!view || busy) return;
    const j = view.jobs.find(j=>j.id===Number(b!.closest<HTMLElement>('[data-crew-job]')?.dataset.crewJob));
    if (action==='back') { if (await discard()) { draft=undefined; draw() } return }
    if (action==='resume' && draft && view.host) {
      const current = view.jobs.find(x=>x.id===draft!.id);
      if (current) { draft.rev=current.rev; draw(); $('crewBrief')?.focus() }
      return;
    }
    if (action==='create' || action==='edit') {
      draft = {id:j?.id??0,rev:j?.rev??view.rev!,role:j?.role??'welcome',brief:j?.brief??'',contact:j?.contact??'',media:j?.media?.map(a=>a.id)??[]};
      draw();
      ($('crewRole')??$('crewBrief')).focus();
      return;
    }
    if (!j) return;
    if (action==='copy' && link) {
      const input = $<HTMLInputElement>('crewLink');
      const done = await copy(link.url);
      if (!input.isConnected) return;
      if (!done) { input.focus(); input.select() }
      msg.textContent = done?'Privélink gekopieerd.':'Kopieer de geselecteerde link.';
      return;
    }
    const person = Number(b!.dataset.person);
    const name = j.people?.find(p=>p.id===person)?.name;
    const replacing = j.people?.find(p=>p.state==='confirmed');
    const nm = esc(name ?? 'de helper'), prev = esc(replacing?.name ?? 'de vorige helper');
    const question:Record<string,{title:string;ok:string;note:string}|undefined> = {
      cancel:{title:'Taak schrappen?', ok:'Taak schrappen', note:'De taak en alle aanmeldingen gaan weg. De helper verliest direct toegang tot de instructies.'},
      withdraw:j.mine==='confirmed'?{title:'Afmelden?', ok:'Afmelden', note:'De taak komt weer vrij en je verliest meteen toegang tot de instructies.'}:undefined,
      remove:{title:`${name ?? 'Helper'} van de taak halen?`, ok:'Van de taak halen', note:`${nm} verliest meteen toegang tot de instructies. De plek gaat weer open.`},
      decline:{title:'Aanmelding afwijzen?', ok:'Afwijzen', note:`De aanmelding van ${nm} gaat weg.`},
      accept:replacing ? {title:'Helper vervangen?', ok:'Vervangen', note:`${nm} komt in de plaats van ${prev}. ${prev} verliest meteen toegang tot de instructies.`} : undefined,
      invite:j.invite?{title:'Nieuwe privélink?', ok:'Vervangen', note:'De huidige privélink werkt daarna niet meer. Wie hem al heeft, kan zich er niet meer mee aanmelden.'}:undefined,
    };
    const q = question[action];
    if (q && !await modal({ title:q.title, icon:'warn', ok:q.ok, note:q.note })) return;
    await write({action,id:j.id,rev:j.rev,...(person?{person}:{}),...(token && action==='apply'?{token}:{})});
  };
  active = {close, hide, refresh};
  dialog.oncancel = e=>{ if (!draft?.changed) return; e.preventDefault(); void discard().then(go=>{ if (go) close() }) };
  dialog.onclose = close;
  dialog.showModal();
  title.textContent = 'Taken bij optredens';
  msg.textContent = 'Taken laden…';
  void refresh();
}
