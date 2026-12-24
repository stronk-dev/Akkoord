import { bassToolbar } from './editor-ui.mjs';
// Browser test of the edit model (docs/UX.md §4b3 (edit model), E1): the song head's −½/+½
// is Bekijken (a personal view, remembered per member per song, no revision),
// Podium and a setlist start from it (the set key takes precedence), Toepassen voor de
// band goes through the Proberen bar and saves one labelled revision with an
// undo toast, scope labels say for whom, and the shared undo toast reverts a
// status chip, a setlist edit, a grip pick and an event delete.
// usage: node test/e2e/editview.mjs <baseURL> <invite1> <invite2>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SONG = 'Title: Bekijklied\nKey: E\n\n[Couplet]\nE        A        B\nla la la la la la la\n';
const sheetChords = p => p.ev(`return [...new Set([...document.querySelectorAll('#pages .ak-c')].map(c=>c.textContent))].join(' ')`);
const revs = (p, id) => p.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json())`);
const body = async (p, id) => (await call(p, 'GET', `/api/songs/${id}`)).j.body;
const undo = async p => { await p.until(`return !!document.querySelector('#toast:not([hidden]) .undo')`); await p.click('#toast .undo') };

try {
  const A = await page(), B = await page(), C = await page();
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  for (const P of [A, B]) await P.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper',edit:true,prev:true,list:true,strip:true}))`);
  const id = (await call(A, 'POST', '/api/songs', { body: SONG })).j.id;

  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=3`);
  check(await sheetChords(A) === 'E A B', 'song opens in the band key', await sheetChords(A));
  check(await A.ev(`return document.getElementById('sMine').hidden`), 'no view chip without a personal view');
  check((await A.text('#sStatus')).startsWith('Opgeslagen voor de band'), 'scope: band song says "voor de band"', await A.text('#sStatus'));

  // ---- grip pick: band change with undo ----
  await A.click('#strip [data-sym="A"]');
  await A.until(`return document.querySelector('#inspB .gb')`);
  await A.click('#inspB .gb');
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet?.chords?.length===1`), 'grip pick saved for the band');
  check((await A.text('#toast')).includes('voor de band'), 'grip pick toast says for whom', await A.text('#toast'));
  await undo(A);
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet&&d.sheet.chords.length===0`), 'undo toast takes the grip pick back');
  await A.ev(`document.getElementById('inspX')?.click()`);

  // ---- Bekijken: −½ twice ----
  const n0 = (await revs(A, id)).length;
  check(await A.ev(`const t=document.querySelector('#src'), start=t.value.indexOf('E        A');
    t.focus(); t.setSelectionRange(start,start+10); return t.selectionEnd>t.selectionStart && !t.readOnly`),
    'select a few chords in the open editor');
  await A.click('#sDn');
  check(await A.ev(`const t=document.querySelector('#src');return t.readOnly && t.value===${JSON.stringify(SONG)}
    && document.querySelector('#sMineT').textContent.startsWith('−½')`), 'even with a selection, −½ only changes my view');
  await A.click('#sDn');
  check(await A.until(`return !document.getElementById('sMine').hidden && document.getElementById('sMineT').textContent==='−1 · alleen voor jou'`), 'chip: "−1 · alleen voor jou"', await A.text('#sMine'));
  check(await A.until(`return [...new Set([...document.querySelectorAll('#pages .ak-c')].map(c=>c.textContent))].join(' ')==='D G A'`), 'sheet shows the chords two semitones down', await sheetChords(A));
  check(await A.ev(`return [...document.querySelectorAll('#strip .sc')].map(b=>b.dataset.sym).join(' ')`) === 'D G A', 'chord strip follows the view');
  check(await A.ev(`const t=document.getElementById('src');return t.readOnly && t.value.includes('Key: E')`), 'editor keeps the band text and is paused');
  check(!(await A.ev(`return document.getElementById('mineNote').hidden`)), 'paused editor explains why');
  check(await A.until(`return document.getElementById('sStatus').textContent==='Alleen voor jou bewaard.'`), 'scope: "Alleen voor jou bewaard."', await A.text('#sStatus'));
  await sleep(600);
  check((await revs(A, id)).length === n0, 'a view change makes no revision');
  check((await body(A, id)).includes('Key: E'), 'the band song is unchanged');
  check((await call(A, 'GET', `/api/songs/${id}/myview`)).j.semis === -2, 'view remembered in the account');

  // Reload: still there. Bas: not.
  await A.go(`/liedjes/${id}`);
  check(await A.until(`return document.getElementById('sMineT').textContent.startsWith('−1') && !document.getElementById('sMine').hidden`), 'reload keeps the personal view');
  check(await A.until(`return [...new Set([...document.querySelectorAll('#pages .ak-c')].map(c=>c.textContent))].join(' ')==='D G A'`), 'reload: sheet still transposed');
  await B.go(`/liedjes/${id}`);
  await B.until(`return document.querySelectorAll('#pages .ak-c').length>=3`);
  check(await B.ev(`return document.getElementById('sMine').hidden`) && await sheetChords(B) === 'E A B', 'another member does not see my view', await sheetChords(B));
  check((await call(B, 'GET', `/api/songs/${id}/myview`)).j.semis === 0, 'another member has no view');

  // ---- Podium starts from the view; its ± is on top ----
  await A.click('#sStage'); await sleep(300);
  check(await A.until(`return [...new Set([...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent))].join(' ')==='D G A'`), 'Podium starts transposed');
  check((await A.text('#stageT')) === '−1', 'Podium shows my view', await A.text('#stageT'));
  await A.click('#stageUp'); await sleep(100);
  check((await A.text('#stageT')) === '−½' && (await A.ev(`return [...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent)[0]`)) === 'Eb', 'Podium ± adjusts on top');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  check((await A.text('#sMineT')).startsWith('−1'), 'closing Podium keeps my view (its ± was temporary)');

  // ---- Proberen: Terug changes nothing ----
  await A.click('#sApply');
  check(await A.until(`return !document.getElementById('tryBar').hidden && document.getElementById('src').value.includes('Key: D')`), 'Toepassen voor de band… opens the Proberen bar with the new text');
  check(await A.ev(`return document.querySelectorAll('#srcHl .h-dif').length`) >= 3, 'changed chords are marked in the editor');
  check((await revs(A, id)).length === n0, 'trying saves nothing');
  await A.click('#tryBack');
  check(await A.until(`return document.getElementById('tryBar').hidden && document.getElementById('src').value.includes('Key: E')`), 'Terug: the band text is back');
  check(await A.ev(`return document.querySelectorAll('#srcHl .h-dif').length`) === 0, 'Terug: no diff marks');

  // ---- Toepassen voor de band ----
  await A.click('#sApply');
  await A.until(`return !document.getElementById('tryBar').hidden`);
  await A.click('#tryApply');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Key: D')`), 'Toepassen saves the transposed text');
  let rs = await revs(A, id);
  check(rs.length === n0 + 1 && rs[0].label === 'Getransponeerd −1', 'one labelled revision', rs.slice(0, 2));
  check(await A.until(`return document.getElementById('sMine').hidden`), 'my view is back to 0');
  check(await A.until(`return (await (await fetch('/api/songs/${id}/myview')).json()).semis===0`), 'my stored view is cleared');
  check(await A.until(`return [...new Set([...document.querySelectorAll('#pages .ak-c')].map(c=>c.textContent))].join(' ')==='D G A'`), 'the band sheet is now in D');
  check((await A.text('#sStatus')) === 'Opgeslagen voor de band.', 'scope: "Opgeslagen voor de band."', await A.text('#sStatus'));
  check((await A.text('#toast')).includes('Getransponeerd −1 voor de band'), 'undo toast names the change', await A.text('#toast'));
  await undo(A);
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Key: E')`), 'undo restores the old text');
  rs = await revs(A, id);
  check(rs.length === n0 + 2 && rs[0].label === 'Ongedaan: Getransponeerd −1' && rs[1].label === 'Getransponeerd −1', 'undo is a new revision; history is kept', rs.slice(0, 3));
  check(await A.until(`return document.getElementById('sMineT').textContent.startsWith('−1')`), 'undo brings my view back');
  await A.click('#sMineX');
  check(await A.until(`return document.getElementById('sMine').hidden && !document.getElementById('src').readOnly`), '× clears my view and unpauses the editor');
  await sleep(600);

  // ---- status chip: undo ----
  await A.click('#sState'); await A.click('.smenu [data-status=klaar]');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).status==='klaar'`), 'status saved');
  await undo(A);
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).status==='uitzoeken'`), 'undo toast puts the status back');

  // ---- setlist: "voor dit optreden", undo, the set key takes precedence ----
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Kroeg', items: [{ song: id }] })).j;
  await A.go(`/setlijsten/${set.id}`);
  await A.until(`return !!document.querySelector('#lItems [data-a=up]')`);
  check(await A.ev(`return document.querySelector('#lItems .led').hidden&&document.querySelector('#lItems [data-a=expand]').getAttribute('aria-expanded')==='false'`), 'setlist row reads first: its controls are closed');
  await A.click('#lItems [data-a=expand]');
  check(await A.ev(`const note=document.querySelector('.lcolhelp');
    const buttons=[...document.querySelectorAll('#lItems .tr button')];
    return note?.offsetHeight>0 && note.textContent.includes('voor dit optreden en voor de hele band') &&
      buttons.length===2 && buttons.every(b=>b.getAttribute('aria-label')?.includes('voor dit optreden'))`),
    'setlist explains the gig scope once and names it on both transpose buttons');
  await A.click('#lItems [data-a=up]');
  check(await A.until(`return (await (await fetch('/api/setlists/${set.id}')).json()).items[0].transpose===1`), 'setlist transpose saved for the band');
  check((await A.text('#toast')).includes('voor dit optreden'), 'setlist toast says for this gig', await A.text('#toast'));
  await undo(A);
  check(await A.until(`const s=await (await fetch('/api/setlists/${set.id}')).json();return s.items.length===1&&!s.items[0].transpose`), 'undo toast reverts the setlist edit');
  await A.click('#lItems [data-a=rm]');
  check(await A.until(`return (await (await fetch('/api/setlists/${set.id}')).json()).items.length===0`), 'removed from the setlist');
  await undo(A);
  check(await A.until(`return (await (await fetch('/api/setlists/${set.id}')).json()).items.length===1`), 'undo puts the song back on the setlist');
  // The gig +½ replaces my view −1 on stage (E → F).
  await call(A, 'PUT', `/api/songs/${id}/myview`, { semis: -2 });
  await A.until(`return !document.getElementById('lState').textContent.includes('Niet')`);
  await A.click('#lItems [data-a=up]');
  await A.until(`return (await (await fetch('/api/setlists/${set.id}')).json()).items[0].transpose===1`);
  await A.click('#lItems [data-a=play]');
  check(await A.until(`return !document.getElementById('stage').hidden && [...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent)[0]==='F'`), 'stage: set key replaces the saved practice key', await A.ev(`return [...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent)`));
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  await call(A, 'PUT', `/api/songs/${id}/myview`, { semis: 0 });

  // ---- planner: event delete with undo ----
  const planned = await call(A, 'POST', '/api/planner/events', { day: '2027-01-20', part: 'avond', kind: 'optreden', place: 'Paradiso', state: 'optie' });
  await A.go('/planner/2027-01');
  await A.until(`return !!document.querySelector('.pday[data-day="2027-01-20"] .dn')`);
  await A.click('.pday[data-day="2027-01-20"] .dn');
  await A.until(`return !!document.querySelector('#inspB [data-a=del]')`);
  await A.click('#inspB [data-a=del]'); await A.click('#inspB [data-a=del]');
  check(await A.until(`return !!document.querySelector('[data-a=undoDel]')`), 'delete grace period');
  await A.click('[data-a=undoDel]');
  check(await A.until(`const e=(await (await fetch('/api/planner?from=2027-01-01&to=2027-01-31')).json()).events;return e?.length===1&&e[0].id===${planned.j.id}&&e[0].state==='optie'`), 'undo preserves the original event');

  // ---- scope labels elsewhere ----
  await A.go(`/liedjes/${id}`);
  check(await A.ev(`return document.querySelector('#pLayout').dataset.tip.includes('alleen op dit apparaat')`), 'device-only sheet options say so');
  await C.go('/liedjes');
  await C.ev(`const t=document.getElementById('src');t.value='Title: Lokaal\\n[V]\\nC\\nla\\n';t.dispatchEvent(new Event('input'))`);
  check(await C.until(`return document.getElementById('sStatus').textContent==='Alleen op dit apparaat.'`, 5000), 'scope: device song says "Alleen op dit apparaat."', await C.text('#sStatus'));
  await C.click('#sUp');
  check(await C.until(`return document.getElementById('sMineT').textContent.startsWith('+½') && document.getElementById('src').value.includes('\\nC\\n')`), 'device song: ± is a view too');
  // ---- Read the line just edited on a compact screen, not the top of
  // the song. Keep both selection ends and edit scroll through a resize.
  const source='Title: Paadje langs het water\nKey: C\n\n[Start]\nC    F\nLangs een sloot en langs het riet tot aan de houten brug\nG   C\nDe bakker zwaait\n\n'+Array.from({length:14},(_,i)=>
    '[Pad '+(i+1)+']\nC    F\nDe boten wachten hier '+(i+1)+'\nG   C\nDe wind steekt op\n').join('\n');
  const chart=(await call(A,'POST','/api/songs',{body:source})).j;
  const lyric='De boten wachten hier 11', row=source.split('\n').indexOf(lyric);
  const target=`#pages .ak-cl[data-ln="${row-1}"]`, words=target+' + .ak-ly';
  const compact=async width=>{
    await A.size(width,844);
    await A.go('/liedjes/'+chart.id);
    await A.until('return document.getElementById("src").value.includes("Paadje")');
    if(await A.ev('return pEdit.getAttribute("aria-pressed")!=="true"'))await A.click('#pEdit');
    await A.click('#textTab');
    const before=await A.ev(`const t=document.getElementById('src');t.focus();const start=t.value.indexOf('${lyric}')+3;
      t.setSelectionRange(start,start+5,'forward');t.scrollTop=720;
      return [t.selectionStart,t.selectionEnd,t.scrollTop]`);
    check(await A.ev('return !!bladTab.offsetWidth && edSaved.getBoundingClientRect().right<=innerWidth && textTab.getAttribute("aria-selected")==="true"'),'text, preview and save status fit at '+width);
    await A.click('#bladTab');
    check(await A.until(`const l=document.querySelector('${words}'),r=pages.getBoundingClientRect();
      return r.height>80&&l?.offsetWidth&&Math.abs(l.getBoundingClientRect().top-r.top)<19&&
        bladTab.getAttribute('aria-selected')==='true'&&!document.getElementById('src').offsetWidth&&!!edSaved.offsetWidth`),
      'the same lyric starts the preview at '+width,
      await A.ev(`const l=document.querySelector('${words}');return [pages.scrollTop,l?.getBoundingClientRect().top,pages.getBoundingClientRect().top,edSaved.offsetWidth,bladTab.ariaSelected]`));
    if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+'/song-preview-'+width+'.png');
    await A.click('#textTab');
    check(await A.until(`const t=document.getElementById('src');
      return !!t.offsetWidth && document.activeElement===t && t.selectionStart===${before[0]}&&t.selectionEnd===${before[1]}&&Math.abs(t.scrollTop-${before[2]})<2`),
      'return to the same selection and scroll at '+width);
  };
  await compact(1024);
  await compact(390);
  // Model a keyboard covering the layout viewport, without shrinking the
  // document. The same textarea must keep the original logical lines.
  await A.ev(`const t=document.getElementById('src');t.setSelectionRange(0,0);t.scrollTop=0;
    Object.defineProperty(visualViewport,'height',{configurable:true,value:306});
    visualViewport.dispatchEvent(new Event('resize'))`);
  check(await A.until(`const t=document.getElementById('src'),box=t.getBoundingClientRect();
    const lines=(t.clientHeight-16)/parseFloat(getComputedStyle(t).lineHeight);
    return document.body.classList.contains('kb') && box.bottom<=307 && lines>=4 &&
      !document.querySelector('nav.rail').offsetHeight && !document.querySelector('.song .sbar').offsetHeight &&
      pEditX.offsetWidth>=44 && edSaved.offsetHeight>=44 && document.activeElement===t &&
      t.value===${JSON.stringify(source)} && t.scrollWidth<=t.clientWidth+1 &&
      srcHl.children[5].getClientRects().length>=2 && srcHl.scrollTop===0`),
    'keyboard leaves four or more lines, exit and save status, with visual wrapping only',
    await A.ev('const t=document.getElementById("src");return [t.offsetHeight,t.getBoundingClientRect().bottom,t.scrollWidth,t.clientWidth,srcHl.children[5]?.getClientRects().length]'));
  await A.ev(`const t=document.getElementById('src');t.scrollTop=95`);
  await A.until('return srcHl.scrollTop===95');
  const chordBox=await A.ev(`const b=srcHl.children[6].querySelector('.h-c').getBoundingClientRect();
    return {x:b.left+b.width/2,y:b.top+b.height/2}`);
  await A.send('Input.dispatchMouseEvent',{type:'mouseMoved',...chordBox});
  check(await A.until('return document.getElementById("src").classList.contains("on-chord")'),
    'the chord after a wrapped line keeps its pointer target',chordBox);
  if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+'/song-keyboard-390.png');
  await A.ev(`delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));
    const t=document.getElementById('src');const start=t.value.indexOf('${lyric}')+3;t.setSelectionRange(start,start+5,'forward')`);
  check(await A.until('return !document.body.classList.contains("kb") && document.getElementById("src").clientHeight>400'),
    'dismissing the keyboard restores the full editor');
  await A.click('#bladTab');
  await A.until(`return !!document.querySelector('${words}')?.offsetWidth`);
  // A tap while the sheet is still drawing after Blad (a busy machine) offers only the margin's +;
  // a person taps again, so the check does too (at most three taps).
  const paired=`const a=document.querySelector('#lineFix'),b=document.querySelector('#kantPlus');
    return a?.offsetWidth&&b?.offsetWidth&&a.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().right<=a.getBoundingClientRect().left`;
  let fixShown=false;
  for(let i=0;i<3&&!fixShown;i++){await A.click(words);fixShown=!!await A.until(paired,3000)}
  check(fixShown,'one tap offers Aanpassen and Kanttekening together',
    await A.ev(`return {fix:!!document.querySelector('#lineFix:not([hidden])'),plus:!!document.querySelector('#kantPlus:not([hidden])'),edit:document.body.dataset.edit}`));
  await A.click('#lineFix');
  check(await A.until(`return stageFix.open && stageFix.dataset.overlay==='ask' && sfText.value.slice(sfText.selectionStart).startsWith('${lyric}')`),
    'Aanpassen on a lyric selects the words, not the chords above',
    await A.ev(`const d=document.querySelector('#stageFix'),t=d?.querySelector('#sfText');return [d?.open,d?.dataset.overlay,t?.selectionStart,t?.value.slice(t.selectionStart,t.selectionStart+35),document.activeElement?.id,lineFix.hidden]`));
  await A.click('#stageFix [data-a=cancel]');
  await A.until('return !document.getElementById("stageFix")');
  await A.click('#textTab');await A.click('#pEditX');
  await A.until(`return !!document.querySelector('${target}')?.offsetWidth && pEdit.getAttribute('aria-pressed')==='false'`);
  await A.ev(`document.querySelector('${target}').scrollIntoView({block:'center'})`);
  await sleep(220);
  await A.click(target);
  await A.click('#lineFix');
  const pos=source.indexOf(lyric)-'C    F\n'.length;
  check(await A.until(`return stageFix.open && sfText.selectionStart===${pos}`),'a tap on the chord line opens the correct source row');
  const fixed=source.slice(0,pos)+'Dm   F\n'+source.slice(pos+7);
  await A.type('#sfText',fixed);
  await A.click('#stageFix [data-a=save]');
  check(await A.until(`return fixSaved.offsetWidth>0 && fixSaved.textContent.startsWith('Bewaard ') &&
    document.querySelector('${target}')?.textContent.includes('Dm') && !document.getElementById('src').offsetWidth`),
    'fix from a phone leaves the updated sheet visible with its save time');
  check(await body(A,chart.id)===fixed,'the revision contains the full corrected song');
  await A.size(1440,900);
  await A.click('#pEdit');
  check(await A.until('return !bladTab.offsetWidth && document.getElementById("src").offsetWidth>0 && pages.offsetWidth>0'),'wide editors keep their split view');
  // The key hint belongs to this saved text only. It never silently applies
  // an estimate, and accepting creates a normal revision visible on the set.
  const keyless='Title: Het pad\n\n[Intro]\nAm Dm E7 Am\n';
  const sample=(await call(A,'POST','/api/songs',{body:'Title: Het pad\n'})).j;
  const list=(await call(A,'POST','/api/setlists',{name:'Middag',items:[{song:sample.id}]})).j;
  await A.go(`/liedjes/${sample.id}`);
  await A.until('return document.getElementById("src")?.offsetWidth>0');
  await A.type('#src',keyless);
  const hint='#toast:not([hidden]) button.use-song-key';
  check(await A.until(`return document.querySelector('${hint}')&&document.getElementById('toast').textContent.includes('Toonsoort lijkt Am')`,8000),'saving a keyless chart suggests Am');
  check(await body(A,sample.id)===keyless,'the suggestion did not change the saved chart');
  const beforeKey=await revs(A,sample.id);
  await A.click(hint);
  check(await A.until(`return (await (await fetch('/api/songs/${sample.id}')).json()).body===${JSON.stringify('Key: Am\n'+keyless)}`,8000),'accepting saves only the chosen key');
  const afterKey=await revs(A,sample.id);
  check(afterKey.length===beforeKey.length+1 && afterKey[0].label==='Toonsoort Am' &&
    afterKey[0].id!==beforeKey[0].id && afterKey[1].id===beforeKey[0].id,
    'accepting the key adds a labelled revision and preserves the keyless edit', afterKey.slice(0,2));
  // J11 row 10: the header line is the band's too: one tap back.
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('Toonsoort Am voor de band.')&&!!t.querySelector('.undo')`),'the chosen key gets the shared undo toast',await A.ev(`return document.getElementById('toast').textContent`));
  await A.click('#toast .undo');
  check(await A.until(`return (await (await fetch('/api/songs/${sample.id}')).json()).body===${JSON.stringify(keyless)}`,8000),'Ongedaan maken takes the key out again as a new revision');
  const kd=(await call(A,'GET',`/api/songs/${sample.id}`)).j;
  await call(A,'PUT',`/api/songs/${sample.id}`,{body:'Key: Am\n'+keyless,base:kd.rev});
  await A.go(`/setlijsten/${list.id}`);
  check(await A.until(`return document.querySelector('#lItems .slotKey')?.textContent.trim()==='Am'`),'the set now displays the chosen key');
  await A.size(1440,900);
  const roles='/api/songroles/'+sample.id;
  const me=(await call(A,'GET','/api/me')).j, lineup=(await call(A,'GET',roles)).j;
  await call(A,'PUT',roles,{key:'',base:lineup.base,part:{label:'Bas',instrument:'bas',cue:'',players:[{id:me.id}],state:'assigned'}});
  await A.go('/liedjes/'+sample.id);
  await A.until("return src.offsetWidth && sRoles.textContent.includes('Bas')");
  await bassToolbar(A,check,async name=>{
    if(process.env.E2E_SHOTS) await A.shot(process.env.E2E_SHOTS+'/editview-'+name+'.png');
  });
  // The submit action stays reachable even with several source links.
  await A.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:false,prev:true}))");
  const linked=(await call(A,'POST','/api/songs',{body:'Title: Bruglicht\n'+[1,2,3,4].map(n=>'Link: https://example.org/'+n).join('\n')+'\n\n[Intro]\nC G\n'})).j;
  for(const [w,h] of [[390,844],[1440,900]]){
    await A.size(w,h);
    await A.go('/liedjes/'+linked.id);
    await A.click('#sFacts [data-fact=gegevens]');
    await A.until('return document.querySelectorAll("#edData [name=url]").length===4');
    const canSave=`const b=document.querySelector('#edData .pri'),r=b.getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`;
    check(await A.until(canSave,1200),'Gegevens shows Bewaren on opening at '+w);
    if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+'/editview-gegevens-'+w+'.png');
    await A.type('#edData [name=artist]','De Bogen '+w);
    await A.ev("document.querySelector('#edData [data-add]').scrollIntoView()");
    check(await A.ev(canSave),'Bewaren stays reachable at the last link at '+w);
    await A.click('#edData .pri');
    check(await A.until(`return (await(await fetch('/api/songs/${linked.id}')).json()).body.includes('Artist: De Bogen ${w}')`,8000),
      'the visible save action persists the edited artist at '+w);
  }

  // S72 (leader 23 Dec: "de render rechts kan niet meer verstopt worden??"): editing at a desk,
  // text left and sheet right, Blad stands beside Bewerken; one tap hides the sheet and the text
  // takes its room, one more brings it back. Not editing, the sheet is the page and has no toggle;
  // below 1101 px the editor has its own Tekst · Blad tabs.
  {
    const blad = () => A.ev(`const b=document.getElementById('pPrev'),e=document.getElementById('pEdit');if(!b?.checkVisibility())return {visible:false,where:b?.parentElement?.closest('[id]')?.id};
      const r=b.getBoundingClientRect(),q=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {visible:true,row:!!b.closest('#songButtons'),beside:Math.abs(r.top-q.top)<4&&Math.abs(r.left-q.right)<24,label:b.textContent.trim(),pressed:b.getAttribute('aria-pressed'),hit:b.contains(hit)}`);
    const sheetShown = `document.querySelector('#vSongs .prev').checkVisibility()`;
    for (const dark of [false, true]) {
      await A.size(1440, 900);
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await A.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:true,prev:true,list:true}))");
      await A.go('/liedjes/'+linked.id);
      await A.until(`return vSongs.dataset.edit==='1'&&vSongs.dataset.prev==='1'&&${sheetShown}`);
      const tag = '1440' + (dark ? ' dark' : '');
      await A.until(`return document.getElementById('pPrev')?.checkVisibility()`, 2000);
      const b0 = await blad();
      check(b0.visible && b0.row && b0.beside && b0.label === 'Blad' && b0.pressed === 'true' && b0.hit,
        `S72 ${tag}: while editing, Blad stands with its word beside Bewerken`, b0);
      if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+`/editview-s72-blad-1440-${dark?'dark':'light'}.png`);
      const textW = await A.ev(`return document.getElementById('src').getBoundingClientRect().width`);
      await A.click('#pPrev');
      check(await A.until(`return vSongs.dataset.prev==='0'&&vSongs.dataset.edit==='1'&&!${sheetShown}&&
        document.getElementById('src').getBoundingClientRect().width>${textW}*1.5&&pPrev.checkVisibility()&&pPrev.getAttribute('aria-pressed')==='false'`),
        `S72 ${tag}: one tap on Blad hides the sheet on the right, the text takes its room and Blad stays to bring it back`,
        await A.ev(`return {prev:vSongs.dataset.prev,w:document.getElementById('src').getBoundingClientRect().width,was:${textW}}`));
      if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+`/editview-s72-hidden-1440-${dark?'dark':'light'}.png`);
      await A.click('#pPrev');
      check(await A.until(`return vSongs.dataset.prev==='1'&&${sheetShown}&&pPrev.getAttribute('aria-pressed')==='true'`), `S72 ${tag}: one more tap brings the sheet back`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    // The hidden sheet stays hidden after a reload, like every pane choice on this device.
    await A.click('#pPrev');
    await A.until(`return vSongs.dataset.prev==='0'`);
    await A.go('/liedjes/'+linked.id);
    check(await A.until(`return vSongs.dataset.prev==='0'&&vSongs.dataset.edit==='1'&&pPrev.checkVisibility()`), 'S72: the hidden sheet stays hidden after a reload, with Blad to bring it back');
    // Closing the editor brings the sheet back: it is the page.
    await A.click('#pEditX');
    check(await A.until(`return vSongs.dataset.edit==='0'&&${sheetShown}&&!pPrev.checkVisibility()`), 'S72: without the editor the sheet is the page and has no toggle');
    for (const [w, h] of [[1024, 768], [390, 844]]) {
      await A.size(w, h);
      await A.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:true,prev:true,list:true}))");
      await A.go('/liedjes/'+linked.id);
      await A.until(`return vSongs.dataset.edit==='1'`);
      check(await A.until(`return !!bladTab.offsetWidth&&!pPrev.checkVisibility()`), `S72 ${w}: the editor's own Blad tab, no second toggle`);
    }
  }
  finish();
} catch (e) {
  finish(e);
}
