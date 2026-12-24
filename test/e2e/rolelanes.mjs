// G25 B8 (W35), role lanes, mapping through alignment, Podium for my part.
// Leader, 23 Dec (Q3): "Blad + Podium, eigen rol, tot klaar".
// Noor (leader) and Lies (Zang 2 in Havenlicht's Bezetting; Drums and Sax are
// open parts). On Thursday's take Noor's remarks sit in lanes: Hele band on
// top, then Zang 2 (Lies's own, first) and Drums, labelled at a desk. Lies
// writes one for the Sax with the composer's part chip (the Sax lane appears
// and holds the draft) and starts one by dragging in the Drums lane. On a phone
// only her own part's lane is open; Drums and Sax fold to thin strips and
// "+ 2 rollen" opens them, "Alleen mijn partij" folds them again. Once the band
// aligned the take with the sheet, "deze 2e stem hier" (0:03–0:06) is drawn on
// the two lines sung then, dotted, written "▸ 0:03 · …", on her sheet and on
// Podium; the drums remark is not hers and is drawn on neither; after Klaar it
// leaves Podium. On the sheet the remark's part chip starts on Hele band and
// sends the part picked. 390 and 1440, light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [base, invite, second] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
const shot = async (p, name) => { if (shots) await p.shot(shots + '/rolelanes-' + name + '.png') };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const theme = async (p, dark) => { await p.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`); await sleep(200) };
const song = `Title: Havenlicht
Key: G

[Couplet]
G         C
De haven slaapt
D         G
het licht gaat aan

[Refrein]
C         G
Wij varen uit
D         G
tot morgenvroeg
`;
// The lanes under the take: Hele band's pins, then each part's row (its name, whether folded, its pins).
const lanes = `(()=>{const main=document.getElementById('rCl');if(!main)return null;
  const pins=l=>[...l.querySelectorAll('[data-cm]')].map(b=>+b.dataset.cm);
  const rows=[...document.querySelectorAll('#vRec .rcroles > .rcrw')].map(r=>{const l=r.querySelector('.rcl'),b=l.getBoundingClientRect(),n=l.querySelector('.rcrn');
    return {role:r.dataset.role,fold:r.classList.contains('fold'),h:Math.round(b.height),name:n?.textContent??'',pins:pins(l),label:l.getAttribute('aria-label'),over:!!r.querySelector('.rcd')}});
  const more=document.querySelector('#vRec .rcroles > .rcrmore');
  const clash=[main,...document.querySelectorAll('#vRec .rcroles > .rcrw:not(.fold) > .rcl')].some(l=>{const n=l.querySelector(':scope > .rcrn');if(!n||!n.offsetWidth)return false;const r=n.getBoundingClientRect();
    return [...l.querySelectorAll(':scope > [data-cm]')].some(p=>{const b=p.getBoundingClientRect();return b.left<r.right&&b.right>r.left})});
  const tall=[main,...document.querySelectorAll('#vRec .rcroles > .rcrw:not(.fold) > .rcl')].every(l=>[...l.querySelectorAll(':scope > [data-cm]')].every(p=>{const a=p.getBoundingClientRect(),b=l.getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1}));
  return {whole:pins(main),head:main.querySelector('.rcrn')?.textContent??'',rows,more:more?more.textContent:null,clash,tall}})()`;

const selectWord = async (p, word) => {
  const r = await p.until(`const w=document.createTreeWalker(document.querySelector('#pages'),NodeFilter.SHOW_TEXT);
    for(let n=w.nextNode();n;n=w.nextNode()){if(!n.parentElement.closest('.ak-ly'))continue;const i=n.data.indexOf(${JSON.stringify(word)});if(i<0)continue;
      const rg=document.createRange();rg.setStart(n,i);rg.setEnd(n,i+${word.length});rg.startContainer.parentElement.scrollIntoView({block:'center'});const b=rg.getBoundingClientRect();if(b.width)return {x:(b.left+b.right)/2,y:(b.top+b.bottom)/2}}`, 6000);
  for (const [type, clickCount] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 1], ['mousePressed', 2], ['mouseReleased', 2]])
    await p.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount });
  return p.until(`const b=document.getElementById('rmSel');return !b.hidden&&b.textContent`, 4000);
};

try {
  const noor = await page(base);
  await noor.join(invite, 'Noor');
  const lies = await page(base);
  await lies.join(second, 'Lies');
  const created = (await call(noor, 'POST', '/api/songs', { body: song })).j;
  const id = created.id;
  const lid = (await call(lies, 'GET', '/api/me')).j.id;
  // The Bezetting: Zang 2 is Lies's; Drums and Sax are open.
  const path = '/api/songroles/' + id;
  for (const part of [{ label: 'Zang 2', instrument: 'zang', cue: '', players: [{ id: lid }], state: 'assigned' }, { label: 'Drums', instrument: 'drums', cue: '', players: [], state: 'open' }, { label: 'Sax', instrument: 'altsaxofoon', cue: '', players: [], state: 'open' }]) {
    const cur = (await call(noor, 'GET', path)).j;
    await call(noor, 'PUT', path, { key: '', base: cur.base, part });
  }
  const parts = (await call(lies, 'GET', path)).j.parts.map(p => p.label);
  check(['Zang 2', 'Drums', 'Sax'].every(l => parts.includes(l)), 'Havenlicht\'s Bezetting has Zang 2 (Lies), Drums and Sax', parts);

  // Thursday's take, shared with the band.
  const rec = await noor.ev(`${MAKE_WAV}
    const H={'X-Akkoord':'1','Content-Type':'application/json'};
    let r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:'Donderdag',day:'2026-12-17',part:'avond',kind:'home',song:${id},size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:H,body:JSON.stringify({band:true})});return r.id`);
  await noor.until(`const r=await (await fetch('/api/recordings/${rec}')).json();return r.duration>11`, 30000);
  const say = async (text, at, end, role) => (await call(noor, 'POST', `/api/songs/${id}/comments`, { text, anchor: { kind: 'take', rec, at, ...(end ? { end } : {}) }, ...(role ? { role } : {}) })).j;
  const whole = await say('mooi begin', 1);
  const zang2 = await say('deze 2e stem hier', 3, 6, 'Zang 2');
  const drums = await say('stop op de 1', 8, 0, 'Drums');
  check(!!(whole?.id && zang2?.id && drums?.id) && zang2.role === 'Zang 2', 'Noor says three things on the take: for the whole band, for Zang 2 and for the drums', { whole, zang2, drums });

  // 1440: Hele band on top, then Zang 2 (hers, first) and Drums, each labelled and open.
  await lies.size(1440, 900);
  await lies.go('/opnames/' + rec);
  const l1 = await lies.until(`const s=${lanes};return s&&s.rows.length>=2&&s`, 12000);
  check(!!l1 && l1.whole.length === 1 && l1.whole[0] === whole.id && l1.head === 'Hele band', '1440: the top lane is Hele band and holds only the remark for the whole band', l1);
  check(!!l1 && l1.rows.map(r => r.role).join('|') === 'Zang 2|Drums' && l1.rows.every(r => !r.fold && r.h >= 26 && r.name === r.role), '1440: a lane per part with remarks, her own part first, open and named at the left', l1?.rows);
  check(!!l1 && l1.rows[0].pins[0] === zang2.id && l1.rows[1].pins[0] === drums.id && l1.rows[0].label === 'Opmerkingen voor Zang 2', '1440: each part\'s remark is a pin in its own lane, the lane named for screen readers', l1?.rows);
  check(l1?.more === null, '1440: nothing is folded at a desk');
  check(await lies.until(`const s=${lanes};return s&&!s.clash&&s.tall`, 2000), '1440: no lane\'s name sits under a pin, and every pin stays inside its lane', await lies.ev(`return ${lanes}`));
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `take-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);

  // The part chip: a moment in Hele band's lane, then Sax; the Sax lane appears and holds the draft.
  await lies.ev(`const l=document.getElementById('rCl'),b=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:b.left+b.width*0.85,clientY:b.top+b.height/2}))`);
  const chip = await lies.until(`const s=document.querySelector('#vRec form.rcbar select[data-a=cmrole]');return s&&[...s.options].map(o=>o.textContent)`, 5000);
  check(!!chip && chip.join('|') === 'Hele band|Zang 2|Drums|Sax', 'the composer\'s part chip offers Hele band and the song\'s parts, starting on Hele band', chip);
  await lies.ev(`const s=document.querySelector('#vRec form.rcbar select[data-a=cmrole]');s.value='Sax';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const sax = await lies.until(`const s=${lanes};const r=s.rows.find(x=>x.role==='Sax');return r&&r.over&&s`, 4000);
  check(!!sax, 'choosing Sax opens a Sax lane and draws the draft there', sax?.rows);
  await shot(lies, 'chip-1440-light');
  await lies.ev(`const t=document.querySelector('#vRec form.rcbar textarea');t.value='sax-fill hier';t.dispatchEvent(new Event('input',{bubbles:true}));t.form.requestSubmit()`);
  const posted = await lies.until(`const l=(await (await fetch('/api/songs/${id}/comments')).json()).items.find(r=>r.body==='sax-fill hier');return l&&/Geplaatst voor Sax/.test(document.getElementById('toast')?.textContent||'')&&l`, 6000);
  check(!!posted && posted.role === 'Sax', 'posting sends the part: the remark is for Sax, and the toast says so', posted);
  const l2 = await lies.until(`const s=${lanes};const r=s.rows.find(x=>x.role==='Sax');return r&&r.pins.length===1&&!r.over&&s`, 5000);
  check(!!l2 && !l2.rows.some(r => r.over), 'after posting the Sax pin sits in its lane and the draft is back on Hele band', l2?.rows);

  // A drag in the Drums lane starts a stretch for the drums.
  const dr = await lies.ev(`const r=document.querySelector('#vRec .rcrw[data-role="Drums"] .rcl').getBoundingClientRect();return {x0:r.left+r.width*0.3,x1:r.left+r.width*0.5,y:r.top+r.height/2}`);
  for (const [type, x] of [['mouseMoved', dr.x0], ['mousePressed', dr.x0], ['mouseMoved', dr.x0 + 20], ['mouseMoved', dr.x1], ['mouseReleased', dr.x1]])
    await lies.send('Input.dispatchMouseEvent', { type, x, y: dr.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  const drag = await lies.until(`const f=document.querySelector('#vRec form.rcbar');const s=f?.querySelector('select[data-a=cmrole]');return s&&s.value==='Drums'&&!!f.querySelector('.rcst')&&!!document.querySelector('#vRec .rcrw[data-role="Drums"] .rcd')&&s.value`, 4000);
  check(!!drag, 'a drag in the Drums lane makes a stretch for the drums, drawn in that lane', drag);
  await shot(lies, 'drag-1440-light');
  await lies.ev(`document.querySelector('#vRec form.rcbar [data-a=cmcancel]').click()`);

  // 1280 (the docked inspector's width): the same lanes, all open, names clear of the pins.
  await lies.size(1280, 800);
  await lies.go('/opnames/' + rec);
  const m1 = await lies.until(`const s=${lanes};return s&&s.rows.length===3&&s`, 12000);
  check(!!m1 && m1.rows.every(r => !r.fold) && !m1.clash && m1.tall && m1.more === null, '1280: Zang 2, Drums and Sax lanes open under Hele band, names clear of the pins', m1);
  for (const dark of [false, true]) {
    await theme(lies, dark); await shot(lies, `take-1280-${dark ? 'dark' : 'light'}`);
    // Every part's name reads against its lane in both themes (the black pen turns light in dark).
    const low = await lies.ev(`const lum=c=>{const m=c.match(/[\\d.]+/g).map(Number);const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(m[0])+.7152*f(m[1])+.0722*f(m[2])};
      const bg=lum(getComputedStyle(document.body).backgroundColor);return [...document.querySelectorAll('#vRec .rcroles .rcrn')].filter(n=>{const l=lum(getComputedStyle(n).color);return (Math.max(l,bg)+.05)/(Math.min(l,bg)+.05)<3}).map(n=>n.textContent)`);
    check(low.length === 0, `1280 ${dark ? 'dark' : 'light'}: every part's name reads against the page (contrast ≥ 3)`, low);
  }
  await theme(lies, false);

  // 390: only her own part's lane is open; the others fold; + 2 rollen opens them.
  await lies.size(390, 844);
  await lies.go('/opnames/' + rec);
  const p1 = await lies.until(`const s=${lanes};return s&&s.rows.length===3&&s`, 12000);
  const z = p1?.rows.find(r => r.role === 'Zang 2'), folded = p1?.rows.filter(r => r.fold) ?? [];
  check(!!z && !z.fold && p1.rows[0].role === 'Zang 2' && folded.map(r => r.role).sort().join('|') === 'Drums|Sax' && folded.every(r => r.h <= 14 && r.pins.length === 1 && r.name.length === 1), '390: Zang 2 is open; Drums and Sax are thin strips with their initial and their marks', p1?.rows);
  check(p1?.more === '+ 2 rollen', '390: "+ 2 rollen" says what is folded', p1?.more);
  check(await lies.until(`const s=${lanes};return s&&!s.clash&&s.tall`, 2000), '390: no lane\'s name sits under a pin (Hele band\'s moves right of its pin at 0:01), and every pin stays inside its 44 px lane', await lies.ev(`return ${lanes}`));
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `take-390-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.ev(`document.querySelector('#vRec .rcrmore').click()`);
  const p2 = await lies.until(`const s=${lanes};return s.rows.every(r=>!r.fold)&&s`, 3000);
  check(!!p2 && p2.more === 'Alleen mijn partij', '390: + 2 rollen opens every lane; "Alleen mijn partij" folds them again', p2);
  await shot(lies, 'take-390-open-light');
  await lies.ev(`document.querySelector('#vRec .rcrmore').click()`);
  check(await lies.until(`const s=${lanes};return s.rows.filter(r=>r.fold).length===2`, 3000), '390: Alleen mijn partij folds the others again');

  // Mapping through alignment: the band aligns the take with the sheet (Couplet at 2 s and 5 s, Refrein at 7.5 s and 10 s).
  const al = (await call(noor, 'GET', `/api/songs/${id}/alignments`)).j.items.find(a => a.source === 't' + rec);
  check(!!al, 'the take is a source to align', al);
  const saved = await call(noor, 'PUT', `/api/songs/${id}/alignments`, { source: al.source, rev: al.rev, song_rev: al.song_rev, signature: al.signature, blocks: [{ seq: 0, start: 0, lines: [2, 5] }, { seq: 1, start: 7, lines: [7.5, 10] }] });
  check(saved.code === 200, 'Noor saves the alignment', saved);
  const layer = (await call(lies, 'GET', `/api/songs/${id}/comments`)).j.items;
  const z2 = layer.find(r => r.id === zang2.id), dm = layer.find(r => r.id === drums.id);
  check(z2?.place?.shape === 'dotted' && z2.place.spans.map(s => s.row).join(',') === '5,7' && dm?.place?.spans?.[0]?.row === 11, 'the server maps the take\'s remarks onto the lines sung then (0:03–0:06 → both Couplet lines; 0:08 → the Refrein)', { z2: z2?.place, dm: dm?.place });

  await lies.size(1440, 900);
  await lies.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  await lies.go('/liedjes/' + id);
  const sheet = await lies.until(`const n=document.querySelector('#pages .ak-rmn[data-remark="${zang2.id}"]');const ps=document.querySelectorAll('#pages .ak-rmk path[data-remark="${zang2.id}"]');
    return n&&ps.length&&{text:n.textContent.trim(),dotted:[...ps].some(p=>(p.getAttribute('stroke-dasharray')||'').length>0),drums:!!document.querySelector('#pages .ak-rmk [data-remark="${drums.id}"]')}`, 10000);
  check(!!sheet && sheet.dotted && /▸ 0:03/.test(sheet.text), '1440: on Lies\'s sheet "deze 2e stem hier" is a dotted line under the lines sung then, written "▸ 0:03 · …"', sheet);
  check(!!sheet && !sheet.drums, '1440: the drums remark is not hers and is not drawn on her sheet', sheet);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `sheet-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);

  // Podium: the same mark for her part, read only; the drums remark not.
  await lies.ev(`document.getElementById('sStage').click()`);
  const stage = await lies.until(`const s=document.getElementById('stage');if(s.hidden)return;const ids=[...s.querySelectorAll('.ak-rmk [data-remark]')].map(e=>+e.dataset.remark);return ids.length&&ids`, 8000);
  check(!!stage && stage.includes(zang2.id) && !stage.includes(drums.id), 'Podium draws her part\'s remark from the take, not the drums one', stage);
  await lies.ev(`document.querySelector('#stage .ak-rmn[data-remark="${zang2.id}"]').click()`);
  const ro = await lies.until(`const p=document.getElementById('rmPop');return !p.hidden&&{text:p.textContent,form:!!p.querySelector('form'),done:!!p.querySelector('[data-rp=done]')}`, 4000);
  check(!!ro && ro.text.includes('deze 2e stem hier') && ro.text.includes('Zang 2') && !ro.form && !ro.done, 'on Podium a tap shows it read only, with its part', ro);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `stage-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.size(1280, 800);
  await sleep(400);
  check(await lies.until(`return !!document.querySelector('#stage .ak-rmn[data-remark="${zang2.id}"]')&&!document.querySelector('#stage .ak-rmk [data-remark="${drums.id}"]')`, 4000), '1280: Podium still draws only her part\'s mark');
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `stage-1280-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.size(1440, 900);
  // Klaar: it leaves Podium.
  check((await call(noor, 'POST', `/api/comments/${zang2.id}/done`, { done: true })).code === 200, 'Noor sets it Klaar after rehearsal');
  await lies.go('/liedjes/' + id);
  await lies.until(`return !!document.getElementById('sStage')`, 6000);
  await lies.ev(`document.getElementById('sStage').click()`);
  await lies.until(`return !document.getElementById('stage').hidden`, 6000);
  await sleep(1200);
  check(await lies.ev(`return !document.querySelector('#stage .ak-rmk [data-remark="${zang2.id}"]')`), 'a remark set Klaar is no longer on Podium');
  await lies.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

  // On the sheet: the remark's part chip starts on Hele band and sends the part picked.
  await lies.go('/liedjes/' + id);
  await lies.until(`return !!document.querySelector('#pages .ak-page')`, 8000);
  check(!!await selectWord(lies, 'varen'), 'selecting "varen" on the sheet offers Opmerking');
  await lies.ev(`document.querySelector('#rmSel [data-rs=remark]').click()`);
  const dchip = await lies.until(`const s=document.querySelector('#rmPop form[data-rp-form=new] select[data-rp-role]');return s&&{v:s.value,opts:[...s.options].map(o=>o.textContent)}`, 5000);
  check(!!dchip && dchip.v === '' && dchip.opts.join('|') === 'Hele band|Zang 2|Drums|Sax', 'the draft on the sheet has the part chip, on Hele band', dchip);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `draft-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.ev(`const s=document.querySelector('#rmPop select[data-rp-role]');s.value='Zang 2';s.dispatchEvent(new Event('change',{bubbles:true}));const i=document.querySelector('#rmPop form[data-rp-form=new] input');i.value='terts lager';i.form.requestSubmit()`);
  const dp = await lies.until(`const l=(await (await fetch('/api/songs/${id}/comments')).json()).items.find(r=>r.body==='terts lager');return l`, 6000);
  check(dp?.role === 'Zang 2' && dp.anchor?.kind === 'text', 'the sheet remark is posted for Zang 2', dp);
  await lies.size(390, 844);
  await lies.go('/liedjes/' + id);
  await lies.until(`return !!document.querySelector('#pages .ak-rmk [data-remark]')`, 8000);
  check(!!await selectWord(lies, 'morgenvroeg'), 'selecting "morgenvroeg" on the sheet offers Opmerking');
  await lies.ev(`document.querySelector('#rmSel [data-rs=remark]').click()`);
  const d390 = await lies.until(`const p=document.getElementById('rmPop');const s=p.querySelector('select[data-rp-role]'),i=p.querySelector('form input'),b=p.querySelector('form button[type=submit]');if(!s||p.hidden)return;
    const r=p.getBoundingClientRect(),rs=[s,i,b].map(e=>e.getBoundingClientRect());return {inside:r.left>=0&&r.right<=innerWidth,fit:rs.every(x=>x.right<=r.right+1&&x.left>=r.left-1&&x.height>=30)}`, 5000);
  check(!!d390 && d390.inside && d390.fit, '390: the draft\'s field, part chip and Plaatsen fit inside the popover', d390);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `draft-390-${dark ? 'dark' : 'light'}`) }
  finish();
} catch (e) { finish(e) }
