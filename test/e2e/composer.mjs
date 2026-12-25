// Browser test of one composer (W37, A1 4C): take comments and rehearsal notes
// write in the same field as the conversation (conv.ts): a draft kept on this
// device across a reload, @mentions of the people the server tells, the
// interface language, and a delete that can be undone for a moment before it
// is final. Anna and Bas, one band.
//   1. A take: a long remark typed under the lane survives a reload (R1); in
//      English the list's reply field and labels carry no Dutch (M1); deleting
//      a remark hides it at once with Ongedaan maken, which brings it back;
//      left alone the delete goes through.
//   2. A rehearsal note: the note field has the @ picker with Bas; a half note
//      survives a reload; a posted note with @Bas tells Bas; deleting a note
//      can be undone.
// E2E_SHOTS=<dir>: the take composer, the undo toast and the note field at 390
// and 1440, light and dark.
// usage: node test/e2e/composer.mjs <baseURL> <invite1> <invite2>   (see runner.mjs)
import { readFileSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const cat = lang => JSON.parse(readFileSync(new URL(`../../web/i18n/${lang}.json`, import.meta.url), 'utf8'));
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const insert = (p, text) => p.send('Input.insertText', { text });
const day = n => { const d = new Date(Date.now() + n * 86400000); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') };
const undoBtn = `document.querySelector('#toast:not([hidden]) button.undo')`;
async function shots(p, name, prep = async () => {}) {
  if (!SHOTS) return;
  for (const theme of ['light', 'dark']) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await p.size(w, h); await sleep(300);
      await prep();
      await sleep(200);
      await p.shot(`${SHOTS}/composer-${name}-${w}-${theme}.png`);
    }
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(1280, 900); await sleep(200);
}
// 20 s of a tone at 8 kHz, uploaded and shared with the band.
const UPLOAD = `
  const rate=8000,n=rate*20,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(8000*Math.sin(2*Math.PI*220*i/rate)),true);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:'Donderdag',day:'2026-12-17',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:H});
  await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:H,body:JSON.stringify({band:true})});
  return r.id;`;
const LONG = 'Bij de tweede stem in het refrein gaan we samen omhoog, maar de bas blijft daar op de grondtoon hangen; laten we donderdag eerst het stuk vanaf de brug een paar keer langzaam doen en dan pas op tempo.';
const en = cat('en');

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1280, 900);

  // ---- 1. A take ----
  const rec = await A.ev(UPLOAD);
  check(rec > 0, 'setup: a take shared with the band', rec);
  await A.until(`return (await (await fetch('/api/recordings/${rec}')).json()).state!=='uploading'`, 20000);
  await A.go(`/opnames/${rec}`);
  const bar = '#rCf > form.rcbar textarea';
  check(await A.until(`return !!document.querySelector(${JSON.stringify(bar)})`, 15000), 'take: the composer under the lane');
  check(await A.ev(`const ta=document.querySelector(${JSON.stringify(bar)}),p=document.getElementById(ta.getAttribute('aria-describedby')||'-');return !!p&&p.textContent.includes('Wie deze opname mag horen, leest dit.')`), 'M54: the take composer says who reads it, described by the field');
  await A.ev(`document.querySelector(${JSON.stringify(bar)}).focus()`);
  await insert(A, LONG);
  await sleep(300);
  await A.go(`/opnames/${rec}`);
  check(await A.until(`return document.querySelector(${JSON.stringify(bar)})?.value===${JSON.stringify(LONG)}`, 15000), 'take: a long remark under the lane is still there after a reload (R1)', await A.ev(`return document.querySelector(${JSON.stringify(bar)})?.value`));
  await shots(A, 'take-draft');
  await A.ev(`document.querySelector(${JSON.stringify(bar)}).closest('form').requestSubmit()`);
  check(await A.until(`return [...document.querySelectorAll('#rCms [data-cmi] .cvbody')].some(e=>e.textContent.includes('grondtoon'))`, 8000), 'take: the remark is posted');
  check(await A.until(`return !document.querySelector(${JSON.stringify(bar)}).value`), 'take: the field is empty after posting');
  await A.go(`/opnames/${rec}`);
  check(await A.until(`return document.querySelector(${JSON.stringify(bar)})?.value===''`, 15000), 'take: a posted remark leaves no draft behind');

  // English (M1): the reply field and the list's words.
  const conv = (await call(A, 'GET', `/api/convs?recording=${rec}`)).j?.[0]?.id;
  check(conv > 0, 'setup: the take has its conversation', conv);
  const bas = (await call(B, 'POST', `/api/convs/${conv}/messages`, { text: 'Ik hoor het ook', at: 4 })).j;
  await A.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.settings')||'{}'),lang:'en'}))`);
  await A.go(`/opnames/${rec}`);
  check(await A.until(`return document.documentElement.lang==='en'&&!!document.querySelector('#rCms [data-cmi="${bas.id}"] [data-a=cmreply]')`, 15000), 'take (English): Bas\'s remark with its reply link');
  await A.click(`#rCms [data-cmi="${bas.id}"] [data-a=cmreply]`);
  const ph = await A.until(`return document.querySelector('#rCms .rcf[data-cf=reply] textarea')?.placeholder`);
  check(ph && !/Reageer/.test(ph), 'take (English): the reply field speaks English, not "Reageer…" (M1)', ph);
  const words = await A.ev(`return document.querySelector('#rCms .rcmsec')?.innerText||''`);
  check(!/\bReageren\b|\bbewerkt\b|Oud lid/.test(words), 'take (English): no Dutch words in the remark list', words.slice(0, 300));
  await A.click('#rCms .rcf[data-cf=reply] [data-a=cmcancel]');
  await A.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.settings')||'{}'),lang:'nl'}))`);
  await A.go(`/opnames/${rec}`);
  await A.until(`return document.documentElement.lang==='nl'&&!!document.querySelector('#rCms [data-cmi] [data-a=cmdel]')`, 15000);

  // Delete with undo.
  const mine = await A.ev(`const li=[...document.querySelectorAll('#rCms [data-cmi]')].find(e=>e.querySelector('.cvbody')?.textContent.includes('grondtoon'));return li?+li.dataset.cmi:0`);
  check(mine > 0, 'take: Anna\'s own remark in the list', mine);
  const del = async () => {
    await A.click(`#rCms [data-cmi="${mine}"] [data-a=cmdel]`);
    if (await A.ev(`return document.querySelector('#rCms [data-cmi="${mine}"] [data-a=cmdel]')?.dataset.armed==='1'`)) await A.click(`#rCms [data-cmi="${mine}"] [data-a=cmdel]`);
  };
  await del();
  check(await A.until(`return !!${undoBtn}`, 4000), 'take: deleting a remark offers Ongedaan maken', await A.ev(`return document.getElementById('toast')?.textContent`));
  check(await A.until(`return ![...document.querySelectorAll('#rCms [data-cmi] .cvbody')].some(e=>e.textContent.includes('grondtoon'))`), 'take: the remark leaves the list at once');
  await shots(A, 'take-undo', async () => { if (!await A.ev(`return !!${undoBtn}`)) { /* the toast timed out during resizes */ } });
  if (await A.ev(`return !!${undoBtn}`)) await A.ev(`${undoBtn}.click()`);
  check(await A.until(`return [...document.querySelectorAll('#rCms [data-cmi] .cvbody')].some(e=>e.textContent.includes('grondtoon'))`), 'take: Ongedaan maken brings the remark back');
  await sleep(9000);
  check((await call(B, 'GET', `/api/convs/${conv}/messages?all=1`)).j.messages.some(m => m.id === mine && !m.deleted), 'take: after Ongedaan maken the remark was never deleted on the server');
  await del();
  await A.until(`return !!${undoBtn}`, 4000);
  check(await B.until(`return !(await (await fetch('/api/convs/${conv}/messages?all=1')).json()).messages.some(m=>m.id===${mine}&&!m.deleted)`, 15000), 'take: left alone, the delete goes through');

  // ---- 2. A rehearsal note ----
  const ev = (await call(A, 'POST', '/api/planner/events', { day: day(2), part: 'avond', kind: 'repetitie' })).j;
  check(ev?.id > 0, 'setup: a rehearsal', ev);
  const ag = (await call(A, 'GET', `/api/agenda/${ev.id}`)).j;
  check((await call(A, 'PUT', `/api/agenda/${ev.id}`, { rev: ag.rev, current: ag.current, started: ag.started, items: [{ id: 'inzing', topic: 'Inzingen' }] })).status === 200, 'setup: an agenda point');
  await A.go(`/repetitie/${ev.id}`);
  const note = '.rnote[data-id="inzing"]';
  const field = `${note} textarea, ${note} input[name=t]`;
  check(await A.until(`return !!document.querySelector(${JSON.stringify(field)})`, 15000), 'note: the note field on the agenda point');
  check(await A.ev(`return !!document.querySelector(${JSON.stringify(note + ' .mfw textarea')})`), 'note: the note field is the shared composer field');
  check(await A.ev(`const ta=document.querySelector(${JSON.stringify(note + ' textarea')}),p=document.getElementById(ta.getAttribute('aria-describedby')||'-');return !!p&&p.textContent.includes('De band leest dit')`), 'M54: the rehearsal note says the band reads it, described by the field');
  await A.ev(`document.querySelector(${JSON.stringify(field)}).focus()`);
  await insert(A, 'Neem de capo mee ');
  await insert(A, '@');
  const opts = await A.until(`const b=document.querySelector(${JSON.stringify(note + ' .mfpick')});return b&&!b.hidden&&b.querySelectorAll('[role=option]').length&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`, 4000);
  check(Array.isArray(opts) && opts.some(o => o.includes('Bas')) && !opts.some(o => o.includes('Anna')), 'note: typing @ opens the picker with Bas', opts);
  if (Array.isArray(opts)) await A.ev(`[...document.querySelectorAll(${JSON.stringify(note + ' .mfpick [role=option]')})].find(o=>o.textContent.includes('Bas'))?.click()`);
  await sleep(300);
  await shots(A, 'note-field', async () => { await A.ev(`document.querySelector(${JSON.stringify(note)})?.scrollIntoView({block:'center'})`) });
  const typed = await A.ev(`return document.querySelector(${JSON.stringify(field)})?.value`);
  await A.go(`/repetitie/${ev.id}`);
  check(await A.until(`return document.querySelector(${JSON.stringify(field)})?.value===${JSON.stringify(typed)}`, 15000), 'note: a half note is still there after a reload', await A.ev(`return document.querySelector(${JSON.stringify(field)})?.value`));
  const m0 = (await call(B, 'GET', '/api/notices')).j.filter(n => n.kind === 'mention').length;
  await A.ev(`document.querySelector(${JSON.stringify(note)}).requestSubmit()`);
  check(await A.until(`return [...document.querySelectorAll('.ritem[data-id="inzing"] .rnotes li[data-note]')].some(li=>li.textContent.includes('capo'))`, 8000), 'note: the note is posted');
  check(await A.until(`return [...document.querySelectorAll('.ritem[data-id="inzing"] .rnotes .cvat')].some(e=>e.textContent==='@Bas')`), 'note: the posted note shows the mention');
  check(await B.until(`return (await (await fetch('/api/notices')).json()).filter(n=>n.kind==='mention').length===${m0 + 1}`, 8000), 'note: Bas gets a mention notice');
  await A.go(`/repetitie/${ev.id}`);
  check(await A.until(`return document.querySelector(${JSON.stringify(field)})?.value===''`, 15000), 'note: a posted note leaves no draft behind');
  const nid = await A.ev(`const li=[...document.querySelectorAll('.ritem[data-id="inzing"] .rnotes li[data-note]')].find(li=>li.textContent.includes('capo'));return li?+li.dataset.note:0`);
  const ndel = async () => {
    await A.click(`.rnotes [data-a=ndel][data-note="${nid}"]`);
    if (await A.ev(`return !!document.querySelector('.rnotes [data-a=ndel][data-note="${nid}"].armed, .rnotes [data-a=ndel][data-note="${nid}"][data-armed]')`)) await A.click(`.rnotes [data-a=ndel][data-note="${nid}"]`);
  };
  await ndel();
  check(await A.until(`return !!${undoBtn}`, 4000), 'note: deleting a note offers Ongedaan maken', await A.ev(`return document.getElementById('toast')?.textContent`));
  check(await A.until(`return !document.querySelector('.rnotes li[data-note="${nid}"]')`), 'note: the note leaves the agenda at once');
  if (await A.ev(`return !!${undoBtn}`)) await A.ev(`${undoBtn}.click()`);
  check(await A.until(`return !!document.querySelector('.rnotes li[data-note="${nid}"]')`), 'note: Ongedaan maken brings the note back');
  await sleep(9000);
  check((await call(A, 'GET', `/api/agenda/${ev.id}`)).j.notes.some(n => n.id === nid), 'note: after Ongedaan maken the note is still on the server');
  await ndel();
  await A.until(`return !!${undoBtn}`, 4000);
  check(await A.until(`return !(await (await fetch('/api/agenda/${ev.id}')).json()).notes.some(n=>n.id===${nid})`, 15000), 'note: left alone, the delete goes through');
  check(en['undo.deleted'] && cat('de')['undo.deleted'] && cat('fr')['undo.deleted'], 'the undo toast has its line in en, de and fr');
  finish();
} catch (e) { finish(e) }
