// Frameworks CMAF playback for the isolated public viewer. Neither a master
// playlist nor a redirect can extend the authority of the signed edge URL.
export function mediaURL(entry:string, parent:string, path:string):string {
  const grant=new URL(entry), token=grant.searchParams.get('fwjwt');
  const next=new URL(path,parent);
  if(!token || next.protocol!=='https:' || next.origin!==grant.origin || next.username || next.password || next.hash)throw Error('edge');
  next.searchParams.set('fwjwt',token);
  return next.href;
}

export class UnsupportedMedia extends Error {}
type Track={path:string,mime:string};
type Fragment={path:string,map:string,sequence:number,start:number,duration:number};
function lines(text:string){
  const rows=text.trim().split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(rows.shift()!=='#EXTM3U')throw Error('playlist');
  return rows;
}
function attributes(tag:string){
  const fields:Record<string,string>={};
  for(const [,key,quoted,plain] of tag.slice(tag.indexOf(':')+1).matchAll(/(?:^|,)([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g))fields[key]=quoted??plain;
  return fields;
}
function mime(codecs:string[]){
  const video=codecs.some(c=>!isAudio(c));
  return (video?'video':'audio')+'/mp4; codecs="'+codecs.join(',')+'"';
}
const isAudio=(codec:string)=>/^(mp4a|opus|ac-3|ec-3|flac)/i.test(codec);
export function variants(text:string):Track[][] {
  const rows=lines(text), groups=rows.filter(x=>x.startsWith('#EXT-X-MEDIA:')).map(attributes);
  const variants:Track[][]=[];
  for(const [i,row] of rows.entries()){
    if(!row.startsWith('#EXT-X-STREAM-INF:'))continue;
    const desc=attributes(row), path=rows[i+1];
    if(!path||path.startsWith('#'))throw Error('variant');
    const choices=groups.filter(g=>g.TYPE==='AUDIO'&&g['GROUP-ID']===desc.AUDIO);
    const audio=(choices.find(g=>g.DEFAULT==='YES')??choices[0])?.URI;
    const codecs=(desc.CODECS||'avc1.42E01E,mp4a.40.2').split(',').map(c=>c.trim());
    if(!audio)variants.push([{path,mime:mime(codecs)}]);
    else {
      const sound=codecs.find(isAudio)??'mp4a.40.2';
      variants.push([{path,mime:mime(codecs.filter(c=>!isAudio(c)))},{path:audio,mime:mime([sound])}]);
    }
  }
  return variants;
}

export function playlist(text:string){
  const parts:Fragment[]=[];
  let map='',sequence=0,start=0,duration=0,target=2,end=false;
  for(const row of lines(text)){
    const value=row.slice(row.indexOf(':')+1);
    if(row.startsWith('#EXT-X-MEDIA-SEQUENCE:'))sequence=Number(value);
    else if(row.startsWith('#EXT-X-TARGETDURATION:'))target=Number(value);
    else if(row.startsWith('#EXT-X-MAP:'))map=attributes(row).URI;
    else if(row.startsWith('#EXTINF:'))duration=Number(value.split(',')[0]);
    else if(row==='#EXT-X-ENDLIST')end=true;
    else if(row.startsWith('#EXT-X-BYTERANGE:')||row.startsWith('#EXT-X-KEY:')&&attributes(row).METHOD!=='NONE')throw new UnsupportedMedia();
    else if(!row.startsWith('#')){
      if(!map)throw new UnsupportedMedia();
      if(!(duration>0)||!Number.isFinite(duration)||!Number.isSafeInteger(sequence))throw Error('fragment');
      parts.push({map,path:row,start,duration,sequence:sequence++});
      start+=duration;
      duration=0;
    }
  }
  return {parts,end,duration:start,delay:Math.max(500,Math.min(target*500||1000,4000))};
}

// Remove event listeners on both completion and withdrawal. A page may
// replace its source repeatedly while switching parts or renewing a grant.
function wait(signal:AbortSignal,target:EventTarget,event:string,timeout:number){
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted();
    const done=()=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',fail);
      target.removeEventListener(event,ok);
      target.removeEventListener('error',fail);
    };
    const ok=()=>{done();resolve()};
    const fail=()=>{done();reject(Error('media'))};
    const timer=setTimeout(event==='seeking'?ok:fail,timeout);
    signal.addEventListener('abort',fail);
    target.addEventListener(event,ok);
    target.addEventListener('error',fail);
  });
}

export async function playCMAF(video:HTMLVideoElement,url:string,signal:AbortSignal,position:number){
  async function get(parent:string,path:string){
    const res=await fetch(mediaURL(url,parent,path),{signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    if(!res.ok)throw Error('edge');
    return res;
  }
  const source=new MediaSource(),blob=URL.createObjectURL(source);
  signal.addEventListener('abort',()=>URL.revokeObjectURL(blob),{once:true});
  const ready=wait(signal,source,'sourceopen',12000);
  video.src=blob;
  await ready;
  URL.revokeObjectURL(blob);
  const master=await (await get(url,url)).text();
  const options=variants(master);
  if(!options.length)options.push([{path:url,mime:mime(['avc1.42E01E','mp4a.40.2'])}]);
  const tracks=options.find(group=>group.every(track=>MediaSource.isTypeSupported(track.mime)));
  if(!tracks)throw new UnsupportedMedia();
  const streams=await Promise.all(tracks.map(async track=>{
    const path=mediaURL(url,url,track.path);
    const list=playlist(path===url?master:await (await get(url,path)).text());
    return {path,list,buffer:source.addSourceBuffer(track.mime)};
  }));
  const vod=streams.every(x=>x.list.end);
  source.duration=vod?Math.max(...streams.map(x=>x.list.duration)):Infinity;
  if(position>0)video.currentTime=position;
  await Promise.all(streams.map(async ({path,list,buffer})=>{
    let init='',next=list.parts.at(-3)?.sequence??0;
    const append=async (name:string)=>{
      const data=await (await get(path,name)).arrayBuffer();
      signal.throwIfAborted();
      buffer.appendBuffer(data);
      await wait(signal,buffer,'updateend',15000);
    };
    let last=-1;
    while(!signal.aborted){
      // A seek or renewal can start anywhere in a long replay. Only fetch
      // the window ahead of the playhead, retaining a short rewind buffer.
      const at=video.currentTime;
      const ranges=buffer.buffered;
      let ahead=at;
      for(let i=0;i<ranges.length;i++){
        if(ranges.start(i)<=at+0.1&&ranges.end(i)>at)ahead=ranges.end(i);
      }
      if(ranges.length&&at-ranges.start(0)>60){
        buffer.remove(0,at-30);
        await wait(signal,buffer,'updateend',10000);
        continue;
      }
      if(ahead-at>25){await wait(signal,video,'seeking',1000);continue}
      const part=vod?list.parts.find(f=>f.start+f.duration>ahead+0.05):list.parts.find(f=>f.sequence>=next);
      if(!part){
        if(list.end)return;
        await wait(signal,video,'seeking',list.delay);
        list=playlist(await (await get(path,path)).text());
        continue;
      }
      // Rounding differences between EXTINF and the decoder clock must
      // never cause an unbounded loop fetching the same fragment.
      if(vod&&last===part.sequence)throw Error('fragment timing');
      last=part.sequence;
      if(init!==part.map){await append(part.map);init=part.map}
      await append(part.path);
      if(!vod&&buffer.buffered.length&&video.currentTime<buffer.buffered.start(0))video.currentTime=buffer.buffered.start(0);
      next=part.sequence+1;
    }
  }));
  if(!signal.aborted&&source.readyState==='open')source.endOfStream();
}
