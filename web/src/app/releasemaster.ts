import { api, app, bp, clientId, owner } from './core.ts';
import { CHUNK, verifyPrefix } from './recupload.ts';

interface MasterUpload {
  id:number; uploader:number; rev:number; received:number; size:number; state:string; visibility:string;
  release_master?:boolean; song?:number;
}
interface UploadOptions {
  song?:number; name:string; day:string; resume?:number; signal?:AbortSignal; preview?:HTMLAudioElement;
  onProgress?:(id:number,received:number,total:number)=>void;
}

// Upload through the same resumable recording pipeline as Opnames. A
// released file has its own source restriction from the very first chunk.
// The caller keeps the id in its draft and reselects the file on resume.
export async function uploadMaster(file:File,o:UploadOptions):Promise<number> {
  const who=owner();
  const active=()=>{
    o.signal?.throwIfAborted();
    if(!who||owner()!==who)throw new Error('identity');
  };
  active();
  const root='/api/recordings';
  const start=o.resume?await api<MasterUpload>('GET',root+'/'+o.resume):
    await api<MasterUpload>('POST',root,{kind:'home',origin:'studio',release_master:true,
      name:o.name,day:o.day,song:o.song,size:file.size,type:file.type});
  active();
  if(!start.ok)throw Object.assign(new Error('upload '+start.status),{status:start.status,j:start.j});
  const rec=start.j, id=rec.id, url=root+'/'+id;
  if(!rec.release_master||rec.uploader!==app.me?.id||rec.size!==file.size||
      o.song&&rec.song!==o.song)throw new Error('source');
  const share=async(rev:number)=>{
    active();
    const r=await api<MasterUpload>('POST',url+'/share',{band:true,rev},true);
    active();
    if(!r.ok)throw Object.assign(new Error('share '+r.status),{status:r.status,j:r.j});
    return id;
  };
  if(rec.state!=='uploading'){
    // A lost completion or sharing response leaves a finished recording.
    // The upload verifier no longer owns those bytes. Compare the original
    // in bounded ranges, including when a draft reselects a same-size file.
    if(!o.resume||rec.received!==file.size)throw new Error('source');
    for(let i=0;i<file.size;i+=CHUNK){
      active();
      const end=Math.min(file.size,i+CHUNK);
      const r=await fetch(bp(url+'/audio'),{headers:{Range:'bytes='+i+'-'+(end-1)},signal:o.signal});
      if(r.status!==206)throw new Error('verify '+r.status);
      const [a,b]=await Promise.all([r.arrayBuffer(),file.slice(i,end).arrayBuffer()]);
      const bytes=new Uint8Array(b);
      if(a.byteLength!==b.byteLength||new Uint8Array(a).some((n,j)=>n!==bytes[j]))throw new Error('mismatch');
      active();
      o.onProgress?.(id,end,file.size);
    }
    return rec.visibility==='band'?id:share(rec.rev);
  }
  let received=rec.received;
  if(received){
    const same=await verifyPrefix(id,file,received);
    active();
    if(!same.ok)throw Object.assign(new Error('mismatch'),{status:same.status,j:same.j});
  }
  o.onProgress?.(id,received,file.size);
  while(received<file.size){
    active();
    const end=Math.min(file.size,received+CHUNK);
    const response=await fetch(bp(url+'/chunk?offset='+received),{
      method:'PUT',credentials:'same-origin',body:file.slice(received,end),signal:o.signal,
      headers:{'X-Akkoord':'1','X-Akkoord-Client':clientId,'X-Akkoord-Owner':who,'Content-Type':'application/octet-stream'}
    });
    if(!response.ok)throw Object.assign(new Error('chunk '+response.status),{status:response.status,j:await response.json().catch(()=>null)});
    const saved=await response.json();
    active();
    if(saved.received!==end)throw new Error('offset');
    received=end;
    o.onProgress?.(id,received,file.size);
  }
  active();
  // The listening sheet has already opened the local file. Its duration
  // lets a short upload get a playable chapter even without a media worker.
  const audio=o.preview;
  if(audio&&!audio.readyState&&!audio.error)await new Promise<void>(resolve=>{
    const finish=()=>{
      clearTimeout(timer);
      audio.removeEventListener('loadedmetadata',finish);
      audio.removeEventListener('error',finish);
      o.signal?.removeEventListener('abort',finish);
      resolve();
    };
    const timer=setTimeout(finish,2000);
    audio.addEventListener('loadedmetadata',finish);
    audio.addEventListener('error',finish);
    o.signal?.addEventListener('abort',finish);
  });
  active();
  const duration=audio&&Number.isFinite(audio.duration)?audio.duration:0;
  const done=await api<MasterUpload>('POST',url+'/complete',{duration},true);
  active();
  if(!done.ok)throw Object.assign(new Error('complete '+done.status),{status:done.status,j:done.j});
  return share(done.j.rev);
}
