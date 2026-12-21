// Server → Inrichten → Video en live. Only the server talks to FrameWorks.
// A replacement token is never copied into page state.
import { esc, type ApiRes } from './core.ts';
import { chooseVideo } from './adminvideo.ts';
import { icon } from './icons.ts';

type Admin = <T=any>(method:string, path:string, body?:unknown) => Promise<ApiRes<T>>;
interface Usage {
  account?:number; workspace?:number; name:string; count:number; bytes:number;
  seconds:number; pending:number; failed:number; only:number;
}
interface Status {
  video_bytes:number; video_rule:boolean; video_bands:boolean;
  endpoint:string; fixed:boolean; file:boolean; rev:number; connected:boolean; ready:boolean;
  on:boolean; tier:string; verified:boolean; issue:string; failures:number; checked:number;
  orphans:number; orphan_bytes:number; rotated:number; video_days:number; dvr_days:number; usage:Usage[]|null; disconnecting:boolean;
}

const messages:Record<string,string> = {
  network:'FrameWorks is niet bereikbaar. Controleer het adres en probeer opnieuw.',
  auth:'FrameWorks weigert de sleutel. Controleer het API-token en de rechten.',
  invalid:'Controleer het HTTPS-adres van de GraphQL-API en het token.',
  endpoint:'Ontkoppel eerst de huidige verbinding om van server te wisselen.',
  unverified:'FrameWorks-account nog niet geverifieerd. Verifieer het account bij FrameWorks en kies Controleren.',
  key:'De ondertekeningssleutel ontbreekt. Kies Sleutel vernieuwen.',
  stale:'De instellingen zijn intussen gewijzigd. Controleer de huidige stand.',
  limit:'FrameWorks ontvangt te veel verzoeken. Probeer het over een minuut.',
  only_copy:'Haal de enige kopieën eerst terug om te kunnen ontkoppelen.',
};
const bytes=(n:number)=>n<1048576?Math.ceil(n/1024)+' kB':n<1073741824?Math.ceil(n/1048576)+' MB':(n/1073741824).toLocaleString('nl-NL',{maximumFractionDigits:2})+' GB';
const day=(n:number)=>n?new Date(n*1000).toLocaleString('nl-NL'):'Nog niet';
const term=(d:number)=>d?d+' dagen':'onbeperkt';

