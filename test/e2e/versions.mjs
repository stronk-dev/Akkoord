// Browser test of song versions (DESIGN §4b, versions and forks,
// 16 Dec): two copies of Maybe in Time in the list get a merge
// suggestion; the preview counts what moves; the merge moves a take and a
// thread and tags them; the switcher shows two versions; an old link opens its
// version; Maak dit de bandversie changes what a setlist puts on stage (Podium,
// Meespelen) and its undo puts it back; undo of the merge splits the songs
// exactly; Nieuwe versie from the editor; a setlist item pinned to a version.
// A second member's open list follows the split live (S35).
// usage: node test/e2e/versions.mjs <baseURL> <invite> <invite2> [screenshot dir]  (or E2E_SHOTS=dir)
import { songAction } from './song-actions.mjs';
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, INV2, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);

const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}})()`;
const BAND = 'Title: Maybe in Time\nArtist: Rose Merrie\nKey: G\n\n[Couplet]\nG        D\nhet eerste licht op straat\nEm       C\nwe lopen langzaam door\n';
const ACOU = 'Title: Maybe in time\nArtist: Rose Merrie\nKey: Am\n\n[Couplet]\nAm       F\nzacht gespeeld bij kaarslicht\nC        G\nwe lopen langzaam door\n';
const SNEL = BAND.replace('[Couplet]', '[Aanloop]').replace('het eerste licht op straat', 'dubbel zo snel vanavond');
const UPLOAD = (meta) => `
  const rate=8000, sec=30, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate;data[i]=t%15>=1&&t%15<13?Math.round(9000*Math.sin(2*Math.PI*220*t)):0}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({...${JSON.stringify(meta)},size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;
const stageText = p => p.ev(`return document.getElementById('stage').hidden ? '' : document.getElementById('stage').textContent`);
const esc = p => p.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
// Light and dark shots of one screen (W69/W70 visual review).
const both = async (p, name) => {
  if (!SHOTS) return;
  await p.shot(`${SHOTS}/${name}-light.png`);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await sleep(300);
  await p.shot(`${SHOTS}/${name}-dark.png`);
  await p.send('Emulation.setEmulatedMedia', { features: [] }); await sleep(150);
};

try {
  const A = await page(BASE);
  await A.join(INV, 'Anna');
  await A.size(1440, 900);
  await A.go('/liedjes');
  const mk = async body => (await A.ev(req('POST', '/api/songs', { body }))).j;
  const a = await mk(BAND);
  await sleep(1100); // the acoustic copy is the newer one
  const b = await mk(ACOU);
  check(a?.id && b?.id, 'two copies of Maybe in Time', { a, b });

  // Links on the copy that becomes a version: a take (a session part, published when ffmpeg is there) and an Overleg thread.
  const ff = (await A.ev(req('GET', '/api/recordings/caps'))).j?.ffmpeg;
  const rid = await A.ev(UPLOAD({ name: 'Repetitie', day: '2026-12-12', part: 'avond' }));
  const done = await A.until(`const r=await (await fetch('/api/recordings/${rid}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
  const put = (await A.ev(req('PUT', `/api/recordings/${rid}`, { name: 'Repetitie', day: '2026-12-12', part: 'avond', state: 'draft', duration: 30, rev: done.rev, chapters: [{ start: 1, end: 13, title: '', song: b.id }], skips: [] }))).j;
  let take = 0;
  if (ff) {
    await A.ev(req('POST', `/api/recordings/${rid}/publish`, { rev: put.rev }));
    take = (await A.until(`const r=await (await fetch('/api/recordings/${rid}')).json();const p=(r.published||[]).filter(x=>x.take);return p.length===1&&p[0].take`, 60000)) || 0;
  } else await A.ev(req('POST', `/api/recordings/${rid}/share`, { band: true, rev: put.rev }));
  const thread = (await A.ev(req('POST', '/api/threads', { kind: 'topic', song: b.id, title: 'Tempo akoestisch', text: 'Iets trager?' }))).j;
  check(thread?.id, 'a thread on the acoustic copy', thread);
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Kroeg', items: [{ song: a.id }] }))).j;

  // The suggestion in the Liedjes list.
  await A.go('/liedjes');
  check(await A.until(`const h=document.querySelector('#sList .dupehint');return !!h && h.textContent.includes('Twee keer') && h.textContent.includes('Maybe in Time') && !!h.querySelector('[data-dupe-a=merge]')`), 'the Liedjes list suggests merging the two copies',
    await A.ev(`return document.getElementById('sList').innerHTML.slice(0,400)`));
  if (SHOTS) await A.shot(SHOTS + '/versions-dupehint.png');

  // And on the song; the preview with counts and both names.
  await A.go('/liedjes/' + a.id);
  await A.until(`return document.getElementById('src').value.includes('het eerste licht')`);
  check(await A.until(`const n=document.getElementById('verNote');return !n.hidden && !!n.querySelector('[data-vn=merge]')`), 'the song suggests it too');
  const pre = (await A.ev(req('GET', `/api/songs/${a.id}/merge?with=${b.id}`))).j;
  check(pre && pre.counts.threads === 1 && pre.counts.chapters + pre.counts.takes === (take ? 2 : 1), 'preview counts: the take and the thread', pre?.counts);
  await A.click('#verNote [data-vn=merge]');
  check(await A.until(`const d=document.querySelector('dialog.mergedlg');return !!d && d.querySelectorAll('.mcounts li').length>=2`), 'the merge preview opens');
  const lines = await A.ev(`return [...document.querySelectorAll('dialog.mergedlg .mcounts li')].map(l=>l.textContent.trim())`);
  check(lines.includes('1 gesprek in Overleg') && lines.some(l => l === (take ? '2 opnames en takes' : '1 opname of take')), 'the preview lists what moves, with counts', lines);
  await A.type('dialog.mergedlg input[name=a]', 'Elektrisch');
  await A.type('dialog.mergedlg input[name=b]', 'Akoestisch');
  check((await A.text('dialog.mergedlg [data-m=bn]')) === 'Akoestisch', 'the preview follows the edited name');
  if (SHOTS) await A.shot(SHOTS + '/versions-merge.png');
  await A.click('dialog.mergedlg button.pri');

  const vs = await A.until(`const v=await (await fetch('/api/songs/${a.id}/versions')).json();return v.versions?.length===2&&v`);
  check(vs && vs.versions[0].name === 'Elektrisch' && vs.versions[0].band && vs.versions[1].id === b.id && vs.versions[1].name === 'Akoestisch', 'one song with two versions; the band version stays', vs?.versions);
  const list = (await A.ev(req('GET', '/api/songs'))).j;
  check(list.length === 1 && list[0].versions === 2, 'the Liedjes list has the song once, with 2 versions', list.map(s => [s.title, s.versions]));
  const conv = (await A.ev(req('GET', `/api/convs/${thread.id}`))).j?.conv;
  check(conv?.song === a.id && conv?.version === b.id, 'the thread moved to the song, tagged Akoestisch', conv && { song: conv.song, version: conv.version });
  const rec = (await A.ev(req('GET', `/api/recordings/${rid}`))).j;
  check(rec.chapters[0].song === a.id && rec.chapters[0].version === b.id, 'the session part moved and is tagged', rec.chapters[0]);
  if (take) {
    const t = (await A.ev(req('GET', `/api/recordings/${take}`))).j;
    check(t.chapters[0].song === a.id && t.chapters[0].version === b.id, 'the take moved and is tagged', t.chapters[0]);
  }
  check(await A.until(`return !!document.querySelector('#toast button.undo')`), 'an undo toast after the merge');

  // The switcher, the list badge.
  await A.until(`const c=document.getElementById('sVer');return !c.hidden && c.textContent.includes('Elektrisch')`);
  check(await A.until(`return document.querySelector('#sList [data-k="b${a.id}"] .vercount')?.textContent==='2 versies'`), 'the list says 2 versies');
  check(await A.ev(`return !document.querySelector('#sList .dupehint')`), 'no suggestion any more');
  await A.click('#sVer');
  check(await A.until(`const m=document.getElementById('inspB');return m.querySelector('[data-va=history]') && [...m.querySelectorAll('[data-ver] .vn>span:first-of-type')].map(e=>e.textContent).join(',')==='Elektrisch,Akoestisch'`), 'the switcher lists both versions with the history tab');
  await A.click('#inspB [data-va=history]');
  check(await A.until(`return !!document.querySelector('#inspB ul.hist [data-r]')`), 'the same panel shows revision history');
  await A.click('#inspB [data-va=versions]');
  check(await A.until(`return !!document.querySelector('#inspB [data-va=fork]')`), 'Versions has the option to make a new version');
  // J11 row 28: renaming a version is the band's: one tap back.
  await A.ev(`[...document.querySelectorAll('#inspB [data-ver]')].find(li=>li.textContent.includes('Akoestisch')).querySelector('[data-va=rename]').click()`);
  await A.until(`return !!document.querySelector('dialog[open] input[name=v]')`);
  await A.ev(`const i=document.querySelector('dialog[open] input[name=v]');i.value='Unplugged';i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('dialog[open] button.pri').click()`);
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('Versie hernoemd naar Unplugged voor de band.')&&!!t.querySelector('.undo')`), 'rename: the shared undo toast', await A.ev(`return document.getElementById('toast').textContent`));
  await A.click('#toast .undo');
  check(await A.until(`return [...document.querySelectorAll('#inspB [data-ver] .vn>span:first-of-type')].map(e=>e.textContent).join(',')==='Elektrisch,Akoestisch'`), 'rename: Ongedaan maken gives the old name back');
  if (SHOTS) await A.shot(SHOTS + '/versions-switcher.png');
  await esc(A);
  if (SHOTS) { await A.go('/liedjes'); await A.until(`return !!document.querySelector('#sList .vercount')`); await A.shot(SHOTS + '/versions-list.png') }

  // The old link opens the merged song with its version selected.
  await A.go('/liedjes/' + b.id);
  check(await A.until(`return location.pathname.endsWith('/liedjes/${a.id}') && location.search==='?versie=${b.id}' && document.getElementById('src').value.includes('kaarslicht')`), 'the old link redirects to the song, Akoestisch selected',
    await A.ev(`return location.href`));
  check(await A.until(`const n=document.getElementById('verNote');return !n.hidden && !!n.querySelector('[data-vn=band]') && document.getElementById('sVer').classList.contains('alt')`), 'a non-band version says so, with Maak dit de bandversie');

  // Podium (the setlist on stage) shows the band version, then the new one.
  await A.go(`/setlijsten/${set.id}`);
  await A.until(`return !!document.querySelector('#lItems [data-a=play]')`);
  await A.click('#lItems [data-a=play]');
  check(await A.until(`return (document.getElementById('stage').hidden?'':document.getElementById('stage').textContent).includes('eerste licht')`), 'stage: the band version (Elektrisch)', await stageText(A));
  await esc(A); await sleep(200);
  await A.go(`/liedjes/${a.id}?versie=${b.id}`);
  await A.until(`return !!document.querySelector('#verNote [data-vn=band]')`);
  await A.click('#verNote [data-vn=band]');
  check(await A.until(`const d=await (await fetch('/api/songs/${a.id}')).json();return d.body.includes('kaarslicht')`), 'Maak dit de bandversie: the song now reads Akoestisch');
  check(await A.until(`return location.search==='' && document.getElementById('src').value.includes('kaarslicht') && document.getElementById('verNote').hidden`), 'the editor shows the band version');
  const v2 = (await A.ev(req('GET', `/api/songs/${a.id}/versions`))).j;
  check(v2.band === b.id && v2.versions.find(v => v.name === 'Elektrisch')?.old, 'Elektrisch is under Oude versies', v2.versions);
  // Oude versies in the panel.
  await A.click('#sVer');
  check(await A.until(`const b=document.getElementById('inspB');return [...b.querySelectorAll('h3')].some(h=>h.textContent==='Oude versies') && [...b.querySelectorAll('.verlist li')].some(l=>l.textContent.includes('Elektrisch')&&l.querySelector('[data-va=back]'))`), 'Oude versies lists Elektrisch, with Terughalen');
  if (SHOTS) await A.shot(SHOTS + '/versions-old.png');
  await A.go(`/setlijsten/${set.id}`);
  await A.until(`return !!document.querySelector('#lItems [data-a=play]')`);
  await A.click('#lItems [data-a=play]');
  check(await A.until(`return (document.getElementById('stage').hidden?'':document.getElementById('stage').textContent).includes('kaarslicht')`), 'stage: now the new band version (Akoestisch)', await stageText(A));
  await esc(A); await sleep(200);
  // Meespelen with a song: the song page opens the band version.
  await A.go(`/liedjes/${a.id}`);
  check(await A.until(`return document.getElementById('src').value.includes('kaarslicht')`), 'the song (Meespelen, Meezingen) opens the new band version');

  // Undo: Elektrisch back as the band version, through the API the toast uses; then split the merge.
  const back = (await A.ev(req('PUT', `/api/songs/${a.id}/band`, { version: vs.versions[0].id, base: b.id, retire: false }))).j;
  check(back?.band === vs.versions[0].id && !back.versions.find(v => v.name === 'Elektrisch')?.old, 'the band version back (undo)', back);
  await A.go(`/liedjes/${a.id}`);
  await A.until(`return document.getElementById('src').value.includes('eerste licht')`);
  // Bas has the Liedjes list open while Anna splits it back (S35).
  const B = await page(BASE);
  await B.join(INV2, 'Bas');
  await B.size(1440, 900);
  await B.go('/liedjes');
  const rows = `return document.querySelectorAll('#sList button[data-k^="b"]').length`;
  check(await B.until(`${rows}===1`), 'a second member sees the merged song once', await B.ev(rows));
  await A.click('#sVer');
  await A.until(`return !!document.querySelector('#inspB [data-va=split]')`);
  await A.click('#inspB [data-va=split]');
  check(await A.until(`return (await (await fetch('/api/songs')).json()).length===2`), 'undo splits it back into two songs');
  check(await B.until(`${rows}===2`, 4000), 'the second member sees both songs again without reloading', await B.ev(rows));
  const ra = (await A.ev(req('GET', `/api/songs/${a.id}`))).j, rb = (await A.ev(req('GET', `/api/songs/${b.id}`))).j;
  check(ra.body === BAND && rb.body === ACOU && !rb.version_of && !(ra.versions > 1), 'each song has its own text again', { a: ra.versions, b: rb.version_of });
  const conv2 = (await A.ev(req('GET', `/api/convs/${thread.id}`))).j?.conv;
  check(conv2?.song === b.id && !conv2?.version, 'the thread is back on its song, untagged', conv2 && { song: conv2.song, version: conv2.version });
  const rec2 = (await A.ev(req('GET', `/api/recordings/${rid}`))).j;
  check(rec2.chapters[0].song === b.id && !rec2.chapters[0].version, 'the session part is back on its song', rec2.chapters[0]);
  check((await A.ev(req('GET', `/api/songs/${a.id}/versions`))).j.versions.length === 0, 'no versions left on the first song');

  // Nieuwe versie is in the version switcher even before the first fork.
  await A.go(`/liedjes/${a.id}`);
  await A.until(`return document.getElementById('src').value.includes('eerste licht')`);
  await A.click('#sInfo');
  await A.click('.pop [data-a=versions]');
  await A.until(`return !!document.querySelector('#inspB [data-va=fork]')?.offsetWidth`);
  await A.click('#inspB [data-va=fork]');
  await A.until(`return !!document.querySelector('dialog.dlg input[name=v]')`);
  await A.type('dialog.dlg input[name=v]', 'Snel');
  await A.click('dialog.dlg button.pri');
  const fk = await A.until(`const v=await (await fetch('/api/songs/${a.id}/versions')).json();return v.versions?.length===2&&v`);
  const snel = fk?.versions.find(v => v.name === 'Snel');
  check(snel && fk.versions.find(v => v.band)?.name === 'Origineel', 'Nieuwe versie: a named copy; Origineel stays the band version', fk?.versions);
  check(await A.until(`return location.search==='?versie=${snel?.id}'`), 'the editor opens the new version');
  const fr = (await A.ev(req('GET', `/api/songs/${snel.id}/revisions`))).j;
  check(fr[0].kind === 'fork', 'its first revision is a fork', fr[0]);
  await A.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(SNEL)};t.dispatchEvent(new Event('input'))`);
  check(await A.until(`return (await (await fetch('/api/songs/${snel.id}')).json()).body===${JSON.stringify(SNEL)}`), 'editing saves to the version');
  check((await A.ev(req('GET', `/api/songs/${a.id}`))).j.body === BAND, 'the band version is untouched');

  // A setlist item pinned to the version.
  await A.go(`/setlijsten/${set.id}`);
  check(await A.until(`return !!document.querySelector('#lItems [data-a=ver]')`), 'the setlist offers a version per song');
  await A.ev(`const s=document.querySelector('#lItems [data-a=ver]');s.value='${snel.id}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return (await (await fetch('/api/setlists/${set.id}')).json()).items[0].version===${snel.id}`), 'the item pins Snel');
  await A.click('#lItems [data-a=play]');
  check(await A.until(`return (document.getElementById('stage').hidden?'':document.getElementById('stage').textContent).includes('dubbel zo snel')`), 'stage plays the pinned version', await stageText(A));
  await esc(A);
  // One fixed and one following arrangement, in that order. A label alone
  // is insufficient: each entry point must open the corresponding chart.
  const repeated = (await A.ev(req('POST', '/api/setlists', { name:'Twee inzetten', items:[{song:a.id,version:snel.id},{song:a.id}] }))).j;
  const day = new Date(Date.now()+3*86400000).toISOString().slice(0,10);
  const event = (await A.ev(req('POST', '/api/planner/events', {day,part:'avond',kind:'repetitie',state:'bevestigd',setlist:repeated.id}))).j;
  const setPath = `/setlijsten/${repeated.id}?event=${event.id}`, datePath = `/afspraak/${event.id}?fase=voor`;
  const pin = `/liedjes/${a.id}?versie=${snel.id}`;
  await A.ev(`const v=JSON.parse(localStorage.getItem('akkoord.songs.view')||'{}');v.edit=false;v.prev=true;localStorage.setItem('akkoord.songs.view',JSON.stringify(v))`);
  async function chart(via, index, bandFast, width) {
    const date = via === 'date', expected = index === 0 || bandFast ? 'dubbel zo snel' : 'het eerste licht';
    await A.go(date ? datePath : setPath);
    const row = date ? `#vAfspraak .afset li:nth-child(${index+1})` : `#lItems li[data-i="${index}"]`;
    const label = index === 0 || bandFast ? 'Snel' : 'Origineel';
    const ready = await A.until(date
      ? `return document.querySelector('${row} a')?.textContent.includes('${label}')`
      : `const o=document.querySelector('${row} select[data-a=ver]');return o?.value==='${index===0?snel.id:''}'&&o.selectedOptions[0].textContent.includes('${label}')`);
    check(ready, `${via} ${index+1}: ${label}, ${index===0?'fixed':'follow'} at ${width}`);
    if (!ready) return;
    if (via === 'context') {
      await A.ev(`document.querySelector('${row} .tw').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:100,clientY:120}))`);
      const opened = await A.until(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.textContent.includes('Liedje openen'));if(!b)return false;b.click();return true`);
      check(opened, 'right-click → Liedje openen');
    } else await A.click(row + (date ? ' a' : ' a.t'));
    const ok = await A.until(`const q=new URLSearchParams(location.search);
      return q.get('set')==='${repeated.id}' && q.get('event')==='${event.id}' && q.get('versie')===${index===0?JSON.stringify(String(snel.id)):'null'}
        && [...document.querySelectorAll('#vSongs.active #pages .ak-ly')].some(l=>l.offsetWidth&&l.textContent.includes('${expected}'))`);
    check(ok, `${via} ${index+1} at ${width}: actual chart contains ${expected}`, await A.ev(`return [location.href,document.querySelector('#pages')?.textContent.slice(0,160)]`));
    // W70: the set already chose this version; no "Naar de bandversie / Maak dit de bandversie" bar over it.
    if (index === 0 && !bandFast) check(await A.until(`const n=document.getElementById('verNote');return !n.querySelector('[data-vn]')&&n.textContent.includes('Snel')&&n.offsetHeight<60`), `${via} 1 at ${width}: no bandversie bar over the chart the set pinned, one line names Snel`, await A.ev(`return document.getElementById('verNote').textContent.trim().slice(0,120)`));
    if (index === 0 && !bandFast && (via === 'date' || via === 'title')) await both(A, `versions-pinned-${via}-${width}`);
  }
  await A.size(390,844);
  for (const i of [1,0]) await chart('date', i, false, 390);
  await A.size(1440,900);
  await chart('context', 0, false, 1440);
  // Start on Snel, then open the topic from the default chart. Choosing a
  // section and adding a note must still edit Snel, not the current default.
  async function topics() {
    if (await A.ev('return !!sTalk.offsetWidth')) await A.click('#sTalk'); else await songAction(A,'talk');
    await A.until(`return !!document.querySelector('#inspB [data-new=topic]')?.offsetWidth`);
  }
  await topics();
  await A.click('#inspB [data-new=topic]');
  check(await A.until(`return [...document.querySelectorAll('#inspB .tknew [name=section] option')].map(o=>o.value).join('|')==='|Aanloop'`), 'a new discussion uses the displayed sections');
  await A.type('#inspB .tknew [name=section]', 'Aanloop');
  await A.type('#inspB .tknew [name=title]', 'Korte inzet');
  await A.type('#inspB .tknew [name=text]', 'Tel twee vooraf');
  await A.click('#inspB .tknew button.pri');
  const topic = await A.until(`return (await (await fetch('/api/threads?song=${a.id}')).json()).find(x=>x.title==='Korte inzet')`);
  check(topic?.song===a.id && topic.version===snel.id && topic.section==='Aanloop', 'thread keeps root, version and section', topic);
  // W70: the topic page names the version it is about, at both widths.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go(`/overleg/onderwerpen?onderwerp=${topic.id}`);
    const chip = await A.until(`const a=[...document.querySelectorAll('.tkthread .chips a')].find(x=>x.offsetWidth&&x.getAttribute('href').startsWith('/liedjes/${a.id}?'));return a&&a.textContent.replace(/\\s+/g,' ').trim()`);
    check(chip && chip.includes('Maybe in Time') && chip.includes('Snel'), `the topic page names the version at ${w}`, chip);
    await both(A, `versions-topic-${w}`);
  }
  await A.size(1440, 900);
  await chart('title', 1, false, 1440);
  await topics();
  await A.click(`#inspB [data-open="${topic.id}"]`);
  check(await A.until(`return !!document.querySelector('#inspB .tkthread a[href*="versie=${snel.id}"]') && !!document.querySelector('#inspB [data-a=promote]')`), 'the thread links to the original arrangement');
  await A.click('#inspB [data-a=promote]');
  check(await A.until(`return document.querySelector('#inspB .rprom select')?.value==='Aanloop'`), 'promote uses sections from the thread version');
  await A.click('#inspB .rprom [data-a=doprom]');
  check(await A.until(`return (await (await fetch('/api/songs/${snel.id}')).json()).body.includes('[Aanloop]\\n> Tel twee vooraf')`), 'the note is in the pinned arrangement');
  check((await A.ev(req('GET', '/api/songs/'+a.id))).j.body===BAND, 'promoting a version note leaves the default chart untouched');

  for (const fast of [true,false]) {
    const change = await A.ev(req('PUT', `/api/songs/${a.id}/band`, {base:fast?fk.band:snel.id,version:fast?snel.id:fk.band,retire:false}));
    check(change.j?.band===(fast?snel.id:fk.band), 'switch the default without editing the set', change.status);
    for (const i of [0,1]) await chart('title', i, fast, 1440);
    await chart('context', 0, fast, 1440);
    await A.size(390,844);
    for (const i of [0,1]) await chart('date', i, fast, 390);
    await A.size(1440,900);
  }
  // W69: deleting a version a set pinned. The delete names the set first;
  // afterwards the set row, the date page and Podium say it is gone, the
  // title opens the Bandversie with that said, and a remark keeps the name.
  await A.ev(req('PATCH', `/api/songs/${a.id}/versions/${snel.id}`, {old:true}));
  const refused = await A.ev(req('DELETE', `/api/songs/${a.id}/versions/${snel.id}`));
  check(refused.status===409 && refused.j?.sets?.some(x=>x.id===repeated.id && x.name==='Twee inzetten'), 'an unconfirmed delete names the sets that pin the version', refused);
  await A.go(`/liedjes/${a.id}`);
  await A.until(`return !document.getElementById('sVer').hidden`);
  await A.click('#sVer');
  const delBtn = `#inspB [data-ver="${snel.id}"] [data-va=del]`;
  check(await A.until(`return !!document.querySelector('${delBtn}')`), 'Oude versies offers Verwijderen');
  await A.click(delBtn);
  await A.until(`return document.querySelector('${delBtn}')?.textContent.includes('Echt')`);
  await A.click(delBtn);
  const ask = await A.until(`const d=document.querySelector('dialog.dlg[open]');return d&&d.textContent.replace(/\\s+/g,' ')`);
  check(ask && ask.includes('Twee inzetten') && ask.includes('Snel'), 'the delete asks first, naming the set that plays the version', ask);
  await both(A, `versions-delete-ask-1440`);
  await A.click('dialog.dlg[open] button.pri');
  const after = await A.until(`const s=await (await fetch('/api/setlists/${repeated.id}')).json();return s.items[0].gone&&s`);
  check(after && !after.items[0].version && after.items[0].gone.id===snel.id && after.items[0].gone.name==='Snel' && after.rev>repeated.rev && !after.items[1].gone, 'the set keeps the pin as gone, named', after?.items);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go(setPath);
    const row = `#lItems li[data-i="0"]`;
    const tag = await A.until(`const t=document.querySelector('${row} .vertag.gone'),r=t?.getBoundingClientRect(),l=t?.closest('.lsub').getBoundingClientRect();return t&&t.offsetWidth&&r.right<=l.right+1&&r.bottom<=l.bottom+1&&t.textContent.trim()`);
    check(tag && tag.includes('Snel') && /verwijderd/.test(tag), `the set row says Snel is deleted at ${w}`, tag);
    await both(A, `versions-gone-row-${w}`);
    await A.click(row + ' a.t');
    const sheet = await A.until(`const n=document.getElementById('verNote');return [...document.querySelectorAll('#vSongs.active #pages .ak-ly')].some(l=>l.offsetWidth&&l.textContent.includes('het eerste licht'))&&!n.hidden&&n.offsetHeight&&n.textContent.replace(/\\s+/g,' ').trim()`);
    check(sheet && sheet.includes('Snel') && /verwijderd/.test(sheet), `the title opens the Bandversie and says Snel is deleted at ${w}`, sheet || await A.ev(`return [location.href,document.getElementById('verNote').textContent]`));
    await both(A, `versions-gone-sheet-${w}`);
    await A.go(datePath);
    const dl = await A.until(`const a=document.querySelector('#vAfspraak .afset li:nth-child(1)');return a&&/verwijderd/.test(a.textContent)&&a.textContent.replace(/\\s+/g,' ').trim()`);
    check(dl && dl.includes('Snel'), `the date page says Snel is deleted at ${w}`, dl || await A.ev(`return document.querySelector('#vAfspraak .afset')?.textContent`));
    await A.ev(`document.querySelector('#vAfspraak .afset')?.scrollIntoView({block:'center'})`);
    await both(A, `versions-gone-date-${w}`);
    const remark = await A.ev(`return (await (await fetch('/api/threads?song=${a.id}')).json()).find(x=>x.id===${topic.id})`);
    check(remark?.version_name==='Snel' && remark.version_gone, 'the remark keeps the version name, marked gone', remark && {v:remark.version, n:remark.version_name, g:remark.version_gone});
    await A.go(`/overleg/onderwerpen?onderwerp=${topic.id}`);
    const chip = await A.until(`const a=[...document.querySelectorAll('.tkthread .chips a')].find(x=>x.offsetWidth&&x.getAttribute('href').startsWith('/liedjes/${a.id}'));return a&&/verwijderd/.test(a.textContent)&&a.textContent.replace(/\\s+/g,' ').trim()`);
    check(chip && chip.includes('Snel'), `the topic page keeps Snel, marked deleted, at ${w}`, chip);
  }
  await A.size(1440, 900);
  await A.go(setPath);
  await A.until(`return !!document.querySelector('#lItems li[data-i="0"] [data-a=play]')`);
  await A.click('#lItems li[data-i="0"] [data-a=play]');
  const stage = await A.until(`const t=document.getElementById('stage').hidden?'':document.getElementById('stage').textContent;return t.includes('het eerste licht')&&/verwijderd/.test(t)&&t`);
  check(stage && stage.includes('Snel'), 'Podium plays the Bandversie and says Snel is deleted', (await stageText(A)).slice(0, 200));
  await both(A, `versions-gone-podium-1440`);
  await esc(A);
  await A.go(pin);
  check(await A.until(`return !!document.querySelector('#vGone.active[data-kind=song]') && !document.querySelector('#vSongs.active') && location.search==='?versie=${snel.id}'`), 'an old version link never opens a different chart');
  // Pick again: the row's version choice clears the mark.
  await A.go(setPath);
  await A.until(`return !!document.querySelector('#lItems li[data-i="0"] select[data-a=ver]')`);
  await A.ev(`const s=document.querySelector('#lItems li[data-i="0"] select[data-a=ver]');s.value='${fk.band}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const picked = await A.until(`const s=await (await fetch('/api/setlists/${repeated.id}')).json();return !s.items[0].gone&&s.items[0].version===${fk.band}&&s`);
  check(picked, 'choosing a version in the row clears the gone mark');
  finish();
} catch (e) { finish(e) }
