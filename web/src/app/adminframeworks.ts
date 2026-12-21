import { locale, t as uiText, uiTable } from './i18n.ts';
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

const messages:Record<string,string> = uiTable(() => ({
  network:uiText('uiBeheer.frameworksIsNietBereikbaarControleer'),
  auth:uiText('uiBeheer.frameworksWeigertDeSleutelControleer'),
  invalid:uiText('copy.graphql'),
  endpoint:uiText('uiBeheer.ontkoppelEerstDeHuidigeVerbinding'),
  unverified:uiText('uiBeheer.frameworksAccountNogNietGeverifieerd'),
  key:uiText('uiBeheer.deOndertekeningssleutelOntbreektKiesSleutel'),
  stale:uiText('uiBeheer.deInstellingenZijnIntussenGewijzigd'),
  limit:uiText('uiBeheer.frameworksOntvangtTeVeelVerzoeken'),
  only_copy:uiText('uiBeheer.haalDeEnigeKopieenEerst'),
}));
const bytes=(n:number)=>n<1048576?Math.ceil(n/1024)+' kB':n<1073741824?Math.ceil(n/1048576)+' MB':(n/1073741824).toLocaleString('nl-NL',{maximumFractionDigits:2})+' GB';
const day=(n:number)=>n?new Date(n*1000).toLocaleString(locale()):uiText('uiOverleg.nogNiet');
const term=(d:number)=>d?d+' dagen':'onbeperkt';