export async function drawFrameworks(box:HTMLElement,adm:Admin) {
  const path='/api/admin/frameworks';
  const refresh=async(msg='')=>{
    const r=await adm<Status>('GET',path);
    if (!box.isConnected) return;
    if (!r.ok) { box.textContent='Kon de videoinstellingen niet ophalen.'; return }
    draw(r.j,msg);
  };
  const button=(action:string,label:string)=>`<button type="button" data-fw="${action}">${label}</button>`;
  function draw(s:Status,message='') {
    const rows=s.usage??[];
    const total=(field:'count'|'bytes'|'pending'|'failed'|'only')=>rows.reduce((n,r)=>n+r[field],0);
    const state=s.disconnecting?'Opruimen':!s.connected?'Uit':s.failures>=3?'Verstoord':!s.verified?'Niet geverifieerd':s.ready?'Aan':'Uit';
    const only=rows.filter(u=>u.only);
    box.innerHTML=`<div id="admFW" data-state="${state}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr));gap:14px;align-items:start;overflow-wrap:anywhere">
      <section class="admcard">
        <div class="admrow"><h3 class="grow">${icon('video')} Video en live</h3><span class="admpill" id="fwState">${state}</span></div>
        <p>FrameWorks verzorgt video en live-uitzendingen. De verbinding verandert niet waar bestaande bestanden staan.</p>
        ${s.issue?`<p role="status">${esc(messages[s.issue]??'De laatste controle is mislukt.')}</p>`:''}
        ${s.failures>=3?'<p>Akkoord controleert de verbinding elke minuut. Bestaande lokale kopieën blijven afspeelbaar.</p>':''}
        ${s.connected?`<p>Abonnement · <strong>${esc(s.tier||'Onbekend')}</strong> · ${s.verified?'Account geverifieerd':'Verificatie nodig'}</p>
          <p>Bewaartermijn voor nieuwe video’s · ${term(s.video_days)}<br>Live-opnames · ${term(s.dvr_days)}</p>
          <p class="small">Laatste controle · ${day(s.checked)}<br>Ondertekeningssleutel gemaakt · ${day(s.rotated)}</p>
          <div class="admrow">${button('check','Controleren')}${s.disconnecting?'':s.on?button('off','Uitzetten'):s.verified?button('on','Aanzetten'):''}
          ${s.verified&&!s.disconnecting?button('rotate','Sleutel vernieuwen'):''}</div>
          <p class="small">Uitzetten pauzeert live en publiek terugkijken. Opgeslagen video’s blijven bij FrameWorks. Een video die alleen daar staat is dan tijdelijk niet te bekijken.</p>`:''}
        ${s.disconnecting?'<p>Akkoord ruimt de externe kopieën op. Kies Controleren voor de actuele stand.</p>':`
        <details ${s.connected?'':'open'}><summary>${s.connected?'API-token vervangen':'FrameWorks koppelen'}</summary>
          <form id="fwForm" style="display:grid;gap:8px;min-width:0">
            <label for="fwEndpoint">HTTPS-adres van de GraphQL-API</label>
            <input id="fwEndpoint" style="width:100%;min-width:0" type="url" required value="${esc(s.endpoint)}" ${s.connected||s.fixed?'readonly':''} autocomplete="off">
            ${s.file?'<p>Het API-token staat in een bestand op de server.</p>':'<label for="fwToken">API-token</label><input id="fwToken" style="width:100%;min-width:0" type="password" autocomplete="new-password" required>'}
            <p class="small">Gebruik een eigen FrameWorks-account voor deze server. Bij het koppelen stelt Akkoord de langste toegestane standaardbewaartermijn in voor nieuwe video’s en live-opnames van dit account.</p>
            <button type="submit" class="pri" data-fw="connect">Verbinden</button>
          </form>
        </details>`}
        <p role="status" id="fwMessage">${esc(message)}</p>
      </section>
      <section class="admcard">
        <h3>Gebruik bij FrameWorks</h3>
        <p>${total('count')} bestanden en streams · ${bytes(total('bytes'))} · ${total('pending')} in de wachtrij · ${total('failed')} mislukt</p>
        ${s.orphans&&!s.disconnecting?`<p>Ook gevonden bij FrameWorks · ${s.orphans} niet-gekoppelde bestanden of streams (${bytes(s.orphan_bytes)}). Bij ontkoppelen verwijderen we die ook.</p>`:''}
        ${rows.map(u=>`<p><b>${esc(u.workspace?u.name:u.account?'Muzikant · '+(u.name||'#'+u.account):'In opruiming')}</b><br>${bytes(u.bytes)} · ${(u.seconds/3600).toLocaleString('nl-NL',{maximumFractionDigits:2})} uur live deze maand · ${u.pending} in de wachtrij · ${u.failed} mislukt</p>`).join('')}
        <p>${s.ready?'Kies per plan welke bands video en live mogen gebruiken.':'Een plan kan live toestaan. De verbinding met FrameWorks is nu niet actief.'} <a href="/beheer?tab=plannen">Plannen bekijken</a></p>
        ${s.connected&&!s.disconnecting?`<details id="fwRemove"><summary>Ontkoppelen en opruimen</summary>
          <p>Verwijder alle externe bestanden en streams met het kenmerk van deze server. Publieke terugkijkversies verdwijnen. Deze stap kun je niet terugdraaien.</p>
          ${only.length||s.video_rule||s.video_bands||s.video_bytes?`<p>${total('only')} video’s staan alleen bij FrameWorks. Alle originelen samen nemen ${bytes(s.video_bytes)} in. Kies eerst een andere plek en speel via Akkoord.</p>
            ${!s.ready?'<p>Zet de verbinding eerst weer aan om de bestanden terug te halen.</p>':''}
            ${s.video_rule?'<button data-restore="default">Terughalen naar…</button>':''}
            ${s.video_bands?'<button data-restore="band">Terughalen per band…</button>':''}
            ${!s.video_rule&&!s.video_bands?'<p>Akkoord controleert de teruggehaalde bestanden. Kies Controleren voor de actuele stand.</p>':''}`:
            `<label class="admswitch"><input type="checkbox" id="fwConfirm"> Ik wil deze externe kopieën verwijderen.</label>${button('disconnect','Definitief ontkoppelen')}`}
        </details>`:''}
      </section></div>`;
    for(const b of box.querySelectorAll<HTMLButtonElement>('[data-restore]')){
      b.disabled=!s.ready;
      b.onclick=()=>void chooseVideo(adm,b.dataset.restore==='band',refresh,true);
    }
    const run=async(action:string)=>{
      const output=box.querySelector<HTMLElement>('#fwMessage')!;
      const confirm=!!box.querySelector<HTMLInputElement>('#fwConfirm')?.checked;
      if(action==='disconnect'&&!confirm){output.textContent='Vink eerst aan dat je de kopieën wilt verwijderen.';output.scrollIntoView({block:'nearest'});return}
      const token=box.querySelector<HTMLInputElement>('#fwToken');
      const body=action==='connect'?{endpoint:box.querySelector<HTMLInputElement>('#fwEndpoint')!.value,token:token?.value??''}:{};
      if(token) token.value='';
      box.querySelectorAll('button').forEach(b=>b.disabled=true);
      output.textContent='Bezig…';
      const r=await adm<Status>('POST',path,{rev:s.rev,action,confirm,...body});
      if(!box.isConnected) return;
      if(r.ok) draw(r.j,action==='rotate'?'Sleutel vernieuwd.':'');
      else {
        const cause=(r.j as any)?.error;
        if(cause==='stale'||action==='check'){await refresh(messages[cause]??'Controle mislukt.');return}
        output.textContent=messages[cause]??'Dat lukte niet. Probeer het opnieuw.';
        box.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    };
    const f=box.querySelector<HTMLFormElement>('#fwForm');
    if(f) f.onsubmit=e=>{e.preventDefault();run('connect')};
    box.querySelectorAll<HTMLButtonElement>('[data-fw][type=button]').forEach(b=>b.onclick=()=>run(b.dataset.fw!));
  }
  await refresh();
}
