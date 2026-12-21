// Browser test of song versions (DESIGN §4b, versions and forks,
// 16 Dec): two copies of Maybe in Time in the list get a merge
// suggestion; the preview counts what moves; the merge moves a take and a
// thread and tags them; the switcher shows two versions; an old link opens its
// version; Maak dit de bandversie changes what a setlist puts on stage (Podium,
// Meespelen) and its undo puts it back; undo of the merge splits the songs
// exactly; Nieuwe versie from the editor; a setlist item pinned to a version.
// usage: node test/e2e/versions.mjs <baseURL> <invite> [screenshot dir]  (or E2E_SHOTS=dir)
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);

const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}})()`;
const BAND = 'Title: Maybe in Time\nArtist: Rose Merrie\nKey: G\n\n[Couplet]\nG        D\nhet eerste licht op straat\nEm       C\nwe lopen langzaam door\n';
const ACOU = 'Title: Maybe in time\nArtist: Rose Merrie\nKey: Am\n\n[Couplet]\nAm       F\nzacht gespeeld bij kaarslicht\nC        G\nwe lopen langzaam door\n';
const SNEL = BAND.replace('het eerste licht op straat', 'dubbel zo snel vanavond');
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
  await A.click('#sVer');
  await A.until(`return !!document.querySelector('#inspB [data-va=split]')`);
  await A.click('#inspB [data-va=split]');
  check(await A.until(`return (await (await fetch('/api/songs')).json()).length===2`), 'undo splits it back into two songs');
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
  finish();
} catch (e) { finish(e) }
