import { locale, tn, t as uiText, uiTable } from './i18n.ts';
// Server → Inrichten → Video en live. Only the server talks to Frameworks.
// A replacement token is never copied into page state.
import { esc, type ApiRes } from './core.ts';
import {bytes} from './units.ts';
import { chooseVideo, videoLocation, type VideoReport } from './adminvideo.ts';
import { icon } from './icons.ts';

type Admin = <T=any>(method:string, path:string, body?:unknown) => Promise<ApiRes<T>>;
interface Plan { key:string; label:string; live_hours?:number; frameworks_gb?:number; live:boolean }
interface Usage {
  plan?:string;
  account?:number; workspace?:number; name:string; count:number; bytes:number;
  seconds:number; pending:number; failed:number; only:number;
}
interface Status {
  video_bytes:number; video_rule:boolean; video_bands:boolean;
  endpoint:string; fixed:boolean; file:boolean; rev:number; connected:boolean; ready:boolean;
  on:boolean; tier:string; verified:boolean; issue:string; failures:number; checked:number; key_lost?:boolean;
  orphans:number; orphan_bytes:number; rotated:number; video_days:number; dvr_days:number; usage:Usage[]|null; disconnecting:boolean;
  lost?:Lost[];
}
// What giving up would lose while Frameworks does not answer (fwgone.go).
interface Lost { band?:number; name:string; videos:number; streams:number; bytes:number }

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
  reachable:uiText('fw.goneReachable'),
}));

// Frameworks gone for good (M52 R2-9): a tenant that no longer answers
// cannot give its video back. The admin sees per band what lived only
// there, and gives it up after typing the server name.
function gone(s:Status,host:string){
  if(!s.connected||!(s.failures>=3||s.disconnecting&&s.issue)) return '';
  const lost=s.lost??[];
  return `<details class="admcard" id="fwGone" ${s.disconnecting?'open':''}><summary>${uiText('fw.goneTitle')}</summary>
    <p>${uiText('fw.goneLead')}</p>
    ${lost.length?`<table data-fw-lost><thead><tr><th>${uiText('fw.goneWho')}</th><th>${uiText('fw.goneVideos')}</th><th>${uiText('fw.goneStreams')}</th><th>${uiText('fw.goneSize')}</th></tr></thead>
      <tbody>${lost.map(l=>`<tr><th scope="row">${esc(l.band?l.name:uiText('firstcard.musician')+' · '+l.name)}</th><td>${l.videos}</td><td>${l.streams}</td><td>${bytes(l.bytes)}</td></tr>`).join('')}</tbody></table>
      <p class="small">${uiText('fw.goneTell')}</p>`:`<p>${uiText('fw.goneNone')}</p>`}
    <label class="field">${uiText('fw.goneConfirm',{host:esc(host)})}<input type="text" id="fwGoneConfirm" autocomplete="off" spellcheck="false"></label>
    <button type="button" data-fw="giveup" disabled>${uiText('fw.goneButton')}</button>
  </details>`;
}
const day=(n:number)=>n?new Date(n*1000).toLocaleString(locale()):uiText('uiOverleg.nogNiet');
const term=(d:number)=>d?tn('login.days',d):uiText('fw.unlimited');
const num=(n:number)=>n.toLocaleString(locale(),{maximumFractionDigits:2});
const limit=(n?:number)=>n?num(n):uiText('fw.unlimited');
const meter=(n:number,max?:number)=>max?`<progress value="${Math.min(n,max)}" max="${max}"></progress>`:'';

function limits(plans:Plan[],rows:Usage[]){
  return `<h3>${uiText('fw.limits')}</h3>
    <table><thead><tr><th>${uiText('uiBeheer.plan')}</th><th>${uiText('fw.hours')}</th><th>${uiText('fw.concurrent')}</th><th>${uiText('fw.gb')}</th></tr></thead>
    <tbody>${plans.map(p=>`<tr><th scope="row">${esc(p.label)}</th><td>${limit(p.live_hours)}</td><td>${uiText(p.live?'fw.one':'firstday.off')}</td><td>${limit(p.frameworks_gb)}</td></tr>`).join('')}</tbody></table>
    ${rows.length?`<h4>${uiText('fw.month')}</h4><table><thead><tr><th>${uiText('fw.who')}</th><th>${uiText('fw.hours')}</th><th>${uiText('fw.gb')}</th></tr></thead>
    <tbody>${rows.map(u=>{
      const p=plans.find(p=>p.key===u.plan),hours=u.seconds/3600,gb=u.bytes/(1<<30);
      const name=u.workspace?u.name:u.account?uiText('firstcard.musician')+' · '+(u.name||'#'+u.account):uiText('fw.cleanup');
      return `<tr><th scope="row">${esc(name)}${u.pending||u.failed?`<div class="small">${uiText('fw.queue',{n:u.pending,failed:u.failed})}</div>`:''}</th>
      <td>${num(hours)}${p?.live_hours?' / '+num(p.live_hours):''}${meter(hours,p?.live_hours)}</td>
      <td>${bytes(u.bytes)}${meter(gb,p?.frameworks_gb)}</td></tr>`;
    }).join('')}</tbody></table>`:''}`;
}

