// The management host supplies the exact offer and owns the installation.
// This screen can only request a decision about the revision it displayed.
// On one box the Compose helper is that host (internal/updater): the
// designated admin asks it for a release here, reads the admin notes of the
// versions in between, and approves the switch.
import { esc, modal, toast, type ApiRes } from './core.ts';
import { t } from './i18n.ts';
import { noteItem, type AdminNote } from './adminversion.ts';

interface UpAdmin { id:number; name:string }
interface Policy { auto:boolean; hold:boolean; from:string; until:string; timezone:string }
interface Helper { connected:boolean; ago:number; step:string; running?:string; problem?:string; tag?:string; compose?:string }
interface Update extends Policy {
  rev:number; designated:boolean; plan?:string; tag?:string; notes?:string; expires?:number;
  admin_notes?:AdminNote[]; request?:string; helper?:Helper;
  /** self: nobody decides about updates, so this admin may take it (store/update.go). */
  claim?:'self';
  /** Wie beslist over updates: every admin sees it. */
  decider?:UpAdmin;
  /** Whom this admin may ask to decide: the decider hands it on, or anyone while nobody decides. */
  admins?:UpAdmin[];
  /** An open question to one admin; only they accept or decline, the asker may take it back. */
  proposal?:{to:UpAdmin;by:UpAdmin;mine:boolean;by_me:boolean};
  /** The server's backup state, read with every status. */
  backup?:'ok'|'stale'|'none';
  /** The newer release tag the version check found: the helper's field starts with it (S86). */
  found?:string;
  newer:boolean; approved:boolean; reason?:string;
  targets:{target:string;state:'pending'|'done'|'failed'|'offline'|'disabled'}[];
}
type Adm=<T>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
const path='/api/admin/update';
const reasons:Record<string,string>={
  ready:'update.reasonReady', hold:'update.reasonHold', expired:'update.reasonExpired', approval:'update.reasonApproval',
  window:'update.reasonWindow', gig:'update.reasonGig', session:'update.reasonSession', recording:'update.reasonRecording',
  upload:'update.reasonUpload', work:'update.reasonWork', busy:'update.reasonBusy', complete:'update.reasonComplete',
  partial:'update.reasonPartial', unknown:'update.reasonUnknown',
};
const states={pending:'update.statePending', done:'update.stateDone', failed:'update.stateFailed', offline:'update.stateOffline', disabled:'update.stateDisabled'};
const labels={approve:'update.approve', withdraw:'update.withdraw', retry:'update.retry', refresh:'update.refresh', policy:'update.policy', request:'update.request', cancel:'update.cancel', claim:'update.claim',
  propose:'update.propose', accept:'update.accept', decline:'update.decline'};
const prompts={approve:'update.askApprove', withdraw:'update.askWithdraw', retry:'update.askRetry'};
type Action=keyof typeof labels;
const steps:Record<string,string>={pulling:'update.stepPulling', backup:'update.stepBackup', switching:'update.stepSwitching', checking:'update.stepChecking', rollback:'update.stepRollback'};
const problems:Record<string,string>={pull:'update.problemPull', older:'update.problemOlder', version:'update.problemVersion', backup:'update.problemBackup',
  space:'update.problemSpace', health:'update.problemHealth', rollback:'update.problemRollback', docker:'update.problemDocker', running:'update.problemRunning', installation:'update.problemInstallation',
  unpublished:'update.problemUnpublished'};
const release=/^v\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;
/** While the helper has something to do (fetch, or an approved switch that
 * waits for its moment), the card follows it without a tap. */
const following=(u:Update)=>!!u.helper?.connected&&(!!u.request||u.helper.step!=='idle'||
  u.approved&&u.targets.some(x=>x.state==='pending'));
/** How long ago, in words, from seconds the server counted. */
const ago=(s:number)=>s<120?t('update.agoMinute'):s<7200?t('update.agoMinutes',{n:String(Math.round(s/60))}):t('update.agoHours',{n:String(Math.round(s/3600))});
const text=(key:string,args?:Record<string,string>)=>esc(t(key,args));

