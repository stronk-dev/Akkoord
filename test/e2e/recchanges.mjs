// Two members. One edit changes three independent ranges of original audio.
import {page, check, finish, sleep} from './cdp.mjs';
const [base, invite, second] = process.argv.slice(2);
try {
  const A=await page(base), B=await page(base);
  await A.join(invite,'Anna');
  await B.join(second,'Bas');
  const id=await A.ev(`
    const rate=8000, duration=30, samples=rate*duration;
    const b=new Uint8Array(44+samples*2),v=new DataView(b.buffer);
    const tag=(i,s)=>[...s].forEach((ch,j)=>b[i+j]=ch.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,b.length-8,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);
    v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);
    v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,samples*2,true);
    const peaks=[];
    for(let i=0;i<samples;i++){
      const level=(.25+.18*Math.sin(i/1200)+.07*Math.cos(i/25));
      v.setInt16(44+2*i,32000*level*Math.sin(i/9),true);
      if(!(i%100))peaks.push(-Math.round(127*level),Math.round(127*level));
    }
    const call=async(method,url,body)=>{
      const r=await fetch(url,{method,headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
      if(!r.ok)throw Error(method+' '+url+' '+await r.text());
      return r.json();
    };
    const meta={name:'Zondag in de studio',day:'2026-12-13'};
    const rec=await call('POST','/api/recordings',{...meta,size:b.length,type:'audio/wav'});
    const path='/api/recordings/'+rec.id;
    const chunk=await fetch(path+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    if(!chunk.ok)throw Error('upload');
    const {rev}=await call('POST',path+'/complete',{});
    const body={...meta,rev,state:'published',duration,peaks,skips:[],chapters:[
      {id:'a',title:'Vroege vogels',start:0,end:10},
      {id:'b',title:'Het veer',start:10,end:20},
      {id:'c',title:'Laatste nummer',start:20,end:30}
    ]};
    await call('PUT',path,body);
    const shared=await call('POST',path+'/share',{band:true});
    body.rev=shared.rev;
    body.skips=[{start:4,end:5}];
    body.chapters[0].end=body.chapters[1].start=12.4;
    body.chapters[2].title='Zon in december';
    await call('PUT',path,body);
    return rec.id;
  `);
  const url='/opnames/'+id, action=k=>'#recReview [data-action="'+k+'"]';
  const badge=`return document.querySelector('#rnRec .rc-badge')?.textContent`;
  const title=`return document.querySelector('#recReview h2')?.textContent`;
  const shot=async n=>{if(process.env.SHOTS){await sleep(250);await B.shot(process.env.SHOTS+'/recchanges-'+n+'.png')}};
  const key=k=>B.ev(`document.getElementById('recReview').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true}))`);
  await B.size(1440,900);
  await B.go(url);
  const count=await B.until(badge);
  check(count?.includes('3 wijzigingen')&&count.includes('Anna'),'recording: one cut, one edge and one rename by Anna',count);
  await B.click('.rc-badge button');
  check((await B.until(title))==='Overslaan','first change is the cut');
  await B.click(action('before'));
  check(await B.until(`const a=document.getElementById('recAudio');return !a.paused&&a.currentTime>=1&&a.currentTime<4`),'Voor starts three seconds before the change');
  await key('n');
  check(await B.until(`const a=document.getElementById('recAudio');return !a.paused&&a.currentTime>=5&&a.currentTime<8`),'Na skips the cut in source time');
  await key(' ');
  check(await B.ev(`return document.getElementById('recAudio').paused`),'space pauses the preview');
  await key('ArrowRight');
  check((await B.ev(title))?.includes('+2,4 s'),'one shared edge shows its exact shift',await B.ev(title));
  await shot('1440');
  await B.click(action('close'));
  await B.size(390,844);
  await B.go(url+'/bewerken');
  check((await B.until(badge))?.includes('3 wijzigingen'),'opening the editor or dismissing the review never marks it seen');
  await B.click('#recEd .rc-badge button');
  await B.click(action('next'));
  await shot('390');
  check(await B.ev(`const d=document.querySelector('#recReview');return d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().top>=0&&d.getBoundingClientRect().bottom<=innerHeight+1`),'phone: controls fit');
  await B.click(action('next'));
  check((await B.ev(title))==='Naam gewijzigd','third change is the rename');
  await key('ArrowLeft');
  await B.click(action('restore'));
  check(await B.until(`return document.querySelector('#recEd .rc-badge')?.textContent.includes('2 wijzigingen')`),'only the selected change is restored');
  const r=await B.ev(`return (await fetch('/api/recordings/${id}')).json()`);
  check(r.chapters[0].end===10&&r.chapters[1].start===10&&r.chapters[2].title==='Zon in december'&&r.skips[0].start===4,'new save preserves other edits');
  await B.click('#recEd .rc-badge button');
  await B.click(action('seen'));
  check(await B.until(`return !document.querySelector('#recReview')&&!document.querySelector('.rc-badge button')`),'Alles gezien clears the badge');
  await B.go(url);
  check(!await B.ev(badge),'member review persists on reload');
  await A.go(url);
  check((await A.until(badge))?.includes('2 wijzigingen'),'member progress is private');
} catch(e){finish(e)}
finish();
