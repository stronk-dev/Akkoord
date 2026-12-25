// Web MIDI on the Pedaal page (M61; UX §4b3 "Podium, the stage pack", Pedaal). Anna plays
// drums and leads Samen from Podium with a pad: one hit turns the page for
// everyone following. Noor plays keys and follows: her own sound per keys cue
// ("A3 Grand", "12 Hammond") goes to her keyboard as a program change when the
// song opens and at the section that holds the cue. MIDI is opt-in per device
// (the browser is asked only after the tap), stays on the device, and a browser
// without it (Safari) says so. The browser's MIDI is a stand-in injected into
// the page: a pad input and a keyboard output that records what it was sent.
// At 390 and 1440, light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const shotDir = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shots = async (p, name) => {
  if (!shotDir) return;
  await sleep(300); await p.shot(`${shotDir}/midi-${name}.png`);
  await dark(p, true); await sleep(400); await p.shot(`${shotDir}/midi-${name}-dark.png`); await dark(p, false); await sleep(200);
};
// A stand-in for the browser's Web MIDI: one pad in, one keyboard out.
const FAKE_MIDI = `(()=>{window.__midiAsked=0;window.__midiSent=[];
  const pad={id:'in1',name:'SPD Pad',state:'connected',onmidimessage:null};
  const keys={id:'out1',name:'Stage Keys',state:'connected',send:d=>window.__midiSent.push(Array.from(d))};
  let acc=null;
  Object.defineProperty(Navigator.prototype,'requestMIDIAccess',{configurable:true,value:async o=>{window.__midiAsked++;window.__midiOpts=JSON.stringify(o);return acc??={inputs:new Map([['in1',pad]]),outputs:new Map([['out1',keys]]),onstatechange:null}}});
  window.__midiIn=(...d)=>pad.onmidimessage?.({data:new Uint8Array(d)});})()`;