export const updateCSS=`
#admUpdates{flex:1 0 100%;min-width:0;overflow-wrap:anywhere}
#admUpdates details{border-top:1px solid var(--line);margin-top:8px}
#admUpdates summary{cursor:pointer;min-height:44px;padding:12px 0;font-weight:650}
#admUpdates summary span{font-weight:400;margin-inline-start:8px}
.upCols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:18px;align-items:start}
.upCols>div,.upCols form{display:grid;min-width:0;gap:10px}
.upCols .upNotes{white-space:pre-wrap;line-height:1.55}
.upCols .upActions,.upCols li{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#admUpdates .upCols button,#admUpdates .admswitch,#admUpdates input:not([type=checkbox]){min-height:44px}
.upCols button{height:auto;white-space:normal;max-width:100%}
.upCols ul{list-style:none;padding:0;margin:0}
.upCols li{border-bottom:1px solid var(--line);padding:8px 0}
.upCols li b{flex:1;min-width:84px}
.upCols .upTime{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.upCols label:not(.admswitch){display:grid;gap:4px;min-width:0}
.upCols .upAdmin{list-style:none;padding:0;margin:0;display:grid;gap:8px}
.upCols .upAdmin li{display:grid;gap:4px;border-bottom:1px solid var(--line);padding:0 0 8px}
#admUpdates .upDev summary{min-height:44px;padding:12px 0;font-weight:400}
.upCols .upHelper{display:grid;gap:8px;border-top:1px solid var(--line);padding-top:10px}
.upCols .upHelper p{margin:0}
.upCols .upAsk{display:flex;gap:8px;flex-wrap:wrap;align-items:end}
.upCols .upAsk label{flex:1 1 160px}
.upCols .upAsk input{font-size:16px;box-sizing:border-box;width:100%}
.upCols .upTime input,.upCols [name=timezone]{font-size:16px;box-sizing:border-box}
.upCols .upWho{display:grid;gap:8px;border-bottom:1px solid var(--line);padding-bottom:10px}
.upCols .upWho p{margin:0}
.upCols .upWho form{display:flex;gap:8px;flex-wrap:wrap;align-items:end}
.upCols .upWho label{display:grid;gap:4px;flex:1 1 160px;min-width:0}
.upCols .upWho select{min-height:44px;font-size:16px;max-width:100%}
.upCols .upWho details summary{min-height:44px;padding:10px 0;font-weight:400}
.upCols .upSetup ol{margin:0;padding-inline-start:22px;list-style:decimal}
.upCols .upSetup li{display:list-item;border:0;padding:0}
.upCols .upSetup li+li{margin-top:6px}
.upCols .upSetup code{overflow-wrap:anywhere}
`;

/** Draw the update card into box. refresh() reads the status again while
 * Beheer keeps the panel (an open offer), unless a version is being typed. */
