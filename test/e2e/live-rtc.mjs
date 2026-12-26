// Synthetic camera and media edges for the live player journeys. Inject via CDP.
export const fake=()=>{
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
  canvas.width=320;canvas.height=180;
  setInterval(()=>{g.fillStyle='#19282b';g.fillRect(0,0,320,180);g.fillStyle='white';g.fillText('Studio '+Date.now(),25,55)},100);
  const local=({audio,video})=>{
    const stream=video?canvas.captureStream(10):new MediaStream();
    if(audio){
      const ctx=new AudioContext(),tone=ctx.createOscillator(),dest=ctx.createMediaStreamDestination();
      tone.connect(dest);tone.start();void ctx.resume();
      stream.addTrack(dest.stream.getAudioTracks()[0]);
    }
    return stream;
  };
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async opts=>{window.constraints=opts;return local(opts)},enumerateDevices:async()=>[]}});
  window.RTCPeerConnection=class{
    iceGatheringState='complete';connectionState='connected';senders=[];recv=[];
    addTransceiver(t,o){
      if(o.direction==='recvonly'){this.recv.push(t);return}
      this.senders.push({track:t,getParameters:()=>({encodings:[{}]}),setParameters:async()=>{},async replaceTrack(t){this.track=t}});
    }
    getSenders(){return this.senders}
    async getStats(){return new Map()}
    async createOffer(){return {type:'offer',sdp:'v=0'}}
    async setLocalDescription(o){this.localDescription=o}
    async setRemoteDescription(){
      if(this.recv.length)local({audio:true,video:this.recv.includes('video')}).getTracks().forEach(track=>this.ontrack({track}));
    }
    close(){this.connectionState='closed'}
  };
  const fetchSameOrigin=window.fetch.bind(window);
  window.edges=[];
  let requestedPart=null;
  window.fetch=(input,init)=>{
    const u=new URL(input.url||input,location.href);
    if(u.origin===location.origin){
      if(/\/live\/streams\/\d+\/play$/.test(u.pathname)){
        requestedPart=u.searchParams.get('part');
        // A slow grant (a busy network): the live edge moves on while it is under way.
        const slow=Number(sessionStorage.getItem('fixturePlayDelay')||0);
        if(slow)return new Promise(r=>setTimeout(r,slow)).then(()=>fetchSameOrigin(input,init));
      }
      // Simulate transient responses only on the viewer's status read.
      // Grants, mutations, event settings and permissions remain real.
      const state=sessionStorage.getItem('fixtureSignal');
      if(state&&/\/live\/streams\/\d+$/.test(u.pathname)){
        if(state==='down')return Promise.resolve(new Response('{}',{status:503}));
        return fetchSameOrigin(input,init).then(async r=>r.ok?Response.json({...await r.json(),state}):r);
      }
      return fetchSameOrigin(input,init);
    }
    if(!['ingest.test','playback.test'].includes(u.hostname))throw Error('unexpected external request');
    if(init.method==='POST')window.edges.push({host:u.hostname,token:u.searchParams.has('fwjwt'),part:requestedPart,start:u.searchParams.get('start'),offset:u.searchParams.get('startunix'),sound:u.searchParams.has('video'),safe:init.credentials==='omit'&&init.referrerPolicy==='no-referrer'&&init.headers['Content-Type']==='application/sdp'});
    return Promise.resolve(new Response('v=0',{status:201,headers:{Location:'/session'}}));
  };
  const native=HTMLMediaElement.prototype.canPlayType;
  HTMLMediaElement.prototype.canPlayType=function(mime){return /mpegurl/i.test(mime)?'':native.call(this,mime)};
};