// Live follows a switch per plan (Beheer → Plannen). Say where it is on and
// lead straight to that switch; a musician's own stream follows basis.
function livePlans(plans:Plan[]){
  const on=plans.filter(p=>p.live),basis=plans.find(p=>p.key==='basis');
  return `<div id="fwLivePlans"><p${on.length?'':' role="status"'}>${on.length?uiText('fw.liveOn',{plans:esc(on.map(p=>p.label||p.key).join(', '))}):`<strong>${uiText('fw.liveNone')}</strong>`}
    ${uiText('uiBeheer.kiesPerPlanWelkeBands')}</p>
    ${basis?`<p class="small">${uiText('fw.liveHome',{plan:esc(basis.label||basis.key)})}</p>`:''}
    <div class="admrow">${plans.map(p=>`<a class="btn sm" data-live-plan="${esc(p.key)}" href="/beheer?tab=plannen&amp;plan=${encodeURIComponent(p.key)}#live">${uiText('fw.livePlan',{plan:esc(p.label||p.key),state:uiText(p.live?'common.on':'firstday.off')})}</a>`).join('')}</div></div>`;
}

function placement(v:VideoReport){
  const show=(r:VideoReport['default'],recordings:string)=>`${esc(videoLocation(v,r,recordings))} · ${uiText(r.delivery?'uiBeheer.viaFrameWorks':'uiBeheer.viaAkkoord')}${!r.delivery&&v.encoder?' · '+uiText(r.small?'uiBeheer.zuinigeKopie480p':'uiBeheer.zonderZuinigeKopie'):''}`;
  return `<div class="admrow"><h3 class="grow">${uiText('fw.where')}</h3><button data-edit="default">${uiText('set.change')}</button></div>
    <p>${show(v.default,v.recordings)}</p>
    ${(v.bands||[]).filter(b=>b.override).map(b=>`<p><b>${esc(b.name)}</b><br>${show(b,b.recordings)}</p>`).join('')}
    <button data-edit="band">${uiText('uiBeheer.perBandAnders')}</button>`;
}