const NO_MIDI = `Object.defineProperty(Navigator.prototype,'requestMIDIAccess',{configurable:true,value:undefined})`;
const VISIBLE = `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});HTMLElement.prototype.requestFullscreen=async()=>{}`;
const status = (p, txt) => p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`);
async function action(p, name) {
  if (!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'")) throw Error('control unavailable ' + await p.text('#samen'));
  if (await p.ev("return !stage.hidden&&stageMore.offsetWidth&&!samen.offsetWidth&&stageTools.contains(samen)")) await p.click('#stageMore');
  if (name === 'Samen starten' && await p.ev("return samen.dataset.mode==='start'")) { await p.click('#samen'); return }
  await p.click('#samen');
  const ok = await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if (!ok) throw Error(name + ' unavailable: ' + await p.text('#samen'));
}
const openPedal = async p => {
  await p.go('/ik/instellingen');
  await p.until(`return !!document.querySelector('[data-ik=pedal]')`, 8000);
  await p.click('[data-ik=pedal]');
  return p.until(`return document.getElementById('pedalDlg')?.open && !!document.getElementById('pdMidi')`);
};
const toMidi = p => p.ev(`document.getElementById('pdMidi')?.scrollIntoView({block:'end'})`);
const midiState = p => p.ev(`return document.getElementById('pdMidi')?.dataset.midi`);
const localOnly = p => p.ev(`return performance.getEntriesByType('resource').map(e=>e.name).filter(u=>!u.startsWith(location.origin))`);

// An original song: the keys sound changes in the chorus and comes back in the second verse.
const body = (() => {
  const l = ['Title: Late tram', 'Key: G', 'Tempo: 100', '', '[Intro]', '> Toetsen: piano', '| G | D | Em | C |'];
  const verse = (n, sound) => { l.push(`[Couplet ${n}]`); if (sound) l.push(`> Toetsen: ${sound}`); for (let i = 0; i < 6; i++) l.push('G              D', `de tram rijdt door, couplet ${n} regel ${i}`) };
  const chorus = n => { l.push(`[Refrein ${n}]`, '> Toetsen: orgel'); for (let i = 0; i < 4; i++) l.push('C        G', `zing het refrein ${n}.${i}`) };
  verse(1); chorus(1); verse(2, 'piano'); chorus(2);
  l.push('[Slot]', 'C        G', 'en dan stapt iedereen uit');
  return l.join('\n') + '\n';
})();

try {
  const A = await page(base), N = await page(base);
  for (const p of [A, N]) { await p.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_MIDI }); await p.send('Page.addScriptToEvaluateOnNewDocument', { source: VISIBLE }) }
  await A.join(one, 'Anna'); await N.join(two, 'Noor');
  await call(A, 'PUT', '/api/planner/roles', { roles: ['drums'] });
  await call(N, 'PUT', '/api/planner/roles', { roles: ['toetsen'] });
  const song = (await call(A, 'POST', '/api/songs', { body })).j.id;
  // The Bezetting: Noor plays Toetsen.
  const noor = (await call(N, 'GET', '/api/me')).j.id;
  let r = (await call(A, 'GET', '/api/songroles/' + song)).j;
  const have = r.parts.find(p => p.label === 'Toetsen');
  r = (await call(A, 'PUT', '/api/songroles/' + song, { key: have?.key ?? '', base: r.base, part: { ...(have ?? { label: 'Toetsen', instrument: 'toetsen', cue: '' }), players: [{ id: noor }], state: 'assigned' } })).j;
  check(r.parts.some(p => p.label === 'Toetsen' && p.players.length === 1), 'the Bezetting: Noor Toetsen', r.parts);
  for (const [cue, patch] of [['piano', 'A3 Grand'], ['orgel', '12 Hammond']]) {
    const r = await call(N, 'PUT', `/api/songs/${song}/mysound`, { cue, patch });
    check(r.code === 200, `Noor keeps her own sound for ${cue}`, r);
  }

  // ---------- opt-in: nothing asked before the tap ----------
  for (const w of [390, 1440]) {
    await A.size(w, w < 700 ? 844 : 900);
    check(await openPedal(A), `${w}: the Pedaal page has a MIDI part`);
    check(await midiState(A) === 'off' && await A.ev('return window.__midiAsked') === 0, `${w}: MIDI is off and the browser was not asked`, [await midiState(A), await A.ev('return window.__midiAsked')]);
    check(await A.ev(`return document.querySelector('#pdMidi [data-p=midi]')?.textContent==='MIDI gebruiken'&&/De browser vraagt eerst toestemming/.test(pdMidi.textContent)`), `${w}: "MIDI gebruiken", and the line says the browser asks first`);
    check(await A.ev(`return [...document.querySelectorAll('#pedalDlg [data-p=set]')].every(b=>{const r=document.createRange();r.selectNodeContents(b);return r.getClientRects().length===1})`), `${w}: every Toewijzen stays on one line`);
    await toMidi(A); await shots(A, `uit-${w}`);
    await A.ev(`document.getElementById('pedalDlg').close()`);
  }
  await A.size(390, 844);
  await openPedal(A);
  await A.click('#pdMidi [data-p=midi]');
  check(await A.until(`return document.getElementById('pdMidi')?.dataset.midi==='on'`), 'after the tap MIDI is on', await midiState(A));
  check(await A.ev('return window.__midiAsked') === 1 && JSON.parse(await A.ev('return window.__midiOpts')).sysex === false, 'asked once, without sysex', await A.ev('return window.__midiOpts'));
  check(await A.ev(`return /SPD Pad/.test(document.getElementById('pdMidiIn').textContent)`), 'the pad is listed as connected', await A.text('#pdMidiIn'));
  check(await A.ev(`return JSON.parse(localStorage.getItem('akkoord.midi')).on===true`), 'on, for this device');

  // ---------- assign a pad hit to Volgende pagina ----------
  await A.ev(`__midiIn(0x99,36,100)`);
  check(await A.until(`return document.getElementById('pdLast')?.textContent==='C2 · kanaal 10'`), 'the test shows the pad hit in words', await A.ev(`return document.getElementById('pdTest').textContent`));
  await A.click('#pedalDlg [data-p=set][data-a="page+"]');
  await A.ev(`__midiIn(0x99,36,100)`);
  check(await A.until(`return JSON.parse(localStorage.getItem('akkoord.pedal')||'{}')['midi:10:n36']==='page+'`), 'the pad note is mapped to Volgende pagina (this device)');
  check(await A.ev(`return document.querySelector('#pedalDlg tr[data-act="page+"] .pd-key')?.textContent.includes('C2 · kanaal 10')`), 'the mapping table names the pad');
  await toMidi(A); await shots(A, 'aan-390');
  await A.size(1440, 900); await sleep(300);
  await toMidi(A); await shots(A, 'aan-1440');
  await A.ev(`document.getElementById('pedalDlg').close()`);

  // A reload: MIDI comes back on (the member left it on) and the pad works without the page.
  await A.go('/liedjes');
  check(await A.until('return window.__midiAsked===1'), 'after a reload MIDI is back on by itself');

  // ---------- Noor: her keyboard as the output, channel 2 ----------
  await N.size(390, 844);
  await openPedal(N);
  await N.click('#pdMidi [data-p=midi]');
  check(await N.until(`return !!document.getElementById('pdMidiOut')`), 'Noor turns MIDI on: Klank sturen naar');
  await N.ev(`const s=document.getElementById('pdMidiOut');s.value='out1';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await N.until(`return !!document.getElementById('pdMidiCh')`), 'an output shows channel and counting');
  await N.ev(`const s=document.getElementById('pdMidiCh');s.value='2';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const prefs = await N.ev(`return JSON.parse(localStorage.getItem('akkoord.midi'))`);
  check(prefs.out === 'out1' && prefs.ch === 2 && prefs.from1 === true, 'output, channel 2, counting from 1 (this device)', prefs);
  check(await N.until(`return document.getElementById('pdMidiCh')?.value==='2'`), 'the choice stays shown');
  await toMidi(N); await shots(N, 'uit-sturen-390');
  await N.ev(`document.getElementById('pedalDlg').close()`);

  // ---------- Samen: Anna's pad turns, Noor's keyboard follows the sound ----------
  await A.size(390, 844);
  await N.go('/liedjes');
  await A.go('/liedjes/' + song); await A.until("return src.value.includes('Late tram')");
  await A.ev('document.activeElement?.blur?.()');
  await A.click('#sStage'); await A.until('return !stage.hidden');
  await action(A, 'Samen starten');
  check(await status(A, 'Jij leidt'), 'Anna leads');
  check(await status(N, 'Anna leidt'), 'Noor is invited', await N.text('#samen'));
  await action(N, 'Stil volgen');
  check(await N.until("return !stage.hidden&&!!stage.dataset.chunks&&stage.dataset.cur==='0'", 10000), 'Noor follows on Podium');
  const sent = () => N.ev('return window.__midiSent');
  check(await N.until(`return window.__midiSent.some(m=>m[0]===0xC1&&m[1]===2)`, 6000), 'the song opens: A3 Grand goes out as program 3 (2 from 0) on channel 2', await sent());
  check(await A.ev('return window.__midiSent.length') === 0, 'Anna chose no output: nothing sent from her device');
  // Anna hits the pad until Noor reads the chorus.
  let hits = 0;
  for (; hits < 10; hits++) {
    const cur = await N.ev(`return document.getElementById('stage').dataset.cur`);
    await A.ev(`document.querySelector('dialog[open]')?.close();__midiIn(0x99,36,100)`);
    check(await N.until(`return document.getElementById('stage').dataset.cur!==${JSON.stringify(cur)}`, 8000), `pad hit ${hits + 1}: Noor's page turns with Anna's`);
    if (await N.until(`return window.__midiSent.some(m=>m[0]===0xC1&&m[1]===11)`, 1200)) break;
  }
  const s1 = await sent();
  check(s1.some(m => m[0] === 0xC1 && m[1] === 11), 'at the chorus: 12 Hammond goes out as program 12 (11 from 0)', { hits, s1 });
  check(s1.every((m, i) => i === 0 || m[1] !== s1[i - 1][1]), 'the same program is never sent twice in a row', s1);
  // On a phone one screen holds the chorus, the second verse (piano) and the next chorus: a tap on her own sound sends it now.
  const cur = await N.ev(`return document.getElementById('stage').dataset.cur`);
  const grand = `[...document.querySelectorAll('#stage .ak-page:not([hidden]) .ak-patch')].find(b=>b.textContent==='A3 Grand')`;
  check(await N.until(`return !!${grand}`), 'the second verse\'s A3 Grand is on Noor\'s screen', await N.ev(`return [...document.querySelectorAll('#stage .ak-page:not([hidden]) .ak-patch')].map(b=>b.textContent)`));
  // Its target reaches 44 px tall past the chip and past its row (a red debug fill showed it covers the chip's band of the page).
  check(await N.ev(`const b=${grand},a=getComputedStyle(b,'::after');return document.body.classList.contains('midi-out')&&b.getBoundingClientRect().height<44&&a.height==='44px'&&a.position==='absolute'&&getComputedStyle(b).zIndex==='3'&&getComputedStyle(b.parentElement).overflow==='visible'`), 'her sound is a key with a 44 px target', await N.ev(`const b=${grand},a=getComputedStyle(b,'::after');return [a.height,a.position,getComputedStyle(b).zIndex,getComputedStyle(b.parentElement).overflow]`));
  const n0 = (await sent()).length;
  await N.ev(`${grand}.click()`);
  check(await N.until(`return window.__midiSent.length===${n0 + 1}&&window.__midiSent.at(-1)[1]===2`), 'a tap on A3 Grand sends program 3 at once', await sent());
  check(await N.until(`return /A3 Grand naar je keyboard gestuurd/.test(document.getElementById('toast').textContent)`, 3000), 'and says so', await N.text('#toast'));
  check(await N.ev(`return document.getElementById('stage').dataset.cur`) === cur, 'the tap does not turn the page');
  if (shotDir) { await shots(A, 'podium-leider-390'); await shots(N, 'podium-volger-390') }
  for (const [n, p] of [['Anna', A], ['Noor', N]]) check((await localOnly(p)).length === 0, `${n}: no request left this server`, await localOnly(p));
  await action(A, 'Stoppen');
  await A.click('#stageX'); await A.until('return stage.hidden');

  // Turning MIDI off: the inputs stop and it stays off after a reload.
  await openPedal(A);
  await A.click('#pdMidi [data-p=midiOff]');
  check(await A.until(`return document.getElementById('pdMidi')?.dataset.midi==='off'`), 'MIDI uitzetten');
  await A.ev(`document.getElementById('pedalDlg').close()`);
  await A.go('/liedjes');
  await sleep(500);
  check(await A.ev('return window.__midiAsked') === 0, 'off: not asked again after a reload');

  // ---------- a browser without Web MIDI (Safari) ----------
  const S = await page(base, { with: A });
  await S.send('Page.addScriptToEvaluateOnNewDocument', { source: NO_MIDI });
  for (const w of [390, 1440]) {
    await S.size(w, w < 700 ? 844 : 900);
    check(await openPedal(S), `${w}: Safari: the Pedaal page opens`);
    check(await midiState(S) === 'none', `${w}: Safari: the MIDI part says the browser has none`, await midiState(S));
    check(await S.ev(`return /Deze browser kan geen MIDI/.test(pdMidi.textContent)&&/pedaal dat toetsen stuurt werkt hier wel/.test(pdMidi.textContent)&&!pdMidi.querySelector('button')`), `${w}: Safari: one line with what works, no dead button`, await S.text('#pdMidi'));
    await toMidi(S); await shots(S, `safari-${w}`);
    await S.ev(`document.getElementById('pedalDlg').close()`);
  }
} catch (e) { check(false, 'midi: ' + e.message) }
finish();
