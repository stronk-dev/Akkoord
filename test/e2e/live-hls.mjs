// The public player goes through a real grant, playlist, MediaSource and decoder.
// Only the edge is synthetic. Use a short fragmented MP4 from the local encoder.
import {execFileSync} from 'node:child_process';
import {check} from './cdp.mjs';

export async function hlsEdge(p){
  const film=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=12:duration=4',
    '-c:v','libx264','-profile:v','baseline','-level','3.0','-g','24','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','-']);
  const a=film.indexOf('moof')-4,b=film.indexOf('moof',a+8)-4;
  if(a<0||b<=a)throw Error('missing media fragments');
  const files={'index.m3u8':'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,CODECS="avc1.42C01E"\nlow/list.m3u8',
    'list.m3u8':'#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\na.m4s\n#EXTINF:2,\nb.m4s',
    'init.mp4':film.subarray(0,a).toString('base64'),'a.m4s':film.subarray(a,b).toString('base64'),'b.m4s':film.subarray(b).toString('base64')};
  await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.RTCPeerConnection=undefined;
    const supports=HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType=function(mime){return /mpegurl/i.test(mime)?'':supports.call(this,mime)};
    window.segments=[];
    const edgeFiles=${JSON.stringify(files)}, ownFetch=window.fetch.bind(window);
    window.fetch=async (input,init={})=>{
      const u=new URL(input.url||input,location.href);
      if(u.origin===location.origin)return ownFetch(input,init);
      const name=u.pathname.split('/').pop();
      if(u.origin!=='https://playback.test'||!u.searchParams.get('fwjwt')||init.credentials!=='omit'||init.referrerPolicy!=='no-referrer'||!edgeFiles[name])throw Error('unsafe media request');
      window.segments.push(name);
      const data=edgeFiles[name];
      return new Response(name.endsWith('.m3u8')?data+(name==='list.m3u8'&&document.querySelector('main').dataset.replay==='true'?'\\n#EXT-X-ENDLIST':''):Uint8Array.from(atob(data),x=>x.charCodeAt(0)));
    };
  `});
}

export async function watchHLS(p,label){
  const ready=await p.until(`return !!document.querySelector('#watch')?.offsetWidth&&!document.querySelector('#watch').disabled&&!document.body.innerText.includes('Safari')&&!window.segments.length`,2500);
  check(ready,label+' offers playback without native HLS or a premature grant');
  if(!ready)return;
  await p.click('#watch');
  check(await p.until(`const v=document.querySelector('video');return v?.videoWidth===320&&v.currentTime>0.25&&window.segments.includes('b.m4s')&&!document.body.innerText.includes('Safari')`,10000),
    label+' playback advances on the signed edge',await p.ev('return [window.segments,document.querySelector("[role=status]")?.textContent]'));
}
