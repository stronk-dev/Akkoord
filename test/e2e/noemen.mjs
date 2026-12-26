// Browser test of tagging someone while typing (F25): every band composer
// whose text the server reads for mentions has the same @ picker and shows the
// chosen name highlighted in the field before saving (S43: no extra line and
// no @ buttons; the highlight answers "pas zichtbaar na opslaan"). Anna and Bas, one band.
//   1. Overleg Algemeen: no @ button and no "Je noemt" line; typing @ opens the picker with
//      Bas and not Anna; letters filter; Enter picks without sending; the name
//      is highlighted in the field; sending tags Bas
//      (a mention notice). The edit box has the picker too and says an edit
//      tells nobody.
//   2. A recording comment: typing @ opens the picker, a tap picks, the
//      field shows the highlight, posting tags Bas and the posted comment shows
//      the mention; a reply composer has the picker too.
// E2E_SHOTS=<dir>: the picker and the highlight at 390 and 1440, light and dark.
// usage: node test/e2e/noemen.mjs <baseURL> <invite1> <invite2>   (see runner.mjs)
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const insert = (p, text) => p.send('Input.insertText', { text });
async function key(p, k, code = k, vk = 0) {
  await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
}
const enter = p => key(p, 'Enter', 'Enter', 13);
const options = (p, scope) => p.ev(`const b=document.querySelector(${JSON.stringify(scope + ' .mfpick')});return b&&!b.hidden?[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim()):null`);
const marks = (p, scope) => p.ev(`return [...document.querySelectorAll(${JSON.stringify(scope + ' .mfbd mark.mfat')})].map(m=>m.textContent)`);
const mentions = async p => (await call(p, 'GET', '/api/notices')).j.filter(n => n.kind === 'mention').length;
// prep: brings the state back after a resize (the recording page redraws its form at a new width).
async function shots(p, name, prep = async () => {}) {
  if (!SHOTS) return;
  for (const theme of ['light', 'dark']) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await p.size(w, h); await sleep(300);
      await prep();
      await p.ev(`(document.querySelector('.mfpick:not([hidden])')||document.activeElement)?.scrollIntoView({block:'center'})`); await sleep(200);
      await p.shot(`${SHOTS}/noemen-${name}-${w}-${theme}.png`);
    }
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(1280, 900); await sleep(200);
  await prep();
}
// The recording's comment field, focused at the end; with picker, its @ typed again when the redraw closed the list.
const recField = (p, picker) => async () => {
  await p.until(`return !!document.querySelector('#rCms .rcf textarea')`);
  await p.ev(`const t=document.querySelector('#rCms .rcf textarea');t.focus();t.setSelectionRange(t.value.length,t.value.length)`);
  if (picker && await p.ev(`return !document.querySelector('#rCms .rcf .mfpick:not([hidden])')`)) {
    await p.ev(`const t=document.querySelector('#rCms .rcf textarea');t.value=t.value.replace(/ ?@$/,'');t.dispatchEvent(new Event('input',{bubbles:true}));t.setSelectionRange(t.value.length,t.value.length)`);
    await p.ev(`document.querySelector('#rCms .rcf textarea').focus()`); await insert(p, ' @');
    await p.until(`return !!document.querySelector('#rCms .rcf .mfpick:not([hidden]) [role=option]')`);
  }
};
// 20 s of a tone at 8 kHz, uploaded and shared with the band.
const UPLOAD = `
  const rate=8000,n=rate*20,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(8000*Math.sin(2*Math.PI*220*i/rate)),true);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:'Proefopname',day:'2026-12-20',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:H});
  await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:H,body:JSON.stringify({band:true})});
  return r.id;`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1280, 900);
  const alg = (await call(A, 'GET', '/api/convs')).j.find(c => c.title === 'Algemeen')?.id;
  check(!!alg, 'setup: the band channel Algemeen', alg);

  // ---- 1. Overleg ----
  const m0 = await mentions(B);
  await A.go(`/overleg/${alg}`);
  check(await A.until(`return !!document.querySelector('.cvf textarea')`), 'overleg: the composer');
  check(await A.ev(`return !document.querySelector('.cvf [data-mfat],.cvf .mfbtn')`), 'overleg: no extra @ button in the toolbar (S43)');
  await A.ev(`document.querySelector('.cvf textarea').focus()`);
  await insert(A, 'Kan ');
  await insert(A, '@');
  let opts = await A.until(`const b=document.querySelector('.cvf .mfpick');return b&&!b.hidden&&b.querySelectorAll('[role=option]').length&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`);
  check(Array.isArray(opts) && opts.some(o => o.includes('Bas')) && !opts.some(o => o.includes('Anna')), 'overleg: typing @ opens the picker with Bas, not yourself', opts);
  check(await A.ev(`return /noem/i.test(document.querySelector('.cvf .mfpick .mfcap')?.textContent||'')`), 'overleg: the picker says what it is for');
  check(await A.ev(`const t=document.querySelector('.cvf textarea');return t.getAttribute('aria-expanded')==='true'&&!!t.getAttribute('aria-activedescendant')`), 'overleg: the field announces the open list');
  await insert(A, 'Ba');
  opts = await A.until(`const b=document.querySelector('.cvf .mfpick');return b&&!b.hidden&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`);
  check(opts?.length === 1 && opts[0].includes('Bas'), 'overleg: letters filter the list', opts);
  await enter(A);
  check(await A.until(`return document.querySelector('.cvf textarea').value==='Kan @Bas '`), 'overleg: Enter picks the name and does not send', await A.ev(`return document.querySelector('.cvf textarea').value`));
  check(await options(A, '.cvf') === null, 'overleg: the picker closes after picking');
  check(JSON.stringify(await marks(A, '.cvf')) === '["@Bas"]', 'overleg: the chosen name is highlighted in the field before sending', await marks(A, '.cvf'));
  check(await A.ev(`return !document.querySelector('.cvf .mfwho')&&!/Je noemt/.test(document.querySelector('.cvf').textContent)`), 'overleg: no "Je noemt" line under the field; the highlight says it (S43)');
  await shots(A, 'overleg-highlight');
  await A.ev(`document.querySelector('.cvf textarea').focus()`);
  await insert(A, '@');
  await A.until(`const b=document.querySelector('.cvf .mfpick');return b&&!b.hidden`);
  await shots(A, 'overleg-picker');
  await key(A, 'Escape', 'Escape', 27);
  check(await options(A, '.cvf') === null && await A.ev(`return document.querySelector('.cvf textarea').value==='Kan @Bas @'`), 'overleg: Escape closes the picker and keeps the text');
  await key(A, 'Backspace', 'Backspace', 8);
  await A.ev(`const t=document.querySelector('.cvf textarea');t.setSelectionRange(t.value.length,t.value.length)`);
  await insert(A, 'pak jij de PA?');
  check(JSON.stringify(await marks(A, '.cvf')) === '["@Bas"]', 'overleg: the highlight stays while typing on', await marks(A, '.cvf'));
  await enter(A);
  check(await A.until(`return [...document.querySelectorAll('.cvl .cvat')].some(e=>e.textContent==='@Bas')`), 'overleg: the sent message shows the mention');
  check(await B.until(`return (await (await fetch('/api/notices')).json()).filter(n=>n.kind==='mention').length===${m0 + 1}`), 'overleg: Bas gets a mention notice');
  check(await A.until(`return !document.querySelector('.cvf .mfbd mark')`), 'overleg: the field is clean after sending');

  // The edit box: the same picker, and it says an edit tells nobody.
  await A.ev(`document.querySelector('.cvf textarea').focus()`);
  await key(A, 'ArrowUp', 'ArrowUp', 38);
  check(await A.until(`return !!document.querySelector('.cvedit .mfw textarea')`), 'edit: the edit box has the shared field');
  await A.ev(`const t=document.querySelector('.cvedit textarea');t.focus();t.setSelectionRange(t.value.length,t.value.length)`);
  await insert(A, ' @');
  opts = await A.until(`const b=document.querySelector('.cvedit .mfpick');return b&&!b.hidden&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`);
  check(Array.isArray(opts) && opts.some(o => o.includes('Bas')), 'edit: typing @ opens the picker', opts);
  check(await A.ev(`return /geen melding/i.test(document.querySelector('.cvedit .mfpick .mfcap')?.textContent||'')`), 'edit: the picker says an edit tells nobody', await A.ev(`return document.querySelector('.cvedit .mfpick .mfcap')?.textContent`));
  await key(A, 'Escape', 'Escape', 27);
  check(await A.ev(`return !!document.querySelector('.cvedit textarea')`), 'edit: Escape closes only the picker, the edit stays open');
  await key(A, 'Escape', 'Escape', 27);
  check(await A.until(`return !document.querySelector('.cvedit')`), 'edit: a second Escape leaves the edit');

  // ---- 2. A recording comment ----
  const rec = await A.ev(UPLOAD);
  check(rec > 0, 'setup: a recording shared with the band', rec);
  await A.until(`return (await (await fetch('/api/recordings/${rec}')).json()).state!=='uploading'`, 20000);
  const m1 = await mentions(B);
  await A.go(`/opnames/${rec}`);
  check(await A.until(`return !!document.querySelector('#rCms [data-a=cmgeneral]')`, 15000), 'recording: the comment buttons');
  await A.click('#rCms [data-a=cmgeneral]');
  check(await A.until(`return !!document.querySelector('#rCms .rcf .mfw textarea')`), 'recording: the comment field is the shared field');
  check(await A.ev(`return !document.querySelector('#rCms .rcf [data-mfat],#rCms .rcf .mfbtn')`), 'recording: no extra @ button beside Plaatsen (S43)');
  await A.ev(`document.querySelector('#rCms .rcf textarea').focus()`);
  await insert(A, 'Luister even ');
  await insert(A, '@');
  opts = await A.until(`const b=document.querySelector('#rCms .rcf .mfpick');return b&&!b.hidden&&b.querySelectorAll('[role=option]').length&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`);
  check(Array.isArray(opts) && opts.some(o => o.includes('Bas')) && !opts.some(o => o.includes('Anna')), 'recording: typing @ opens the picker with Bas', opts);
  // A bandmate comments meanwhile: the list redraws live, the field drawn anew keeps the text and the picker stays open.
  await A.ev(`window.__ta=document.querySelector('#rCms .rcf textarea')`);
  const bconv = (await call(B, 'POST', `/api/recordings/${rec}/conv`)).j?.id;
  check(bconv && (await call(B, 'POST', `/api/convs/${bconv}/messages`, { text: 'Mooi stuk, die brug' })).status < 300, 'recording: a bandmate comments while the picker is open');
  const live = await A.until(`return [...document.querySelectorAll('#rCms .rcms')].some(e=>e.textContent.includes('die brug'))`, 15000);
  const redrawnField = await A.ev(`return !window.__ta.isConnected`);
  console.log('note: the comment arrived live ' + !!live + ', the field was drawn anew ' + redrawnField);
  opts = await A.until(`const b=document.querySelector('#rCms .rcf .mfpick');return b&&!b.hidden&&b.querySelectorAll('[role=option]').length&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`, 6000);
  check(Array.isArray(opts) && opts.some(o => o.includes('Bas')) && (await A.ev(`return document.querySelector('#rCms .rcf textarea').value`)) === 'Luister even @', 'recording: after the live redraw the text and the picker with Bas are still there',
    { opts, value: await A.ev(`return document.querySelector('#rCms .rcf textarea')?.value`), focus: await A.ev(`return document.activeElement?.tagName`) });
  // The whole recording page redraws (the server derived something, or the helpers changed) while the
  // picker is open: the field drawn anew keeps its text, focus and caret, and the picker opens again.
  await A.ev(`window.__ta=document.querySelector('#rCms .rcf textarea')`);
  const basId = (await call(B, 'GET', '/api/me')).j?.id;
  check((await call(A, 'PUT', `/api/recordings/${rec}/helpers`, { members: [basId] })).status < 300, 'recording: the helpers change while the picker is open (the page redraws)');
  const pageRedrawn = await A.until(`return !window.__ta.isConnected`, 15000);
  opts = await A.until(`const b=document.querySelector('#rCms .rcf .mfpick');return b&&!b.hidden&&b.querySelectorAll('[role=option]').length&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`, 6000);
  check(pageRedrawn && Array.isArray(opts) && opts.some(o => o.includes('Bas')) && await A.ev(`const t=document.querySelector('#rCms .rcf textarea');return document.activeElement===t&&t.value==='Luister even @'&&t.selectionStart===t.value.length`), 'recording: after a page redraw the field keeps text, focus and caret and the picker with Bas is back',
    { pageRedrawn, opts, value: await A.ev(`return document.querySelector('#rCms .rcf textarea')?.value`), focus: await A.ev(`return document.activeElement?.tagName`) });
  await call(A, 'PUT', `/api/recordings/${rec}/helpers`, { members: [] });
  await A.until(`return !!document.querySelector('#rCms .rcf .mfpick:not([hidden]) [role=option]')`, 6000);
  await shots(A, 'opname-picker', recField(A, true));
  await A.ev(`[...document.querySelectorAll('#rCms .rcf .mfpick [role=option]')].find(o=>o.textContent.includes('Bas')).click()`);
  check(await A.until(`return document.querySelector('#rCms .rcf textarea').value==='Luister even @Bas '`), 'recording: a tap picks the name', await A.ev(`return document.querySelector('#rCms .rcf textarea').value`));
  check(JSON.stringify(await marks(A, '#rCms .rcf')) === '["@Bas"]', 'recording: the chosen name is highlighted before posting', await marks(A, '#rCms .rcf'));
  check(await A.ev(`return !document.querySelector('#rCms .rcf .mfwho')`), 'recording: no "Je noemt" line (S43)');
  await A.ev(`const t=document.querySelector('#rCms .rcf textarea');t.focus();t.setSelectionRange(t.value.length,t.value.length)`);
  await insert(A, 'bij de brug');
  await shots(A, 'opname-highlight', recField(A, false));
  await A.click('#rCms .rcf [type=submit]');
  check(await A.until(`return [...document.querySelectorAll('#rCms .rcms .cvat')].some(e=>e.textContent==='@Bas')`), 'recording: the posted comment shows the mention', await A.ev(`return document.querySelector('#rCms .rcms')?.innerHTML.slice(0,600)`));
  check(await B.until(`return (await (await fetch('/api/notices')).json()).filter(n=>n.kind==='mention').length===${m1 + 1}`), 'recording: Bas gets a mention notice');
  await A.click('#rCms [data-a=cmreply]');
  check(await A.until(`return !!document.querySelector('#rCms .rcr .rcf .mfw textarea')`), 'recording: the reply field is the shared field');
  await A.ev(`document.querySelector('#rCms .rcr .rcf textarea').focus()`);
  await insert(A, '@b');
  opts = await A.until(`const b=document.querySelector('#rCms .rcr .rcf .mfpick');return b&&!b.hidden&&[...b.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`);
  check(opts?.length === 1 && opts[0].includes('Bas'), 'recording: the reply has the picker too', opts);

  // Bas sees the mention of himself tinted in the posted comment.
  await B.go(`/opnames/${rec}`);
  check(await B.until(`return !!document.querySelector('#rCms .rcms .cvat.me')`, 15000), 'recording: Bas sees his own mention tinted');
  finish();
} catch (e) { finish(e) }