export async function drawFrameworks(box:HTMLElement,adm:Admin,plans:Plan[]) {
  let video:VideoReport|undefined;
  const path='/api/admin/frameworks';
  const refresh=async(msg='')=>{
    const [r,v]=await Promise.all([adm<Status>('GET',path),adm<VideoReport>('GET','/api/admin/video-placement')]);
    video=v.ok?v.j:undefined;
    if (!box.isConnected) return;
    if (!r.ok) { box.textContent=uiText('uiBeheer.konDeVideoinstellingenNietOphalen'); return }
    draw(r.j,msg);
  };
  const button=(action:string,label:string)=>`<button type="button" data-fw="${action}">${label}</button>`;
  function draw(s:Status,message='') {
    const rows=s.usage??[];
    const total=(field:'count'|'bytes'|'pending'|'failed'|'only')=>rows.reduce((n,r)=>n+r[field],0);
    const state=s.disconnecting?uiText('fw.cleanup'):!s.connected?uiText('firstday.off'):s.failures>=3?uiText('fw.disrupted'):!s.verified?uiText('uiBeheer.nietGeverifieerd'):s.ready?uiText('common.on'):uiText('firstday.off');
    const only=total('only');
    const risk=only>0&&s.video_days>0;
    const host=location.hostname;
    box.innerHTML=`<style>
      #admFW,.fwCols,.fwStack{display:grid;min-width:0;gap:14px;align-items:start;overflow-wrap:anywhere}
      .fwCols{grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr))}
      #admFW table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:14px;text-align:left}
      #admFW :is(th,td){padding:8px 4px;vertical-align:top;border-bottom:1px solid var(--line)}
      #admFW thead th:nth-child(4){width:29%}
      #admFW progress{width:100%;height:8px;display:block;margin-top:4px;accent-color:var(--ok)}
      #admFW :is(h4,p){margin:0}
      #admFW :is(button,input){max-width:100%;min-height:44px;white-space:normal}
      :is(#fwRemove,#fwGone)[open]>*+*{margin-top:10px}
      #fwRisk{border-color:var(--warn);color:var(--warn)}
      #fwMessage:empty{display:none}
    </style><div id="admFW" data-state="${state}">
      <section class="admcard">
        <div class="admrow"><h3 class="grow">${icon('video')} ${uiText('uiBeheer.videoEnLive')}</h3><span class="admpill" id="fwState">${state}</span></div>
        <p>${uiText('uiBeheer.frameworksVerzorgtVideoEnLive')}</p>
        ${s.key_lost?`<p role="alert" data-fw-key-lost>${uiText('provkey.fw')}</p>`:''}
        ${s.issue?`<p role="status">${esc(messages[s.issue]??uiText('uiBeheer.deLaatsteControleIsMislukt'))}</p>`:''}
        ${s.failures>=3?`<p>${uiText('uiBeheer.akkoordControleertDeVerbindingElke')}</p>`:''}
        ${s.connected?`<p>${uiText('uiBeheer.abonnement')} <strong>${esc(s.tier||uiText('uiBeheer.onbekend'))}</strong> · ${uiText(s.verified?'fw.verified':'fw.verify')}</p>
          <p>${uiText('uiBeheer.bewaartermijnVoorNieuweVideoS')} ${term(s.video_days)}<br>${uiText('uiBeheer.liveOpnames')} ${term(s.dvr_days)}</p>
          <p class="small">${uiText('uiBeheer.laatsteControle')} ${day(s.checked)}<br>${uiText('uiBeheer.ondertekeningssleutelGemaakt')} ${day(s.rotated)}</p>
          <div class="admrow">${button('check',uiText('uiBeheer.controleren'))}${s.disconnecting?'':s.on?button('off',uiText('copy.disable')):s.verified?button('on',uiText('uiIk.aanzetten')):''}
          ${s.verified&&!s.disconnecting?button('rotate',uiText('fw.rotate')):''}</div>
          <p class="small">${uiText('uiBeheer.uitzettenPauzeertLiveEnPubliek')}</p>`:''}
        ${s.disconnecting?`<p>${uiText('uiBeheer.akkoordRuimtDeExterneKopieen')}</p>`:`
        <details ${s.connected?'':'open'}><summary>${s.connected?uiText('uiBeheer.apiTokenVervangen'):uiText('uiBeheer.frameworksKoppelen')}</summary>
          <form id="fwForm" style="display:grid;gap:8px;min-width:0">
            ${s.connected?'':`<ol class="small" data-fw-steps style="margin:0;padding-inline-start:20px;display:grid;gap:4px">
              <li>${uiText('fw.step1')}</li><li>${uiText('fw.step2')}</li><li>${uiText('fw.step3')}</li><li>${uiText('fw.step4')}</li></ol>
              <p class="small">${uiText('fw.sends')}</p>`}
            <label for="fwEndpoint">${uiText('uiBeheer.httpsAdresVanDeGraphQL')}</label>
            <input id="fwEndpoint" style="width:100%;min-width:0" type="url" required value="${esc(s.endpoint)}" ${s.connected||s.fixed?'readonly':''} autocomplete="off" placeholder="https://frameworks.example/graphql" aria-describedby="fwEndpointHelp">
            <p class="small" id="fwEndpointHelp">${uiText(s.fixed?'fw.endpointFixed':'fw.endpointHelp',{env:'<code>AKKOORD_FRAMEWORKS_API</code>'})}</p>
            ${s.file?`<p>${uiText('uiBeheer.hetAPITokenStaatIn',{env:'<code>AKKOORD_FRAMEWORKS_TOKEN_FILE</code>'})}</p>`:`<label for="fwToken">${uiText('fw.token')}</label><input id="fwToken" style="width:100%;min-width:0" type="password" autocomplete="new-password" required>`}
            <p class="small">${uiText('uiBeheer.gebruikEenEigenFrameWorksAccount')}</p>
            <button type="submit" class="pri" data-fw="connect">${uiText('uiBeheer.verbinden')}</button>
          </form>
        </details>`}
        <p role="status" id="fwMessage">${esc(message)}</p>
      </section>
      ${risk?`<section class="admcard admrow" role="alert" id="fwRisk"><div class="grow"><strong>${uiText(s.tier.toLowerCase()==='free'?'fw.free':'fw.expires',{days:s.video_days})}</strong> ${uiText('fw.risk')}</div>
        <button data-edit="${s.video_bands&&video?.default.policy!=='frameworks'?'band':'default'}">${uiText('fw.change')}</button></section>`:''}
      <div class="fwCols"><div class="fwStack">
      <section class="admcard">${video?placement(video):uiText('uiBeheer.videoInstellingenLadenLuktNiet')}</section>
      <section class="admcard">

        <h3>${uiText('uiBeheer.gebruikBijFrameWorks')}</h3>
        <p>${uiText('copy.transfers', {count: total('count'), size: bytes(total('bytes')), queued: total('pending'), failed: total('failed')})}</p>
        ${s.orphans&&!s.disconnecting?`<p>${uiText('copy.orphans', {count: s.orphans, size: bytes(s.orphan_bytes)})}</p>`:''}
      </section></div><div class="fwStack"><section class="admcard">
        ${limits(plans,rows)}
        ${s.ready?livePlans(plans):`<p>${uiText('uiBeheer.eenPlanKanLiveToestaan')} <a href="/beheer?tab=plannen">${uiText('uiBeheer.plannenBekijken')}</a></p>`}
      </section>
        ${gone(s,host)}
        ${s.connected&&!s.disconnecting?`<details class="admcard" id="fwRemove"><summary>${uiText('uiBeheer.ontkoppelenEnOpruimen')}</summary>
          <p>${uiText('uiBeheer.verwijderAlleExterneBestandenEn')}</p>
          ${only||s.video_rule||s.video_bands||s.video_bytes?`<p>${total('only')} ${uiText('uiBeheer.videoSStaanAlleenBij')} ${bytes(s.video_bytes)} ${uiText('uiBeheer.inKiesEerstEenAndere')}</p>
            ${!s.ready?`<p>${uiText('uiBeheer.zetDeVerbindingEerstWeer')}</p>`:''}
            ${s.video_rule?`<button data-restore="default">${uiText('uiBeheer.terughalenNaar')}</button>`:''}
            ${s.video_bands?`<button data-restore="band">${uiText('uiBeheer.terughalenPerBand')}</button>`:''}
            ${!s.video_rule&&!s.video_bands?`<p>${uiText('uiBeheer.akkoordControleertDeTeruggehaaldeBestanden')}</p>`:''}`:
            `<label class="field">${uiText('fw.confirm',{host:esc(host)})}<input type="text" id="fwConfirm" autocomplete="off" spellcheck="false"></label>
              <button type="button" data-fw="disconnect" disabled>${uiText('uiBeheer.definitiefOntkoppelen')}</button>`}
        </details>`:''}
      </div></div></div>`;
    const field=box.querySelector<HTMLInputElement>('#fwConfirm');
    const remove=box.querySelector<HTMLButtonElement>('[data-fw=disconnect]');
    const confirmed=()=>!!host&&field?.value===host;
    if(field&&remove)field.oninput=()=>{remove.disabled=!confirmed()};
    const goneField=box.querySelector<HTMLInputElement>('#fwGoneConfirm');
    const giveup=box.querySelector<HTMLButtonElement>('[data-fw=giveup]');
    const goneConfirmed=()=>!!host&&goneField?.value===host;
    if(goneField&&giveup)goneField.oninput=()=>{giveup.disabled=!goneConfirmed()};
    for(const b of box.querySelectorAll<HTMLButtonElement>('[data-edit]')){
      b.onclick=()=>void chooseVideo(adm,b.dataset.edit==='band',refresh);
    }
    for(const b of box.querySelectorAll<HTMLButtonElement>('[data-restore]')){
      b.disabled=!s.ready;
      b.onclick=()=>void chooseVideo(adm,b.dataset.restore==='band',refresh,true);
    }
    const run=async(action:string)=>{
      const output=box.querySelector<HTMLElement>('#fwMessage')!;
      const confirm=action==='disconnect'&&confirmed()||action==='giveup'&&goneConfirmed();
      if(action==='disconnect'&&!confirm){field?.focus();return}
      if(action==='giveup'&&!confirm){goneField?.focus();return}
      const token=box.querySelector<HTMLInputElement>('#fwToken');
      const body=action==='connect'?{endpoint:box.querySelector<HTMLInputElement>('#fwEndpoint')!.value,token:token?.value??''}:{};
      if(token) token.value='';
      box.querySelectorAll('button').forEach(b=>b.disabled=true);
      output.textContent=uiText('uiBeheer.bezig');
      const r=await adm<Status>('POST',path,{rev:s.rev,action,confirm,...body});
      if(!box.isConnected) return;
      if(r.ok) draw(r.j,action==='rotate'?uiText('fw.rotated'):action==='giveup'?uiText('fw.goneDone'):'');
      else {
        const cause=(r.j as any)?.error;
        if(cause==='stale'||action==='check'){await refresh(messages[cause]??uiText('uiBeheer.controleMislukt'));return}
        output.textContent=messages[cause]??uiText('request.failed');
        box.querySelectorAll('button').forEach(b=>b.disabled=b===remove&&!confirmed()||b===giveup&&!goneConfirmed()||b.hasAttribute('data-restore')&&!s.ready);
      }
    };
    const f=box.querySelector<HTMLFormElement>('#fwForm');
    if(f) f.onsubmit=e=>{e.preventDefault();run('connect')};
    box.querySelectorAll<HTMLButtonElement>('[data-fw][type=button]').forEach(b=>b.onclick=()=>run(b.dataset.fw!));
  }
  await refresh();
}
