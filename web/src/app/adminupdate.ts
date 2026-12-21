// The management host supplies the exact offer and owns the installation.
// This screen can only request a decision about the revision it displayed.
import { esc, modal, toast, type ApiRes } from './core.ts';
import { t } from './i18n.ts';

interface Policy { auto:boolean; hold:boolean; from:string; until:string; timezone:string }
interface Update extends Policy {
  rev:number; designated:boolean; plan?:string; tag?:string; notes?:string; expires?:number;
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
const labels={approve:'update.approve', withdraw:'update.withdraw', retry:'update.retry', refresh:'update.refresh', policy:'update.policy'};
const prompts={approve:'update.askApprove', withdraw:'update.askWithdraw', retry:'update.askRetry'};
type Action=keyof typeof labels;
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
.upCols .upTime input,.upCols [name=timezone]{font-size:16px;box-sizing:border-box}
`;

export function drawUpdate(box:HTMLElement,adm:Adm,day:(at?:number)=>string) {
  let pending=false;
  async function load(open=false) {
    if(pending)return;
    pending=true;
    const r=await adm<Update>('GET',path);
    pending=false;
    if(!box.isConnected)return;
    if(r.ok)render(r.j,open,open?'refresh':'');
    else {
      box.dataset.state='error';
      box.hidden=false;
      box.innerHTML=`<span role="status">${text('update.load')}</span> <button type="button">${text('update.refresh')}</button>`;
      box.querySelector('button')!.onclick=()=>void load(open);
    }
  }
  function render(u:Update,open:boolean,focus='') {
    const visible=!!u.plan || u.designated;
    box.hidden=!visible;
    box.dataset.state=visible?'ready':'empty';
    if(!visible){box.replaceChildren();return}
    const reason=u.reason || (u.plan?'ready':'');
    const expires=u.expires && u.expires*1000<=Date.now();
    const canAct=u.designated && u.plan && !expires && reason!=='expired' && reason!=='complete';
    const backup=document.getElementById('admBackup');
    const checkBackup=canAct && backup && (backup.dataset.configured!=='true'||backup.dataset.stale==='true');
    const action=(a:Exclude<Action,'policy'>,target?:string)=>`<button type="button" class="${a==='approve'?'pri':'sm'}" data-update="${a}"${target?` data-target="${esc(target)}" aria-label="${text(labels[a])} · ${esc(target)}"`:''}>${text(labels[a])}</button>`;
    const window=(w:Policy)=>esc(w.from+'–'+w.until+' · '+w.timezone);
    const time=(field:'from'|'until')=>`<label>${text(field==='from'?'update.from':'update.until')}<input type="time" required name="${field}" value="${esc(u[field])}"></label>`;
    const toggle=(field:'auto'|'hold')=>`<label class="admswitch"><input type="checkbox" name="${field}"${u[field]?' checked':''}>${text(field==='auto'?'update.auto':'update.hold')}</label>`;
    box.innerHTML=`<details${open?' open':''}>
      <summary>${u.tag?text('update.version',{tag:u.tag}):text('update.settings')}${reason?`<span class="small" role="status">${text(reasons[reason]??reasons.unknown)}</span>`:''}</summary>
      <div class="upCols">
        <div>${u.tag?`<b>${text('update.changes')}</b>
          <p class="upNotes">${esc(u.notes||t('update.noNotes'))}</p>
          <p class="small">${text('update.expires',{date:day(u.expires)})}</p>
          ${u.approved&&reason!=='complete'?`<b>${text('update.approved',{tag:u.tag})}</b>`:''}`:`<p>${text('update.empty')}</p>`}
          ${checkBackup?`<button type="button" class="sm" data-backup-status>${text('update.checkBackup')}</button>`:''}
          <div class="upActions">${canAct?action(u.approved?'withdraw':'approve'):''}${action('refresh')}</div>
        </div>
        ${u.plan?`<div><b>${text('update.targets')}</b><ul>${u.targets.map(row=>`<li><b>${esc(row.target)}</b><span>${text(states[row.state])}</span>
          ${canAct&&(row.state==='failed'||row.state==='offline')?action('retry',row.target):''}</li>`).join('')}</ul></div>`:''}
        ${u.designated?`<form><b>${text('update.settings')}</b>
          ${toggle('auto')}<p class="small">${text('update.autoHelp')}</p>
          ${toggle('hold')}<div class="upTime">${time('from')}${time('until')}</div>
          <label>${text('update.zone')}<input name="timezone" required maxlength="64" autocomplete="off" value="${esc(u.timezone)}"></label>
          <button type="submit" data-update="policy">${text('update.policy')}</button>
        </form>`:`<div><b>${text('update.settings')}</b><p>${window(u)}</p><p class="small">${text('update.observer')}</p></div>`}
      </div></details>`;
    const summary=box.querySelector('summary')!;
    if(focus){
      const next=box.querySelector<HTMLElement>('[data-update="'+focus+'"]')??summary;
      next.focus({preventScroll:true});
      if(next.getBoundingClientRect().bottom<0||next.getBoundingClientRect().top>innerHeight)next.scrollIntoView({block:'nearest'});
    }
    async function decide(a:Exclude<Action,'refresh'>,target?:string,policy?:Policy) {
      if(pending || !u.designated)return;
      const title=a==='policy'?t('update.policyTitle'):t(prompts[a],{tag:u.tag??'',target:target??''});
      const note=policy?`${text(policy.auto?'update.automatic':'update.manual')} · ${text(policy.hold?'update.paused':'update.active')}<br>${window(policy)}<br>${text('update.policyHelp')}`:
        a==='withdraw'?text('update.withdrawHelp'):`${text('update.switch')}<br>${window(u)}`;
      if(!await modal({title,note,ok:t(labels[a])}) || !box.isConnected || !summary.isConnected)return;
      pending=true;
      box.setAttribute('aria-busy','true');
      box.querySelectorAll('button,input').forEach(e=>e.setAttribute('disabled',''));
      const r=await adm<Update>('POST',path,{action:a,rev:u.rev,...(policy??{plan:u.plan,target})});
      pending=false;
      box.removeAttribute('aria-busy');
      if(!box.isConnected)return;
      if(r.ok){
        render(r.j,true,a==='approve'?'withdraw':a==='withdraw'?'approve':a==='retry'?'refresh':a);
        toast(t('update.saved'));
      }else if(r.status===409||r.status===404){
        await load(true);
        toast(t('update.stale'));
      }else {
        box.querySelectorAll('button,input').forEach(e=>e.removeAttribute('disabled'));
        toast(t(a==='policy'&&r.status===400?'update.invalid':'update.failed'));
      }
    }
    for(const button of box.querySelectorAll<HTMLButtonElement>('button[type=button]')){
      const {update,target}=button.dataset;
      if(button.hasAttribute('data-backup-status')&&backup)button.onclick=()=>{
        backup.focus({preventScroll:true});
        backup.scrollIntoView({block:'center'});
      };
      else if(update==='refresh')button.onclick=()=>void load(true);
      else if(update==='approve'||update==='withdraw'||update==='retry')button.onclick=()=>void decide(update,target);
    }
    const form=box.querySelector('form');
    if(form)form.onsubmit=e=>{
      e.preventDefault();
      const f=new FormData(form);
      const policy={auto:f.has('auto'),hold:f.has('hold'),from:String(f.get('from')),until:String(f.get('until')),timezone:String(f.get('timezone')).trim()};
      if(policy.from===policy.until||!policy.timezone){toast(t('update.invalid'));return}
      void decide('policy',undefined,policy);
    };
  }
  void load();
}
