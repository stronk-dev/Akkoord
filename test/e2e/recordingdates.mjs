// Date entry and concurrent autosaves on a private recording, in the
// editor's Gegevens panel; a field recorder's WAV brings its MARK presses
// and its BWF start time (U97a).
import { page, sleep, check, finish } from './cdp.mjs';
// K27: Toevoegen asks "Wat is het?" first; these recordings are an evening.
const pickOrigin = async p => { if (await p.until(`return !!document.querySelector('#rForm [data-origin=avond]')`, 4000)) await p.ev(`document.querySelector('#rForm [data-origin=avond]').click()`) };
const [base, invite] = process.argv.slice(2);
try {
  const A = await page(base);
  await A.join(invite, 'Daan'); // Anna and Bas are taken in this band (recordings.mjs)
  const id = await A.ev(`const headers={'Content-Type':'application/json','X-Akkoord':'1'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Test',day:'2024-01-12',size:128})})).json();
    const data=new Uint8Array(128);data.set([73,68,51,4]);
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:data});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}});
    return r.id`);
  // The editor, with Gegevens open (the panel remembers it).
  const edit = async () => {
    await A.go('/opnames/'+id+'/bewerken');
    if (!await A.until(`return !!document.querySelector('#reMeta')`, 20000)) throw new Error('the editor did not open: '+await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')+' '+document.body.innerText.slice(0,200)`));
    await A.ev(`document.querySelector('#reMeta').open=true`);
  };
  await edit();
  const day = `document.querySelector('#reDay')`;
  const rec = `(await (await fetch('/api/recordings/${id}')).json())`;
  await A.ev(`window.orig=${day};window.days=[];const real=window.fetch;window.fetch=(url,options)=>{if(options?.method==='PUT')days.push(JSON.parse(options.body).day);return real(url,options)};`);
  const key = async (key,code,vk,text) => {
    for(const type of [text?'keyDown':'rawKeyDown','keyUp']) await A.send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,...(type==='keyDown'&&text?{text}:{} )});
  };
  // Determine which segment is the year in the browser's locale without
  // changing the real date field.
  let moves = -1;
  for (let n=0; n<3; n++) {
    await A.ev(`window.probe=orig.cloneNode();probe.removeAttribute('id');document.body.append(probe);probe.focus()`);
    for (let j=0;j<n;j++) await key('ArrowRight','ArrowRight',39);
    await key('2','Digit2',50,'2');
    const v=await A.ev(`const v=probe.value;probe.remove();return v`);
    if (v.startsWith('0002-')) { moves=n;break }
  }
  if(moves<0) throw new Error('could not focus the year');
  await A.ev(`orig.focus()`);
  for(let i=0;i<moves;i++) await key('ArrowRight','ArrowRight',39);
  for (const digit of '2026') {
    await key(digit,'Digit'+digit,48+Number(digit),digit);
    await sleep(175);
  }

  check(await A.ev(`return document.activeElement===orig && orig.value==='2026-01-12'`),'typing the year keeps focus through all four digits');
  const saved = await A.until(`return ${rec}.day==='2026-01-12'`,3500);
  check(saved,'typed year reaches the server',await A.ev(`return ${rec}.day`));
  if (!saved) throw new Error('incomplete year was not saved');
  check(await A.ev(`return document.activeElement===orig && days.join(',')==='2026-01-12'`),'autosave keeps focus and skips partial years');
  await A.ev(`${day}.blur()`);

  await edit();
  await A.ev(`const real=window.fetch;window.blocked=false;window.fetch=async (url,options)=>{
    const res=await real(url,options);
    if(options?.method==='PUT'&&String(url)==='/api/recordings/${id}'&&!window.blocked) {
      window.blocked=true;await new Promise(resolve=>window.release=resolve);
    }
    return res;
  }`);
  await A.type('#reDay','2024-02-13');
  check(await A.until(`return window.blocked`),'older save is in flight');
  await A.type('#reDay','2026-02-13');
  await sleep(180);
  await A.ev(`window.release()`);
  check(await A.until(`return ${rec}.day==='2026-02-13'`,3600),'late save cannot roll the date back');
  await edit();
  check(await A.ev(`return ${day}.value==='2026-02-13'`),'corrected date survives reopening',await A.ev(`return ${day}.value`));
  await A.ev(`const real=window.fetch;window.blocked=false;window.fetch=async (url,options)=>{
    if (String(url).startsWith('/api/planner?from=2026-03-15')) {
      window.blocked=true;await new Promise(resolve=>window.release=resolve);
    }
    return real(url,options);
  }`);
  await A.type('#reDay','2026-03-15');
  await A.click('#recEd [data-e=done]');
  await A.click('#rNew'); await pickOrigin(A);
  check(await A.until(`return window.blocked && document.querySelector('#rForm') && ${rec}.day==='2026-03-15'`),'opening another form flushes the date without waiting for the planner');
  await A.ev(`window.release()`);
  await A.type('#rForm [name=day]','2026-03-14');
  await A.ev(`const dt=new DataTransfer();dt.items.add(new File(['test'],'test.mp3',{type:'audio/mpeg',lastModified:Date.parse('2014-01-12T12:00:00')}));
    const file=document.getElementById('rFile');file.files=dt.files;file.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('#rForm [name=day]').value==='2026-03-14'`),'manual date wins over a bad file timestamp');

  // A field recorder's WAV (U97a): the bass player pressed MARK twice; the
  // recorder labelled the second press and wrote its start in BWF bext. After
  // the upload the marks are markers on the chapters, as the browser
  // recorder's are, and the recording's clock is the recorder's start.
  await A.go('/opnames');
  await A.click('#rNew'); await pickOrigin(A);
  await A.until(`return !!document.querySelector('#rForm')`);
  const night = await A.ev(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  // The file-time clock goes out first and the recorder's own start after it; hold the first on a
  // slow network, so it arrives last: the recorder's start must still be the clock.
  await A.ev(`if(!window.__slowClock){window.__slowClock=1;const f=window.fetch;window.fetch=function(u,o){
    if(String(u.url||u).includes('/api/media/clock')&&String(o?.body||'').includes('file_end'))return new Promise(r=>setTimeout(r,1500)).then(()=>f.call(this,u,o)).finally(()=>{window.__slowClockDone=1});
    return f.call(this,u,o)}}`);
  await A.ev(`const rate=8000,sec=6,data=new Int16Array(rate*sec);let seed=3;
    for(let i=0;i<data.length;i++){seed=(seed*1664525+1013904223)>>>0;data[i]=((seed>>>16)&255)-128}
    const enc=new TextEncoder(),parts=[];
    const ck=(id,body)=>{const pad=body.length&1,b=new Uint8Array(8+body.length+pad),v=new DataView(b.buffer);b.set(enc.encode(id));v.setUint32(4,body.length,true);b.set(body,8);return b};
    const bext=new Uint8Array(602);bext.set(enc.encode('${night}'),320);bext.set(enc.encode('20:03:15'),330);
    const fmt=new Uint8Array(16),f=new DataView(fmt.buffer);f.setUint16(0,1,true);f.setUint16(2,1,true);f.setUint32(4,rate,true);f.setUint32(8,rate*2,true);f.setUint16(12,2,true);f.setUint16(14,16,true);
    const cue=new Uint8Array(4+48),c=new DataView(cue.buffer);c.setUint32(0,2,true);
    [[1,rate*2],[2,rate*4.5]].forEach(([id,s],i)=>{const o=4+24*i;c.setUint32(o,id,true);c.setUint32(o+4,s,true);cue.set(enc.encode('data'),o+8);c.setUint32(o+20,s,true)});
    const lb=new Uint8Array(4+9);new DataView(lb.buffer).setUint32(0,2,true);lb.set(enc.encode('Brug mis'),4);
    const adtl=ck('labl',lb),list=new Uint8Array(4+adtl.length);list.set(enc.encode('adtl'));list.set(adtl,4);
    for(const p of [ck('bext',bext),ck('fmt ',fmt),ck('data',new Uint8Array(data.buffer)),ck('cue ',cue),ck('LIST',list)])parts.push(p);
    const body=new Blob([enc.encode('WAVE'),...parts]),riff=new Uint8Array(8);riff.set(enc.encode('RIFF'));new DataView(riff.buffer).setUint32(4,body.size,true);
    const dt=new DataTransfer();dt.items.add(new File([riff,body],'zoom0001.wav',{type:'audio/wav',lastModified:Date.parse('${night}T23:00:00')}));
    const file=document.getElementById('rFile');file.files=dt.files;file.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.until(`return !!document.querySelector('#rForm [name=day]')`);
  if (await A.ev(`return document.querySelector('#rForm [name=day]').value`) !== night) await A.type('#rForm [name=day]', night);
  check(await A.until(`const f=document.getElementById('rForm');return f&&!f.querySelector('[type=submit]').disabled&&f.querySelector('[name=day]').value==='${night}'`), 'recorder WAV picked for tonight');
  await A.click('#rForm [type=submit]');
  const zid = await A.until(`const m=/^\\/opnames\\/(\\d+)(?:\\/bewerken)?$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]`, 10000);
  const marked = await A.until(`const r=await (await fetch('/api/recordings/${zid}')).json();const ms=r.chapters.flatMap(c=>c.marks||[]);return r.state==='draft'&&ms.length===2&&ms`, 30000);
  check(marked && Math.abs(marked[0].t-2)<0.01 && marked[0].label==='Markering 1' && Math.abs(marked[1].t-4.5)<0.01 && marked[1].label==='Brug mis',
    'the recorder\'s MARK presses are markers on the chapters (Markering 1, then its own label)', marked || await A.ev(`return (await (await fetch('/api/recordings/${zid}')).json()).chapters`));
  await A.until(`return !!window.__slowClockDone`, 10000); // the held file-time clock has landed
  const clock = await A.until(`const m=await (await fetch('/api/media/marks?recording=${zid}')).json();return m.clock?.src==='start'&&m.clock`, 8000);
  check(clock && clock.start === await A.ev(`return new Date('${night}T20:03:15').getTime()`), 'the recording starts at the recorder\'s BWF time, not the file time', clock);
  // The editor lists them under the song segment's Markeringen, as it does for a browser recording.
  await A.go('/opnames/'+zid+'/bewerken');
  await A.until(`const b=[...document.querySelectorAll('#reSide .re-segs [data-si]')].find(b=>!/Pauze/.test(b.textContent));if(b)b.click();return !!document.querySelector('.re-seg .re-marks')`, 15000);
  check(await A.until(`const ms=[...document.querySelectorAll('.re-seg .re-marks .rmk')].map(e=>e.textContent);return ms.some(t=>t.includes('Markering 1'))&&ms.some(t=>t.includes('Brug mis'))`, 8000), 'the editor lists both markers under the segment', await A.ev(`return [...document.querySelectorAll('.re-seg .re-marks .rmk')].map(e=>e.textContent)`));
  finish();
} catch (e) { finish(e) }