export async function drawFrameworks(box:HTMLElement,adm:Admin) {
  const path='/api/admin/frameworks';
  const refresh=async(msg='')=>{
    const r=await adm<Status>('GET',path);
    if (!box.isConnected) return;
    if (!r.ok) { box.textContent=uiText('uiBeheer.konDeVideoinstellingenNietOphalen'); return }
    draw(r.j,msg);
  };
  const button=(action:string,label:string)=>`<button type="button" data-fw="${action}">${label}</button>`;
  function draw(s:Status,message='') {
    const rows=s.usage??[];
    const total=(field:'count'|'bytes'|'pending'|'failed'|'only')=>rows.reduce((n,r)=>n+r[field],0);
    const state=s.disconnecting?'Opruimen':!s.connected?uiText('firstday.off'):s.failures>=3?'Verstoord':!s.verified?uiText('uiBeheer.nietGeverifieerd'):s.ready?uiText('common.on'):uiText('firstday.off');
    const only=rows.filter(u=>u.only);
    box.innerHTML=`<div id="admFW" data-state="${state}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr));gap:14px;align-items:start;overflow-wrap:anywhere">
      <section class="admcard">
        <div class="admrow"><h3 class="grow">${icon('video')} ${uiText('uiBeheer.videoEnLive')}</h3><span class="admpill" id="fwState">${state}</span></div>
        <p>${uiText('uiBeheer.frameworksVerzorgtVideoEnLive')}</p>
        ${s.issue?`<p role="status">${esc(messages[s.issue]??uiText('uiBeheer.deLaatsteControleIsMislukt'))}</p>`:''}
        ${s.failures>=3?`<p>${uiText('uiBeheer.akkoordControleertDeVerbindingElke')}</p>`:''}
        ${s.connected?`<p>${uiText('uiBeheer.abonnement')} <strong>${esc(s.tier||uiText('uiBeheer.onbekend'))}</strong> · ${s.verified?'Account geverifieerd':'Verificatie nodig'}</p>
          <p>${uiText('uiBeheer.bewaartermijnVoorNieuweVideoS')} ${term(s.video_days)}<br>${uiText('uiBeheer.liveOpnames')} ${term(s.dvr_days)}</p>
          <p class="small">${uiText('uiBeheer.laatsteControle')} ${day(s.checked)}<br>${uiText('uiBeheer.ondertekeningssleutelGemaakt')} ${day(s.rotated)}</p>
          <div class="admrow">${button('check','Controleren')}${s.disconnecting?'':s.on?button('off','Uitzetten'):s.verified?button('on','Aanzetten'):''}
          ${s.verified&&!s.disconnecting?button('rotate','Sleutel vernieuwen'):''}</div>
          <p class="small">${uiText('uiBeheer.uitzettenPauzeertLiveEnPubliek')}</p>`:''}
        ${s.disconnecting?`<p>${uiText('uiBeheer.akkoordRuimtDeExterneKopieen')}</p>`:`
        <details ${s.connected?'':'open'}><summary>${s.connected?uiText('uiBeheer.apiTokenVervangen'):uiText('uiBeheer.frameworksKoppelen')}</summary>
          <form id="fwForm" style="display:grid;gap:8px;min-width:0">
            <label for="fwEndpoint">${uiText('uiBeheer.httpsAdresVanDeGraphQL')}</label>
            <input id="fwEndpoint" style="width:100%;min-width:0" type="url" required value="${esc(s.endpoint)}" ${s.connected||s.fixed?'readonly':''} autocomplete="off">
            ${s.file?`<p>${uiText('uiBeheer.hetAPITokenStaatIn')}</p>`:'<label for="fwToken">API-token</label><input id="fwToken" style="width:100%;min-width:0" type="password" autocomplete="new-password" required>'}
            <p class="small">${uiText('uiBeheer.gebruikEenEigenFrameWorksAccount')}</p>
            <button type="submit" class="pri" data-fw="connect">${uiText('uiBeheer.verbinden')}</button>
          </form>
        </details>`}
        <p role="status" id="fwMessage">${esc(message)}</p>
      </section>
      <section class="admcard">
        <h3>${uiText('uiBeheer.gebruikBijFrameWorks')}</h3>
        <p>${uiText('copy.transfers', {count: total('count'), size: bytes(total('bytes')), queued: total('pending'), failed: total('failed')})}</p>
        ${s.orphans&&!s.disconnecting?`<p>${uiText('copy.orphans', {count: s.orphans, size: bytes(s.orphan_bytes)})}</p>`:''}
        ${rows.map(u=>`<p><b>${esc(u.workspace?u.name:u.account?'Muzikant · '+(u.name||'#'+u.account):'In opruiming')}</b><br>${bytes(u.bytes)} · ${(u.seconds/3600).toLocaleString('nl-NL',{maximumFractionDigits:2})} ${uiText('uiBeheer.uurLiveDezeMaand')} ${u.pending} in de wachtrij · ${u.failed} mislukt</p>`).join('')}
        <p>${s.ready?uiText('uiBeheer.kiesPerPlanWelkeBands'):uiText('uiBeheer.eenPlanKanLiveToestaan')} <a href="/beheer?tab=plannen">${uiText('uiBeheer.plannenBekijken')}</a></p>
        ${s.connected&&!s.disconnecting?`<details id="fwRemove"><summary>${uiText('uiBeheer.ontkoppelenEnOpruimen')}</summary>
          <p>${uiText('uiBeheer.verwijderAlleExterneBestandenEn')}</p>
          ${only.length||s.video_rule||s.video_bands||s.video_bytes?`<p>${total('only')} ${uiText('uiBeheer.videoSStaanAlleenBij')} ${bytes(s.video_bytes)} ${uiText('uiBeheer.inKiesEerstEenAndere')}</p>
            ${!s.ready?`<p>${uiText('uiBeheer.zetDeVerbindingEerstWeer')}</p>`:''}
            ${s.video_rule?`<button data-restore="default">${uiText('uiBeheer.terughalenNaar')}</button>`:''}
            ${s.video_bands?`<button data-restore="band">${uiText('uiBeheer.terughalenPerBand')}</button>`:''}
            ${!s.video_rule&&!s.video_bands?`<p>${uiText('uiBeheer.akkoordControleertDeTeruggehaaldeBestanden')}</p>`:''}`:
            `<label class="admswitch"><input type="checkbox" id="fwConfirm"> ${uiText('uiBeheer.ikWilDezeExterneKopieen')}</label>${button('disconnect',uiText('uiBeheer.definitiefOntkoppelen'))}`}
        </details>`:''}
      </section></div>`;
    for(const b of box.querySelectorAll<HTMLButtonElement>('[data-restore]')){
      b.disabled=!s.ready;
      b.onclick=()=>void chooseVideo(adm,b.dataset.restore==='band',refresh,true);
    }
    const run=async(action:string)=>{
      const output=box.querySelector<HTMLElement>('#fwMessage')!;
      const confirm=!!box.querySelector<HTMLInputElement>('#fwConfirm')?.checked;
      if(action==='disconnect'&&!confirm){output.textContent=uiText('uiBeheer.vinkEerstAanDatJe');output.scrollIntoView({block:'nearest'});return}
      const token=box.querySelector<HTMLInputElement>('#fwToken');
      const body=action==='connect'?{endpoint:box.querySelector<HTMLInputElement>('#fwEndpoint')!.value,token:token?.value??''}:{};
      if(token) token.value='';
      box.querySelectorAll('button').forEach(b=>b.disabled=true);
      output.textContent=uiText('uiBeheer.bezig');
      const r=await adm<Status>('POST',path,{rev:s.rev,action,confirm,...body});
      if(!box.isConnected) return;
      if(r.ok) draw(r.j,action==='rotate'?'Sleutel vernieuwd.':'');
      else {
        const cause=(r.j as any)?.error;
        if(cause==='stale'||action==='check'){await refresh(messages[cause]??uiText('uiBeheer.controleMislukt'));return}
        output.textContent=messages[cause]??uiText('request.failed');
        box.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    };
    const f=box.querySelector<HTMLFormElement>('#fwForm');
    if(f) f.onsubmit=e=>{e.preventDefault();run('connect')};
    box.querySelectorAll<HTMLButtonElement>('[data-fw][type=button]').forEach(b=>b.onclick=()=>run(b.dataset.fw!));
  }
  await refresh();
}
