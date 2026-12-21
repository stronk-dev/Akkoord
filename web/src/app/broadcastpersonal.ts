// A home broadcast must never use the recorder of the currently open band.
// Durable pieces are scoped to this account and only a sealed copy uploads.
import {app,modal,toast} from './core.ts';
import {prefix,type Draft} from './capture.ts';
import {append,createDraft,drafts,pieces,removeDraft} from './capturestore.ts';
import {locale} from './i18n.ts';
import {txt} from './broadcastcontrols.ts';
import {uploadOwn} from './ikopnames.ts';

const identity=()=>app.me?.account?'live.'+app.me.account:'';
const active=new Set<number>();
const rescue=()=>toast(txt('live.rescue'),8000);

async function audioFile(d:Draft){
  const audio=prefix(await pieces(d));
  if(!audio.size||audio.size!==d.saved||identity()!==d.who)return;
  const ext=d.mime.includes('mp4')?'m4a':d.mime.includes('ogg')?'ogg':'webm';
  return new File([audio],d.name+'.'+ext,{type:d.mime});
}

async function save(d:Draft){
  if(!d.sealed)return false;
  const file=await audioFile(d);
  if(!file||identity()!==d.who)return false;
  const id=await uploadOwn(file,()=>{},app.me!.account);
  if(!id)return false;
  await removeDraft(d);
  return id;
}

export async function personalAudio(source:MediaStream,title:string){
  const who=identity();
  if(!who||typeof MediaRecorder==='undefined')return;
  const copy=new MediaStream(source.getAudioTracks().map(t=>t.clone()));
  const release=()=>copy.getTracks().forEach(t=>t.stop());
  const id=-1-parseInt(crypto.randomUUID().replaceAll('-','').slice(0,13),16);
  try{
    const mimeType=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
    const mr=new MediaRecorder(copy,{mimeType,audioBitsPerSecond:128000});
    const d:Draft={who,id,name:title+' '+new Date().toLocaleString(locale()),mime:mr.mimeType,saved:0,sealed:false,created:Date.now()};
    await createDraft(d);
    let writes=Promise.resolve(),failed=false,upload=0,seconds=0;
    const receipt=()=>({id:upload,seconds,error:!upload&&!active.has(id)?txt('live.rescue'):''});
    const stop=()=>{if(mr.state!=='inactive')mr.stop();release()};
    const fail=()=>{failed=true;stop()};
    mr.ondataavailable=({data})=>{
      if(!data.size)return;
      writes=writes.then(async()=>{if(!failed)await append(d,{off:d.saved,blob:data})}).catch(fail);
    };
    mr.onerror=fail;
    mr.onstop=async()=>{
      seconds=(Date.now()-d.created)/1000;
      release();
      try{
        await writes;
        if(!d.saved){await removeDraft(d);rescue();return}
        if(failed){rescue();return}
        await append(d);
        upload=await save(d)||0;
        if(!upload)rescue();
      }catch{rescue()}finally{active.delete(id)}
    };
    if(who!==identity()){release();await removeDraft(d);return}
    mr.start(3000);active.add(id);
    return {stop,receipt,active:()=>mr.state==='recording'};
  }catch{release();return}
}

// A lost connection or a closed tab leaves an explicit recovery action in
// Mijn opnames. Offer a partial prefix for download only, never auto-promote it.
export async function recoverAudio(slot:HTMLElement,refresh:()=>void){
  const who=identity();
  if(!who||!globalThis.indexedDB)return;
  const list=await drafts(who).catch(()=>[]);
  if(!slot.isConnected||who!==identity())return;
  for(const d of list){
    if(active.has(d.id)||!d.saved)continue;
    const row=document.createElement('div'),name=document.createElement('span');
    row.className='row';name.textContent=d.name;row.append(name);
    const action=(label:string,run:()=>Promise<void>)=>{
      const button=document.createElement('button');
      button.textContent=txt(label);
      button.onclick=async()=>{
        if(identity()!==who||active.has(d.id))return;
        active.add(d.id);row.inert=true;
        try{await run()}catch{rescue()}finally{active.delete(d.id);row.inert=false}
      };
      row.append(button);
    };
    if(d.sealed)action('live.retryAudio',async()=>{if(await save(d))refresh();else rescue()});
    action('live.keepAudio',async()=>{
      const f=await audioFile(d);
      if(!f)return;
      const link=document.createElement('a');
      link.download=f.name;link.href=URL.createObjectURL(f);link.click();
      window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
    action('live.deleteAudio',async()=>{
      if(await modal({title:txt('live.deleteConfirm'),icon:'warn',note:txt('live.deleteLocal'),ok:txt('live.deleteAudio')})){
        if(identity()!==who)return;
        await removeDraft(d);row.remove();
      }else if(row.isConnected){row.inert=false;row.querySelector<HTMLButtonElement>('button:last-child')?.focus()}
    });
    slot.append(row);
  }
}
