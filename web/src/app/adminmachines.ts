// Beheer → Machines → Gekoppelde machines: the machines that enrolled over
// the machine link (internal/machine), what each can do, when it was last in
// contact, and "Machine toevoegen" with a single-use join code. A new machine
// does nothing until the operator gives it duties here ("Doet"): keeping
// recordings, the catalogue, or kinds of processing it offers. "Pauzeren"
// keeps those duties but gives it no new work until "Hervatten".
// "Uitfaseren" checks nothing is left on it first. Codes are shown once,
// never stored.
import { esc, toast, modal, copy, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
interface Pool { id:string; classes:string[]; path:string; free:number; total:number; ok:boolean; reason?:string }
interface Check { name:string; ok:boolean; reason?:string }
interface Offers { version?:string; os?:string; arch?:string; cpus?:number; pools?:Pool[]; processing?:{ kinds:string[]; restricted?:boolean; checks:Check[] } }
export interface LinkedMachine { id:string; name:string; state:'active'|'revoked'; status:'connected'|'unreachable'|'expiring'|'expired'|'revoked';
  connected:boolean; version:string; seen:number; created:number; created_by:string; cert_not_after:number; allow_from:string; offers:Offers; rev:number; revoked?:number; paused?:number; duties?:string[] }
export interface MachineRegistry { listener:'on'|'off'|'failed'; listen:string[]; machines:LinkedMachine[]; storage?:boolean }

export const linkedCSS=`
#admLinked{display:grid;gap:12px;min-width:0}
#admLinked .admgrid>article{display:grid;gap:8px;min-width:0}
#admLinked dl{display:grid;grid-template-columns:auto minmax(0,1fr);margin:0;gap:6px 12px;line-height:1.45}
#admLinked dd{margin:0;overflow-wrap:anywhere}
#admLinked button{min-height:40px}
#admLinked details summary{cursor:pointer;min-height:40px;line-height:40px}
#admLinked fieldset{border:0;margin:0;padding:0;display:grid;gap:2px}
#admLinked fieldset legend{padding:0;margin-bottom:4px}
#admLinked fieldset label{display:flex;gap:8px;align-items:center;min-height:40px}
#admLinked fieldset input{width:20px;height:20px;margin:0}
#admMachineDlg code{display:block;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);overflow-wrap:anywhere;user-select:all;font-size:13px}
#admMachineDlg .route{display:grid;gap:4px}
#admMachineDlg .route>div{display:flex;gap:8px;align-items:start}
#admMachineDlg .route code{flex:1;min-width:0}
#admMachineDlg [data-wait]{display:flex;gap:8px;align-items:center}
@container admin (max-width:620px){ #admLinked button{min-height:44px} }
`;

const statusLabel:Record<LinkedMachine['status'],[string,boolean]>={
  connected:['Verbonden',false], unreachable:['Niet bereikbaar',true], expiring:['Certificaat verloopt binnenkort',true],
  expired:['Certificaat verlopen',true], revoked:['Ingetrokken',false] };
const kindLabels:Record<string,string>={ peaks:'golfvormen', proxy:'luisterkopieën', short:'ingekorte versies', chapter:'stukken', publish:'takes', mstream:'videokopieën', parts:'Partijen' };
const classLabels:Record<string,string>={ recordings:'opnames', media:'foto’s en video’s', catalogue:'catalogus', backups:'back-ups' };
const checkLabels:Record<string,string>={ ffmpeg:'ffmpeg', h264:'H.264-video' };
const reasons:Record<string,string>={ missing:'ontbreekt', selfcheck:'zelftest mislukt', readonly:'niet schrijfbaar', path:'geen volledig pad' };
const gb=(n:number)=>n>=1e12?(n/1e12).toLocaleString('nl-NL',{maximumFractionDigits:1})+' TB':(n/1e9).toLocaleString('nl-NL',{maximumFractionDigits:1})+' GB';
const when=(t:number)=>t?new Date(t*1000).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Nog nooit';
const date=(t:number)=>new Date(t*1000).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'});
const fact=(t:string,v:string)=>`<dt class="small">${t}</dt><dd>${v}</dd>`;

/** What the machine says it can do, in words. */
export function offerText(o:Offers) {
  const kinds=(o.processing?.kinds||[]).map(k=>kindLabels[k]||k);
  const pools=(o.pools||[]).map(p=>`${p.id==='main'?'Opslagmap':'Catalogusmap'} voor ${p.classes.map(c=>classLabels[c]||c).join(', ')}`+
    (p.ok?` · ${gb(p.free)} vrij`:` · ${reasons[p.reason||'']||'niet bruikbaar'}`));
  const checks=(o.processing?.checks||[]).map(c=>`${checkLabels[c.name]||c.name} ${c.ok?'werkt':reasons[c.reason||'']||'mislukt'}`);
  return { make:kinds.length?'Kan maken: '+kinds.join(', ')+(o.processing?.restricted?' (beperkt op de machine)':''):'Maakt niets: geen werkende ffmpeg gevonden',
    pools:pools.length?pools.join(' · '):'Geen mappen aangeboden', checks:checks.join(' · '),
    host:[o.os&&o.arch?`${o.os}/${o.arch}`:'',o.cpus?`${o.cpus} kernen`:''].filter(Boolean).join(' · ') };
}

/** The duties this machine could take, in a fixed order: data first. */
function dutyChoices(m:LinkedMachine) {
  const o=m.offers||{}, out:{subject:string;label:string}[]=[];
  const pool=(c:string)=>(o.pools||[]).some(p=>p.ok&&p.classes.includes(c));
  if(pool('recordings'))out.push({subject:'class:recordings',label:'Opnames bewaren'});
  if(pool('catalogue'))out.push({subject:'class:catalogue',label:'Catalogus bouwen en doorzoeken'});
  if(pool('backups'))out.push({subject:'class:backups',label:'Back-ups van de database bewaren'});
  for(const k of o.processing?.kinds||[])out.push({subject:'job:'+k,label:(kindLabels[k]||k).replace(/^./,c=>c.toUpperCase())+' maken'});
  // A duty it no longer offers stays visible, so it can be switched off.
  for(const d of m.duties||[])if(!out.some(c=>c.subject===d))out.push({subject:d,label:d.startsWith('class:')?(classLabels[d.slice(6)]||d)+' (niet meer aangeboden)':(kindLabels[d.slice(4)]||d)+' (niet meer aangeboden)'});
  return out;
}

function dutyText(m:LinkedMachine) {
  const d=m.duties||[];
  if(!d.length)return 'Nog niets. Een nieuwe machine doet niets tot je kiest wat hij doet.';
  return d.map(x=>x.startsWith('class:')?(classLabels[x.slice(6)]||x)+' bewaren':(kindLabels[x.slice(4)]||x)).join(', ');
}

/** What a pause means for this machine's duties, in words. */
export function pauseText(m:Pick<LinkedMachine,'duties'>) {
  const d=m.duties||[], out=['Krijgt geen nieuw werk; wat al loopt maakt hij af.'];
  if(d.some(x=>x.startsWith('job:')))out.push('Deze server neemt zijn taken over na de terugvaltijd.');
  if(d.includes('class:recordings'))out.push('Opnames die erop staan blijven leesbaar; nieuwe kopieën wachten op deze server.');
  if(d.includes('class:catalogue'))out.push('Liedjes zoeken gebeurt zolang online.');
  if(d.includes('class:backups'))out.push('Er worden geen nieuwe back-ups gemaakt; Beheer waarschuwt als de laatste te oud wordt.');
  return out.join(' ');
}

function card(m:LinkedMachine) {
  const [label,warn]=statusLabel[m.status];
  const paused=m.state!=='revoked'&&!!m.paused;
  const t=offerText(m.offers||{});
  const choices=m.state==='revoked'?[]:dutyChoices(m);
  return `<article class="admcard" data-machine="${esc(m.id)}" data-status="${m.status}">
    <div class="admrow"><h4 class="grow">${icon('device')} ${esc(m.name)}</h4>${paused?`<span class="admpill" data-paused>Gepauzeerd</span>`:''}<span class="admpill${warn?' warn':''}">${label}</span></div>
    <dl>${fact('Versie',esc(m.version||'Niet gemeld'))}${fact('Laatste contact',esc(when(m.seen)))}
      ${t.host?fact('Machine',esc(t.host)):''}${fact('Kan',esc(t.make))}${fact('Mappen',esc(t.pools))}
      ${t.checks?fact('Zelftest',esc(t.checks)):''}
      ${m.state==='revoked'?'':fact('Doet',esc(dutyText(m)))}
      ${m.state==='revoked'?fact('Ingetrokken',esc(m.revoked?date(m.revoked):'')):fact('Toegang',`Wederzijdse TLS · certificaat tot ${esc(date(m.cert_not_after))}, vernieuwt zichzelf`)}
      ${m.allow_from&&m.state!=='revoked'?fact('Vanaf',esc(m.allow_from)):''}
      ${fact('Gekoppeld',esc(date(m.created)+(m.created_by?' · code van '+m.created_by:'')))}</dl>
    ${paused?`<p class="small admworkerhint" data-pause-note>Gepauzeerd sinds ${esc(when(m.paused!))}. ${esc(pauseText(m))} De taken blijven aangevinkt.</p>`:''}
    ${m.status==='unreachable'?'<p class="small admworkerhint warn">Al 20 seconden geen contact. Controleer of <code>akkoord-machine</code> draait en het netwerk naar deze server open is.</p>':''}
    ${choices.length?`<fieldset data-duties="${esc(m.id)}"><legend class="small">Taken voor ${esc(m.name)}</legend>
      ${choices.map(c=>`<label><input type="checkbox" data-duty="${esc(c.subject)}" ${(m.duties||[]).includes(c.subject)?'checked':''}> <span>${esc(c.label)}</span></label>`).join('')}
      <p class="small">Wat geen machine doet, doet deze server. Opslag kiest op welke machine opnames staan; per band kies je daarna wat er komt.</p></fieldset>`:''}
    ${m.state!=='revoked'?`<div class="admrow"><button type="button" class="sm${paused?' pri':''}" data-machine-pause="${esc(m.id)}" data-on="${paused?'':'1'}">${icon(paused?'play':'pause')} ${paused?'Hervatten':'Pauzeren'}</button><button type="button" class="sm" data-machine-retire="${esc(m.id)}">Uitfaseren</button><button type="button" class="sm" data-machine-revoke="${esc(m.id)}">Toegang intrekken</button></div>`:''}
  </article>`;
}

/** The "Gekoppelde machines" box; draws itself and redraws after changes. */
export async function drawLinked(box:HTMLElement, adm:Admin, changed?:()=>void) {
  const r=await adm<MachineRegistry>('GET','/api/admin/machines');
  if(!box.isConnected)return;
  if(!r.ok){box.innerHTML='<p class="small">Gekoppelde machines laden lukte niet.</p>';return}
  const {listener}=r.j, listen=r.j.listen||[], machines=r.j.machines||[];
  const live=machines.filter(m=>m.state!=='revoked'), gone=machines.filter(m=>m.state==='revoked');
  const off=listener!=='on';
  box.innerHTML=`<div class="admrow"><h3 class="grow">${icon('link')} Gekoppelde machines</h3>
      <button type="button" class="sm pri" data-machine-add ${off?'disabled':''}>${icon('plus')} Machine toevoegen</button></div>
    <p class="small">Machines met dezelfde Akkoord-versie die zelf verbinding maken met deze server, via wederzijdse TLS op een privé adres${listen.length?` (${esc(listen.join(' · '))})`:''}. Ze krijgen pas taken als je die kiest.</p>
    ${listener==='off'?'<p class="small admworkerhint" data-machines-off>Koppelen staat uit. Zet <code>AKKOORD_MACHINES_LISTEN</code> in de deploy-instellingen (een privé adres, bijvoorbeeld <code>127.0.0.1:42090</code>) en deploy opnieuw.</p>':''}
    ${listener==='failed'?'<p class="small admworkerhint warn" role="alert">De koppelpoort kon niet open. Controleer het adres in <code>AKKOORD_MACHINES_LISTEN</code> en het serverlog.</p>':''}
    ${live.length?`<div class="admgrid">${live.map(card).join('')}</div>`:off?'':'<p class="small" data-machines-none>Nog geen machines. Alles werkt ook met alleen deze server.</p>'}
    ${gone.length?`<details><summary class="small">Ingetrokken (${gone.length})</summary><div class="admgrid">${gone.map(card).join('')}</div></details>`:''}`;
  box.querySelector<HTMLButtonElement>('[data-machine-add]')!.onclick=()=>void addMachine(adm,()=>drawLinked(box,adm,changed));
  const dutyErr:Record<string,string>={ offer:'Die machine biedt dat (nu) niet aan.', storage:'Opnames op een machine staan op deze server niet aan. Zet AKKOORD_MACHINES_LISTEN en deploy opnieuw.',
    held:'Een andere machine bewaart dit al. Haal het daar eerst weg.', in_use:'Er staan nog kopieën op deze machine. Zet eerst in Opslag alle banden op Alleen deze server en wacht tot alles terug is.' };
  for(const f of box.querySelectorAll<HTMLFieldSetElement>('[data-duties]'))for(const c of f.querySelectorAll<HTMLInputElement>('[data-duty]'))c.onchange=async()=>{
    const m=machines.find(x=>x.id===f.dataset.duties)!, on=c.checked;
    c.disabled=true;
    const res=await adm<{reason?:string}>('PUT',`/api/admin/machines/${encodeURIComponent(m.id)}/duties`,{subject:c.dataset.duty,on,rev:m.rev});
    if(res.ok)toast(on?`${m.name} doet dit nu.`:`${m.name} doet dit niet meer. Deze server neemt het over.`);
    else toast(dutyErr[(res.j as any)?.reason||'']||(res.status===409?'De machine veranderde intussen. Bekijk hem opnieuw.':'Opslaan lukte niet.'),8000,'shake');
    await drawLinked(box,adm,changed); changed?.();
  };
  for(const b of box.querySelectorAll<HTMLButtonElement>('[data-machine-pause]'))b.onclick=async()=>{
    const m=machines.find(x=>x.id===b.dataset.machinePause)!, on=b.dataset.on==='1';
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/pause`,{paused:on,rev:m.rev});
    if(res.ok)toast(on?`${m.name} is gepauzeerd. Deze server neemt het werk over.`:`${m.name} doet weer mee.`);
    else toast(res.status===409?'De machine veranderde intussen. Bekijk hem opnieuw.':on?'Pauzeren lukte niet.':'Hervatten lukte niet.',6000,'shake');
    await drawLinked(box,adm,changed); changed?.();
  };
  for(const b of box.querySelectorAll<HTMLButtonElement>('[data-machine-retire]'))b.onclick=async()=>{
    const m=machines.find(x=>x.id===b.dataset.machineRetire)!;
    b.disabled=true;
    const chk=await adm<{blockers:string[]}>('GET',`/api/admin/machines/${encodeURIComponent(m.id)}/retire`);
    b.disabled=false;
    if(!chk.ok){toast('Controleren lukte niet.',6000,'shake');return}
    const left=chk.j.blockers||[];
    if(left.length){
      toast(`${m.name} kan nog niet weg. `+left.map(x=>x==='recordings'?'Er staan nog opnames op. Zet in Opslag alle banden op Alleen deze server en wacht tot alles terug is.':'De catalogus draait erop. Kies bij Catalogus eerst Deze server.').join(' '),10000,'shake');
      return;
    }
    if(!await modal({title:`${m.name} uitfaseren?`,note:'Er staat niets meer op dat deze server nodig heeft. De machine krijgt geen taken meer en wordt losgekoppeld; deze server doet zijn werk. Opnieuw koppelen kan met een nieuwe code.',ok:'Uitfaseren'}))return;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/retire`,{rev:m.rev});
    if(res.ok)toast(`${m.name} is uitgefaseerd.`);
    else toast(res.status===409?'Er kwam intussen iets bij op de machine. Kijk opnieuw.':'Uitfaseren lukte niet.',6000,'shake');
    await drawLinked(box,adm,changed); changed?.();
  };
  for(const b of box.querySelectorAll<HTMLButtonElement>('[data-machine-revoke]'))b.onclick=async()=>{
    const m=machines.find(x=>x.id===b.dataset.machineRevoke)!;
    if(!await modal({title:`Toegang van ${m.name} intrekken?`,note:'Voor noodgevallen. De machine wordt direct losgekoppeld en het certificaat werkt nooit meer; zijn taken gaan terug naar deze server. Kopieën op de machine blijven daar en zijn vanaf nu onbereikbaar. Netjes stoppen doe je met Uitfaseren.',ok:'Toegang intrekken'}))return;
    if(!b.isConnected)return;
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/revoke`,{rev:m.rev});
    if(res.ok)toast(`Toegang van ${m.name} ingetrokken.`);
    else toast(res.status===409?'De machine veranderde intussen. Bekijk hem opnieuw.':'Intrekken lukte niet.',6000,'shake');
    await drawLinked(box,adm,changed); changed?.();
  };
}

/** Machine toevoegen: a name, then a single-use code with the ways to
 *  install, then wait until the machine reports in. */
async function addMachine(adm:Admin, done:()=>void) {
  const back=document.activeElement as HTMLElement|null;
  const d=document.createElement('dialog');
  d.className='dlg'; d.id='admMachineDlg'; d.setAttribute('aria-labelledby','admMachineDlgH');
  d.innerHTML=`<form><h2 id="admMachineDlgH">${icon('device')}<span>Machine toevoegen</span></h2>
    <label class="dlgf"><span>Naam</span><input name="name" required maxlength="40" autocomplete="off" spellcheck="false" placeholder="bijvoorbeeld kelder"></label>
    <p class="small">Letters, cijfers, spaties, punten en streepjes. De koppelcode werkt 30 minuten en één keer.</p>
    <p class="small" role="alert" data-error hidden></p>
    <div class="dlga"><button type="button" data-close>Annuleren</button><button class="pri" data-make>Code maken</button></div></form>`;
  document.body.append(d);
  let timer=0, closed=false;
  const end=()=>{ if(closed)return; closed=true; clearInterval(timer); if(d.open)d.close(); d.remove(); back?.focus?.({preventScroll:true}); done() };
  d.onclose=end;
  const form=d.querySelector('form')!;
  form.querySelector<HTMLButtonElement>('[data-close]')!.onclick=end;
  d.showModal();
  form.querySelector<HTMLInputElement>('[name=name]')!.focus();
  form.onsubmit=async e=>{
    e.preventDefault();
    const name=form.querySelector<HTMLInputElement>('[name=name]')!.value.trim();
    const make=form.querySelector<HTMLButtonElement>('[data-make]')!, err=form.querySelector<HTMLElement>('[data-error]')!;
    if(!name||make.disabled)return;
    make.disabled=true;
    const r=await adm<{code:string;name:string;expires:number}>('POST','/api/admin/machines/codes',{name});
    if(closed)return;
    if(!r.ok){
      make.disabled=false; err.hidden=false;
      err.textContent=(r.j as any)?.taken?'Er is al een gekoppelde machine met deze naam.':(r.j as any)?.off?'Koppelen staat uit op deze server.':r.status===400?'Kies een naam met letters, cijfers, spaties, punten of streepjes.':'Een code maken lukte niet.';
      return;
    }
    const {code,name:n,expires}=r.j;
    const until=new Date(expires*1000).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'});
    const route=(label:string,text:string,id:string)=>`<div class="route"><span class="small">${label}</span><div><code data-copy-text="${id}">${esc(text)}</code>
      <button type="button" class="sm" data-copy="${id}" aria-label="${esc(label)} kopiëren">${icon('copy')}</button></div></div>`;
    form.onsubmit=e=>{e.preventDefault(); end()};
    form.innerHTML=`<h2 id="admMachineDlgH">${icon('device')}<span>${esc(n)} toevoegen</span></h2>
      ${route(`Koppelcode · één keer te gebruiken, geldig tot ${until}`,code,'code')}
      <p class="small">Installeer Akkoord op die machine. Kies wat bij je past:</p>
      ${route('Vanaf je beheerlaptop (checkout)',`make machine HOST=beheer@${n.replace(/\s+/g,'-')} CODE=${code}`,'make')}
      ${route('Al geïnstalleerd: zet de code in /etc/akkoord-machine/join en herstart',`sudo sh -c 'echo ${code} > /etc/akkoord-machine/join && systemctl restart akkoord-machine'`,'join')}
      <p class="small">De code staat alleen hier. Akkoord bewaart hem niet en toont hem niet nog eens.</p>
      <p class="small" data-wait role="status" aria-live="polite">${icon('auto')} Wacht tot ${esc(n)} zich meldt…</p>
      <p class="small">Een nieuwe machine doet niets tot jij kiest wat hij doet.</p>
      <div class="dlga"><button class="pri" data-close>Sluiten</button></div>`;
    for(const b of form.querySelectorAll<HTMLButtonElement>('[data-copy]'))b.onclick=async()=>{
      const text=form.querySelector<HTMLElement>(`[data-copy-text="${b.dataset.copy}"]`)!.textContent||'';
      toast(await copy(text)?'Gekopieerd.':'Kopiëren lukte niet. Selecteer de tekst.',2500);
    };
    form.querySelector<HTMLButtonElement>('[data-close]')!.onclick=end;
    const wait=form.querySelector<HTMLElement>('[data-wait]')!;
    const poll=async()=>{
      const l=await adm<MachineRegistry>('GET','/api/admin/machines');
      if(closed||!l.ok)return;
      const m=l.j.machines.find(x=>x.name===n&&x.state==='active');
      if(m){
        clearInterval(timer);
        const t=offerText(m.offers||{});
        wait.innerHTML=`${icon('check')} <span><b>${esc(n)} is gekoppeld</b>${t.host?' · '+esc(t.host):''} · ${esc(t.make)} · ${esc(t.pools)}</span>`;
        wait.dataset.linked='';
      } else if(Date.now()/1000>expires) {
        clearInterval(timer);
        wait.textContent='De code is verlopen. Maak een nieuwe.';
      }
    };
    timer=window.setInterval(()=>void poll(),2000);
  };
}
