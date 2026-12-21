import { networkHealth } from './broadcastpure.ts';

// WHIP and WHEP share the same SDP exchange. Use complete ICE offers so
// the edge needs no trickle support. Never give it credentials or referrers.
export async function connectPeer(url:string, signal:AbortSignal, stream?:MediaStream, audioOnly=false){
  if(!url.startsWith('https://'))throw Error();
  const pc=new RTCPeerConnection({bundlePolicy:'max-bundle'}), remote=new MediaStream();
  let resource='';
  const opts={credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'} as const;
  const close=()=>{
    pc.close(); remote.getTracks().forEach(t=>t.stop());
    if(resource)void fetch(resource,{...opts,method:'DELETE',keepalive:true}).catch(()=>{});
    resource='';
  };
  signal.throwIfAborted();
  signal.addEventListener('abort',close,{once:true});
  try {
    if(stream){
      for(const track of stream.getTracks())pc.addTransceiver(track,{direction:'sendonly',streams:[stream],
        ...(track.kind==='video'?{sendEncodings:[{maxBitrate:2500000}]}:{})});
    }else{
      pc.ontrack=e=>remote.addTrack(e.track);
      pc.addTransceiver('audio',{direction:'recvonly'});
      if(!audioOnly)pc.addTransceiver('video',{direction:'recvonly'});
    }
    await pc.setLocalDescription(await pc.createOffer());
    if(pc.iceGatheringState!=='complete')await new Promise<void>(resolve=>{
      const done=()=>{clearTimeout(timer);pc.onicegatheringstatechange=null;resolve()};
      const timer=setTimeout(done,3500);
      pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete')done()};
      signal.addEventListener('abort',done,{once:true});
    });
    const res=await fetch(url,{...opts,signal:AbortSignal.any([signal,AbortSignal.timeout(14000)]),method:'POST',
      headers:{'Content-Type':'application/sdp','Accept':'application/sdp'},body:pc.localDescription?.sdp});
    if(!res.ok)throw Error();
    const loc=res.headers.get('Location');
    if(loc&&new URL(loc,url).origin===new URL(url).origin)resource=new URL(loc,url).href;
    signal.throwIfAborted();
    await pc.setRemoteDescription({type:'answer',sdp:await res.text()});
    return {pc,remote};
  }catch(e){close();throw e}
}

// Sample five seconds at a time, so one late frame cannot lower the cap.
export function health(pc:RTCPeerConnection){
  let bytes=0,lost=0,sent=0,at=0;
  return async(audio:boolean)=>{
    let b=0,l=0,n=0;
    const reports=await pc.getStats();
    reports.forEach(r=>{
      if(r.type==='outbound-rtp'){b+=r.bytesSent||0;n+=r.packetsSent||0}
      if(r.type==='remote-inbound-rtp')l+=r.packetsLost||0;
    });
    const now=performance.now(),weak=!!at&&networkHealth(n-sent,Math.max(0,l-lost),(b-bytes)*8/(now-at),audio);
    bytes=b;sent=n;lost=l;at=now;
    const video=pc.getSenders().find(s=>s.track?.kind==='video');
    if(video){
      const params=video.getParameters(),lane=params.encodings[0],cap=weak?1200000:2500000;
      if(lane&&lane.maxBitrate!==cap){lane.maxBitrate=cap;await video.setParameters(params).catch(()=>{})}
    }
    return weak;
  };
}
