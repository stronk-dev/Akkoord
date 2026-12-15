// Date entry and concurrent autosaves on a private recording, in the
// editor's Gegevens panel.
import { page, sleep, check, finish } from './cdp.mjs';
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
  await A.click('#rNew');
  check(await A.until(`return window.blocked && document.querySelector('#rForm') && ${rec}.day==='2026-03-15'`),'opening another form flushes the date without waiting for the planner');
  await A.ev(`window.release()`);
  await A.type('#rForm [name=day]','2026-03-14');
  await A.ev(`const dt=new DataTransfer();dt.items.add(new File(['test'],'test.mp3',{type:'audio/mpeg',lastModified:Date.parse('2014-01-12T12:00:00')}));
    const file=document.getElementById('rFile');file.files=dt.files;file.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('#rForm [name=day]').value==='2026-03-14'`),'manual date wins over a bad file timestamp');
  finish();
} catch (e) { finish(e) }