export function drawUpdate(box:HTMLElement,adm:Adm,day:(at?:number)=>string):{refresh():void} {
  let pending=false, again=0, last:Update|undefined;
  async function load(open=false) {
    clearTimeout(again);
    if(pending)return;
    pending=true;
    const r=await adm<Update>('GET',path);
    pending=false;
    if(!box.isConnected)return;
    if(r.ok){
      last=r.j;
      render(r.j,open,open?'refresh':'');
      // While the helper fetches or switches, follow it without a tap.
      const h=r.j.helper;
      if(following(r.j))again=setTimeout(()=>{if(box.isConnected)void load(!!box.querySelector('details[open]'))},4000);
    }
    else if(last?.helper?.connected&&(last.approved||last.helper.step!=='idle')){
      // The helper restarts Akkoord: no answer for a moment is expected.
      box.dataset.state='restarting';
      box.hidden=false;
      box.innerHTML=`<p role="status">${text('update.restarting',{tag:last.tag??''})}</p>`;
      again=setTimeout(()=>{if(box.isConnected)void load(true)},3000);
    }
    else {
      box.dataset.state='error';
      box.hidden=false;
      box.innerHTML=`<span role="status">${text('update.load')}</span> <button type="button">${text('update.refresh')}</button>`;
      box.querySelector('button')!.onclick=()=>void load(open);
    }
  }
  function render(u:Update,open:boolean,focus='') {
    const h=u.helper;
    // Always shown (A2 OPR-12): who decides, and how to update from Beheer
    // when nothing is set up yet, so a one-admin box learns it can.
    box.hidden=false;
    box.dataset.state=u.plan||u.designated||h?.connected?'ready':'empty';
    const reason=u.reason || (u.plan?'ready':'');
    const expires=u.expires && u.expires*1000<=Date.now();
    const canAct=u.designated && u.plan && !expires && reason!=='expired' && reason!=='complete';
    // The server's backup state with this status, so the hint goes once a
    // backup is made (folder or machine) while the card is open.
    const checkBackup=canAct && !!u.backup && u.backup!=='ok';
    const action=(a:Exclude<Action,'policy'>,target?:string)=>`<button type="button" class="${a==='approve'?'pri':'sm'}" data-update="${a}"${target?` data-target="${esc(target)}" aria-label="${text(labels[a])} · ${esc(target)}"`:''}>${text(labels[a])}</button>`;
    const window=(w:Policy)=>esc(w.from+'–'+w.until+' · '+w.timezone);
    const time=(field:'from'|'until')=>`<label>${text(field==='from'?'update.from':'update.until')}<input type="time" required name="${field}" value="${esc(u[field])}"></label>`;
    const toggle=(field:'auto'|'hold')=>`<label class="admswitch"><input type="checkbox" name="${field}"${u[field]?' checked':''}>${text(field==='auto'?'update.auto':'update.hold')}</label>`;
    const notes=u.admin_notes||[];
    const adminNotes=`<b>${text('adminNote.title')}</b>${notes.length?`<ul class="upAdmin">${notes.map(noteItem).join('')}</ul>`
      :`<p class="small" data-admin-notes="none">${text('update.noAdminNote',{tag:u.tag??''})}</p>`}
      ${notes.length>1?`<p class="small">${text('update.notesBetween',{n:String(notes.length)})}</p>`:''}`;
    const dev=u.notes?`<details class="upDev"><summary>${text('update.devNotes')}</summary><p class="upNotes">${esc(u.notes)}</p></details>`
      :`<p class="upNotes small">${text('update.noNotes')}</p>`;
    const step=h?.connected&&h.step!=='idle'?h.step:'';
    // Wie beslist over updates: every admin sees who; while nobody does any
    // admin takes it or asks another, and the one asked confirms.
    const p=u.proposal, others=u.admins||[];
    const pick=(why:'ask'|'give')=>others.length?`<form data-propose><label>${text(why==='ask'?'update.askWho':'update.giveWho')}<select name="admin" required>${others.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></label>
      <button type="submit" class="sm" data-update="propose">${text('update.propose')}</button></form>`:'';
    const who=`<div class="upWho" data-who="${u.designated?'me':u.decider?'other':'none'}">
      <b>${text('update.who')}</b>
      ${u.designated?`<p>${text('update.whoMe')}</p>`:u.decider?`<p>${text('update.whoOther',{name:u.decider.name})}</p><p class="small">${text('update.whoOtherHelp',{name:u.decider.name})}</p>`
        :`<p>${text('update.whoNone')}</p><p class="small">${text(others.length?'update.claimHelpMany':'update.claimHelp')}</p>
          <div class="upActions"><button type="button" class="sm" data-update="claim">${text('update.claim')}</button></div>${pick('ask')}`}
      ${p?(p.mine?`<p role="status" data-proposal="mine">${text('update.askedMe',{name:p.by.name})}</p>
          <div class="upActions"><button type="button" class="sm pri" data-update="accept">${text('update.accept')}</button><button type="button" class="sm" data-update="decline">${text('update.decline')}</button></div>`
        :p.by_me?`<p role="status" data-proposal="byme">${text('update.askedByMe',{name:p.to.name})}</p><div class="upActions"><button type="button" class="sm" data-update="decline">${text('update.takeBack')}</button></div>`
        :`<p class="small" data-proposal="other">${text('update.askedOther',{by:p.by.name,name:p.to.name})}</p>`):''}
      ${u.designated&&others.length&&!p?`<details data-give><summary>${text('update.give')}</summary>${pick('give')}<p class="small">${text('update.giveHelp')}</p></details>`:''}
    </div>`;
    // Nothing set up yet: how this server can update from Beheer.
    const setup=!h&&!u.plan?`<details class="upSetup" data-update-setup><summary>${text('update.setupTitle')}</summary>
      <p class="small">${text('update.setupLead')}</p>
      <ol class="small"><li>${t('update.setupStep1',{file:'<code>compose.yaml</code>',service:'<code>updater</code>'})}</li><li>${t('update.setupStep2',{cmd:'<code>docker compose up -d</code>'})}</li><li>${text('update.setupStep3')}</li></ol>
      <p class="small">${t('update.setupOther',{doc:'<code>SELFHOST.md</code>'})}</p></details>`:'';
    const helper=h?`<div class="upHelper" data-helper="${h.connected?'on':'off'}"${step?` data-step="${esc(step)}"`:''}>
      <b>${text('update.helper')}</b>
      <p>${h.connected?text('update.helperOn',{version:h.running||''}):text('update.helperOff',{ago:ago(h.ago)})}</p>
      ${step?`<p role="status">${text(steps[step]??'update.stepPulling',{tag:u.request||u.tag||h.tag||''})}</p>`:''}
      ${h.problem?`<p role="alert" data-problem="${esc(h.problem)}">${text(problems[h.problem]??'update.problemDocker',{tag:h.tag||u.tag||'',running:h.running||''})}</p>`:''}
      ${h.compose?`<p class="small" data-compose>${text('update.compose',{image:h.compose})}</p>`:''}
      ${u.designated&&h.connected?(u.request?`<p role="status" data-request="${esc(u.request)}">${text('update.requested',{tag:u.request})}</p>
        <div class="upActions">${`<button type="button" class="sm" data-update="cancel">${text('update.cancel')}</button>`}</div>`
        :`<form class="upAsk" data-request><label>${text('update.askVersion')}<input name="version" required autocomplete="off" inputmode="text" spellcheck="false" placeholder="v2027.01.15"${u.found&&release.test(u.found)?` value="${esc(u.found)}"`:''} pattern="v\\d{4}\\.\\d{2}\\.\\d{2}(\\.\\d+)?"></label>
          <button type="submit" class="sm" data-update="request">${text('update.request')}</button></form>
          <p class="small">${text('update.requestHelp')}</p>`):''}
    </div>`:'';
    box.innerHTML=`<details${open?' open':''}>
      <summary>${u.tag?text('update.version',{tag:u.tag}):text('update.settings')}${reason?`<span class="small" role="status">${text(reasons[reason]??reasons.unknown)}</span>`:''}</summary>
      <div class="upCols">
        <div>${u.tag?`${adminNotes}
          ${dev}
          <p class="small">${text('update.expires',{date:day(u.expires)})}</p>
          ${u.approved&&reason!=='complete'&&reason!=='partial'?`<b>${text('update.approved',{tag:u.tag})}</b>`:''}`:`<p>${text('update.empty')}</p>`}
          ${checkBackup?`<button type="button" class="sm" data-backup-status>${text('update.checkBackup')}</button>`:''}
          <div class="upActions">${canAct?action(u.approved?'withdraw':'approve'):''}${action('refresh')}</div>
          ${who}
          ${helper}${setup}
        </div>
        ${u.plan?`<div><b>${text('update.targets')}</b><ul>${u.targets.map(row=>`<li><b>${esc(row.target)}</b><span>${text(states[row.state])}</span>
          ${canAct&&(row.state==='failed'||row.state==='offline')?action('retry',row.target):''}</li>`).join('')}</ul></div>`:''}
        ${u.designated?`<form data-policy><b>${text('update.settings')}</b>
          ${toggle('auto')}<p class="small">${text('update.autoHelp')}</p>
          ${toggle('hold')}<div class="upTime">${time('from')}${time('until')}</div>
          <label>${text('update.zone')}<input name="timezone" required maxlength="64" autocomplete="off" value="${esc(u.timezone)}"></label>
          <button type="submit" data-update="policy">${text('update.policy')}</button>
        </form>`:`<div><b>${text('update.settings')}</b><p>${window(u)}</p>${u.decider?`<p class="small">${text('update.observer')}</p>`:''}</div>`}
      </div></details>`;
    const summary=box.querySelector('summary')!;
    if(focus){
      const next=box.querySelector<HTMLElement>('[data-update="'+focus+'"]')??summary;
      next.focus({preventScroll:true});
      if(next.getBoundingClientRect().bottom<0||next.getBoundingClientRect().top>innerHeight)next.scrollIntoView({block:'nearest'});
    }
    let asked='', admin=0;
    const people=(a:string)=>a==='claim'||a==='propose'||a==='accept'||a==='decline';
    async function decide(a:Exclude<Action,'refresh'>,target?:string,policy?:Policy) {
      if(pending || !u.designated&&!people(a))return;
      const title=a==='policy'?t('update.policyTitle'):a==='request'||a==='cancel'||people(a)?'':t(prompts[a as keyof typeof prompts],{tag:u.tag??'',target:target??''});
      const note=policy?`${text(policy.auto?'update.automatic':'update.manual')} · ${text(policy.hold?'update.paused':'update.active')}<br>${window(policy)}<br>${text('update.policyHelp')}`:
        a==='withdraw'?text('update.withdrawHelp'):`${text(h?.connected?'update.switchHelper':'update.switch')}<br>${window(u)}`;
      if(a!=='request'&&a!=='cancel'&&!people(a)&&(!await modal({title,note,ok:t(labels[a])}) || !box.isConnected || !summary.isConnected))return;
      pending=true;
      box.setAttribute('aria-busy','true');
      box.querySelectorAll('button,input').forEach(e=>e.setAttribute('disabled',''));
      const body=a==='propose'?{action:'propose',rev:u.rev,admin}:people(a)?{action:a,rev:u.rev}:a==='request'||a==='cancel'?{action:'request',rev:u.rev,version:a==='cancel'?'':asked}:{action:a,rev:u.rev,...(policy??{plan:u.plan,target})};
      const r=await adm<Update>('POST',path,body);
      pending=false;
      box.removeAttribute('aria-busy');
      if(!box.isConnected)return;
      if(r.ok){
        render(r.j,true,a==='approve'?'withdraw':a==='withdraw'?'approve':a==='retry'?'refresh':a==='request'?'cancel':a==='cancel'?'request':people(a)?'refresh':a);
        toast(t(a==='request'?'update.requestSaved':a==='claim'||a==='accept'?'update.claimed':a==='propose'?'update.proposed':a==='decline'?'update.declined':'update.saved'));
        if(following(r.j))again=setTimeout(()=>{if(box.isConnected)void load(true)},4000);
      }else if((a==='claim'||a==='accept')&&r.status===403){
        // The admin did not confirm it was them: nothing changed.
        box.querySelectorAll('button,input').forEach(e=>e.removeAttribute('disabled'));
      }else if(r.status===409||r.status===404){
        await load(true);
        toast(t('update.stale'));
      }else {
        box.querySelectorAll('button,input').forEach(e=>e.removeAttribute('disabled'));
        toast(t(a==='policy'&&r.status===400?'update.invalid':a==='request'&&r.status===400?'update.requestInvalid':'update.failed'));
      }
    }
    for(const button of box.querySelectorAll<HTMLButtonElement>('button[type=button]')){
      const {update,target}=button.dataset;
      if(button.hasAttribute('data-backup-status'))button.onclick=()=>{
        const backup=document.getElementById('admBackup');
        backup?.focus({preventScroll:true});
        backup?.scrollIntoView({block:'center'});
      };
      else if(update==='refresh')button.onclick=()=>void load(true);
      else if(update==='approve'||update==='withdraw'||update==='retry'||update==='cancel'||update==='claim'||update==='accept'||update==='decline')button.onclick=()=>void decide(update,target);
    }
    for(const f of box.querySelectorAll<HTMLFormElement>('form[data-propose]'))f.onsubmit=e=>{
      e.preventDefault();
      admin=Number(new FormData(f).get('admin'))||0;
      if(admin)void decide('propose');
    };
    const ask=box.querySelector<HTMLFormElement>('form[data-request]');
    if(ask)ask.onsubmit=e=>{
      e.preventDefault();
      asked=String(new FormData(ask).get('version')||'').trim();
      if(!release.test(asked)){toast(t('update.requestInvalid'));return}
      void decide('request');
    };
    const form=box.querySelector<HTMLFormElement>('form[data-policy]');
    if(form)form.onsubmit=e=>{
      e.preventDefault();
      const f=new FormData(form);
      const policy={auto:f.has('auto'),hold:f.has('hold'),from:String(f.get('from')),until:String(f.get('until')),timezone:String(f.get('timezone')).trim()};
      if(policy.from===policy.until||!policy.timezone){toast(t('update.invalid'));return}
      void decide('policy',undefined,policy);
    };
  }
  void load();
  return {refresh(){
    if(!box.isConnected||pending||box.getAttribute('aria-busy')||[...box.querySelectorAll('input')].some(i=>i===document.activeElement||(i.type==='checkbox'?i.checked!==i.defaultChecked:i.value!==i.defaultValue)))return;
    void load(!!box.querySelector('details[open]'));
  }};
}
