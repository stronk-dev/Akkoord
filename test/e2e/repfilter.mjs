// Browser test of the repertoire filters and band labels (E87; UX §4 Liedjes,
// "Filters and labels"). A coverband with 300 songs. Sanne, at rehearsal
// on her phone (390), asks "hebben we iets up-tempo in E dat de vloer
// vult?": Liedjes → Filters → E → Snel → vloervuller → Toon. Tempo and
// length come from the song text, labels are the band's words, none of it
// makes a revision. The filters stay on her device after a reload; Bas, on
// his laptop (1440), has his own list and filters the same in a panel the
// list updates behind. A tempo range, an empty result with Wis filters,
// search on a label, a label set from the row menu, many songs labelled at
// once in Labels beheren, a rename, and the panel in en, de and fr.
// SHOTS=<dir>: screenshots at 390 and 1440.
// usage: node test/e2e/repfilter.mjs <baseURL> <invite1> <invite2>
import { readFileSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const cat = l => JSON.parse(readFileSync(new URL(`../../web/i18n/${l}.json`, import.meta.url), 'utf8'));
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`);

// The fixture: 300 songs; every tenth without a tempo, every seventh without a length.
const KEYS = ['C', 'G', 'D', 'A', 'E', 'B', 'F', 'Bb', 'Am', 'Em', 'Dm', 'F#m'];
const N = 300;
const fx = Array.from({ length: N }, (_, i) => ({
  title: `Lied ${String(i).padStart(3, '0')}`, key: KEYS[i % 12],
  tempo: i % 10 === 0 ? 0 : 60 + (i * 13) % 100,
  duration: i % 7 === 0 ? 0 : 150 + (i * 17) % 240,
  tags: [...((i * 7) % 10 < 4 ? ['vloervuller'] : []), ...(i % 5 === 1 ? ['rustig'] : [])],
}));
const body = s => `Title: ${s.title}\nArtist: De Kermisband\nKey: ${s.key}\n${s.tempo ? `Tempo: ${s.tempo}\n` : ''}${s.duration ? `Duur: ${Math.floor(s.duration / 60)}:${String(s.duration % 60).padStart(2, '0')}\n` : ''}\n[Couplet]\n${s.key}\nla la\n`;
const titles = pred => fx.filter(pred).map(s => s.title).sort();
const rows = p => p.ev(`return [...document.querySelectorAll('#sList button[data-k^="b"] b')].map(b=>b.firstChild.textContent.trim()).sort()`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function shot(p, name) {
  if (!SHOTS) return;
  await sleep(250);
  await p.shot(`${SHOTS}/repfilter-${name}.png`);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Sanne'); await B.join(INV2, 'Bas');

  // ---- the band's 300 songs and its labels (set up through the API, as an import would) ----
  const ids = [];
  for (let i = 0; i < N; i += 20) {
    const got = await A.ev(`return Promise.all(${JSON.stringify(fx.slice(i, i + 20).map(body))}.map(b=>fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:b})}).then(r=>r.json()).then(j=>j.id)))`);
    ids.push(...got);
  }
  check(ids.length === N && ids.every(Boolean), 'setup: 300 songs', ids.length);
  const revs = Object.fromEntries(((await call(A, 'GET', '/api/songs?all=1')).j ?? []).map(s => [s.id, s.rev]));
  const vloer = await call(A, 'POST', '/api/songs/tags', { tag: 'vloervuller', add: ids.filter((_, i) => fx[i].tags.includes('vloervuller')) });
  const nVloer = fx.filter(s => s.tags.includes('vloervuller')).length;
  check(vloer.status === 204, `setup: vloervuller on ${nVloer} songs in one call`, vloer);
  const rustig = await call(A, 'POST', '/api/songs/tags', { tag: 'rustig', add: ids.filter((_, i) => fx[i].tags.includes('rustig')) });
  check(rustig.status === 204, 'setup: rustig on 60 songs in one call', rustig);
  const list = (await call(A, 'GET', '/api/songs?all=1')).j ?? [];
  const serverVloer = async p => ((await call(p, 'GET', '/api/songs?all=1')).j ?? []).filter(s => s.tags?.includes('vloervuller')).map(s => s.title);
  check((await serverVloer(A)).length === nVloer, `setup: the server has ${nVloer} vloervuller songs`, (await serverVloer(A)).length);
  check(list.length === N && list.every(s => s.rev === revs[s.id]), 'labels make no revision');
  const s128 = list.find(s => s.title === fx[4].title);
  check(s128?.tempo === fx[4].tempo && s128?.duration === fx[4].duration && same(s128?.tags ?? [], fx[4].tags),
    'the list carries tempo, length and labels', s128);

  // ---- Sanne, phone, rehearsal: up-tempo in E that fills the floor ----
  await A.size(390, 844);
  await A.go('/liedjes');
  await A.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${N}`, 15000);
  check(await A.until(`const b=document.querySelector('#sFilter [data-ff]');return b&&b.checkVisibility()`), '390: one Filters button in the filter row');
  check(await A.ev(`return !!document.querySelector('#sList .sl-tags')`), 'rows show their labels');
  check(await A.ev(`return [...document.querySelectorAll('#sList button[data-k^="b"] .small')].some(s=>/\\b${fx[4].tempo} bpm\\b/.test(s.textContent))`), 'rows show the tempo next to the key');
  await A.click('#sFilter [data-ff]');
  check(await A.until(`const p=document.getElementById('sfPanel');return p&&!p.hidden&&p.checkVisibility()`), '390: the filter panel opens');
  check(await A.ev(`return !document.getElementById('sfPanel').classList.contains('sfPop')`), '390: the panel sits in the list, not over it');
  check(await A.ev(`return [...document.querySelectorAll('#sfPanel [data-fk]')].map(b=>b.dataset.fk).join()`) === 'C,D,Dm,E,Em,F,F#m,G,A,Am,Bb,B',
    'key chips in pitch order, only keys the repertoire has', await A.ev(`return [...document.querySelectorAll('#sfPanel [data-fk]')].map(b=>b.dataset.fk).join()`));
  await shot(A, 'panel-390');
  await A.click('#sfPanel [data-fk="E"]');
  await A.click('#sfPanel [data-ft="fast"]');
  await A.click('#sfPanel [data-fg="vloervuller"]');
  const want1 = titles(s => s.key === 'E' && s.tempo >= 120 && s.tags.includes('vloervuller'));
  check(want1.length > 0, 'fixture: some up-tempo floor-fillers in E', want1.length);
  check(await A.until(`return document.querySelector('#sfPanel [data-fa=show]')?.textContent.includes('${want1.length}')`), `the panel says how many: ${want1.length}`, await A.ev(`return document.querySelector('#sfPanel [data-fa=show]')?.textContent`));
  check(await A.ev(`return /zonder tempo/.test(document.getElementById('sfPanel').textContent)`), 'rule 7: songs without a tempo are said, not guessed');
  await A.click('#sfPanel [data-fa=show]');
  check(await A.until(`return document.getElementById('sfPanel').hidden`), 'Toon closes the panel');
  check(same(await rows(A), want1), 'key, label and tempo filter the 300 songs in one step', { got: await rows(A), want1 });
  check(await A.ev(`const a=document.getElementById('sfActive');return a&&!a.hidden&&a.querySelectorAll('[data-fx]').length===3&&!!a.querySelector('[data-fa=clear]')`), 'the active filters stay above the list with Wis filters');
  check(await A.ev(`return /3/.test(document.querySelector('#sFilter [data-ff]').textContent)`), 'the Filters button shows how many are on');
  await shot(A, 'result-390');

  // The filters are hers, on this device: a reload keeps them.
  await A.go('/liedjes');
  check(await A.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${want1.length}`, 15000), 'a reload keeps the filters on this device');

  // One chip off: × on the label.
  await A.click('#sfActive [data-fx="g:vloervuller"]');
  const want2 = titles(s => s.key === 'E' && s.tempo >= 120);
  check(await A.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${want2.length}`), 'one × takes one filter off', want2.length);

  // A tempo range instead of the preset.
  await A.click('#sFilter [data-ff]');
  await A.click('#sfPanel [data-ft="fast"]');
  await A.type('#sfBpmMin', '100'); await A.type('#sfBpmMax', '130');
  const want3 = titles(s => s.key === 'E' && s.tempo >= 100 && s.tempo <= 130);
  check(await A.until(`return document.querySelector('#sfPanel [data-fa=show]')?.textContent.includes('${want3.length}')`), 'a tempo range from 100 to 130 bpm', want3.length);
  await A.click('#sfPanel [data-fa=show]');
  check(same(await rows(A), want3), 'the list follows the range');

  // An empty result is never a puzzle: it says so and offers Wis filters.
  await A.click('#sFilter [data-ff]');
  await A.click('#sfPanel [data-fl="long"]');
  await A.click('#sfPanel [data-fg="rustig"]');
  await A.type('#sfBpmMin', '150');
  await A.click('#sfPanel [data-fa=show]');
  const none = titles(s => s.key === 'E' && s.tempo >= 150 && s.tempo <= 130);
  check(none.length === 0 && await A.until(`return document.querySelector('#sList .sfEmpty')?.textContent.includes('Geen liedjes met deze filters')`), 'an empty result says why');
  await shot(A, 'empty-390');
  await A.click('#sList .sfEmpty [data-fa=clear]');
  check(await A.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${N}`), 'Wis filters brings back all 300');
  check(await A.ev(`return document.getElementById('sfActive').hidden`), 'no active line without filters');

  // Search finds a label too.
  await A.type('#sFind', 'vloer');
  check(await A.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${titles(s => s.tags.includes('vloervuller')).length}`), 'search on "vloer" finds the vloervuller songs');
  await A.type('#sFind', '');

  // A label from the row menu: typed once, saved for the band, no revision.
  { const now = await serverVloer(A); check(now.length === nVloer, 'before the labels dialog: every vloervuller song', { n: now.length, missing: titles(x => x.tags.includes('vloervuller')).filter(t => !now.includes(t)) }) }
  const first = ids[1];
  await A.until(`return !!document.querySelector('[data-song-menu="${first}"]')`);
  await A.click(`[data-song-menu="${first}"]`);
  check(await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(b=>/^Labels/.test(b.textContent.trim()))`), 'the row menu has Labels');
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(b=>/^Labels/.test(b.textContent.trim())).click()`);
  check(await A.until(`return !!document.querySelector('#tagDlg #tagNew')`), 'the labels of one song open');
  await A.type('#tagNew', 'Eerste dans');
  await A.ev(`document.getElementById('tagNew').form.requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/songs?all=1')).json()).find(s=>s.id===${first})?.tags?.includes('Eerste dans')`), 'a new label is saved for the band at once');
  check(await A.until(`return /Opgeslagen voor de band/.test(document.getElementById('tagDlg')?.textContent||'')`), 'the dialog says it is saved for the band');
  await A.click('#tagDlg [data-tg="rustig"]');
  check(await A.until(`return !(await (await fetch('/api/songs?all=1')).json()).find(s=>s.id===${first})?.tags?.includes('rustig')`), 'a tap takes a label off');
  check((await call(A, 'GET', '/api/songs?all=1')).j.find(s => s.id === first).rev === revs[first], 'still no revision');
  await shot(A, 'labels-390');
  await A.ev(`document.querySelector('#tagDlg .ovClose')?.click()`);

  // ---- Bas, laptop: his own list; the panel sits beside the list and the list follows each tap ----
  await B.size(1440, 1000);
  await B.go('/liedjes');
  check(await B.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${N}`, 15000), "1440: Sanne's filters are not Bas's");
  await B.click('#sFilter [data-ff]');
  await B.until(`return !document.getElementById('sfPanel').hidden`);
  await B.click('#sfPanel [data-fk="E"]');
  check(await B.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${titles(s => s.key === 'E').length}`), '1440: the list follows the first tap, panel still open');
  await B.click('#sfPanel [data-ft="fast"]');
  await B.click('#sfPanel [data-fg="vloervuller"]');
  check(await B.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===${want1.length}`) && same(await rows(B), want1), '1440: up-tempo floor-fillers in E in one step');
  check(await B.ev(`return !document.getElementById('sfPanel').hidden`), '1440: the panel stays open beside the list');
  const beside = await B.ev(`const p=document.getElementById('sfPanel').getBoundingClientRect(),l=document.getElementById('sList').getBoundingClientRect(),r=document.querySelector('#sList button[data-k^="b"]').getBoundingClientRect();
    return {pop:document.getElementById('sfPanel').classList.contains('sfPop'),apart:p.left>=l.right-1,rowInView:r.top>=0&&r.bottom<=innerHeight,right:p.right<=innerWidth}`);
  check(beside.pop && beside.apart && beside.rowInView && beside.right, '1440: the panel floats beside the list column and the first result stays in view', beside);
  await shot(B, 'panel-1440');

  // Labels beheren: a new label for many songs at once, then renamed.
  { const now = await serverVloer(B); check(now.length === nVloer, 'still every vloervuller song on the server', { n: now.length, missing: titles(x => x.tags.includes('vloervuller')).filter(t => !now.includes(t)) }) }
  await B.click('#sfPanel [data-fa=manage]');
  check(await B.until(`return !!document.querySelector('#tagMgr #tagMgrNew')`), 'Labels beheren opens');
  check(await B.ev(`return /vloervuller/.test(document.querySelector('#tagMgr [data-tm="vloervuller"]')?.textContent||'')&&(document.querySelector('#tagMgr [data-tm="vloervuller"]')?.textContent||'').includes('${nVloer} liedjes')`), 'each label with its count', await B.ev(`return document.getElementById('tagMgr')?.innerText.slice(0,300)`));
  await B.type('#tagMgrNew', 'jaren 80');
  await B.ev(`document.getElementById('tagMgrNew').form.requestSubmit()`);
  check(await B.until(`return !!document.querySelector('#tagMgr #tagFind')`), 'a new label opens its song checklist');
  await B.type('#tagFind', 'Lied 01');
  check(await B.until(`return document.querySelectorAll('#tagMgr [data-id]:not([hidden])').length===10`), 'search narrows the checklist');
  await B.ev(`for (const c of [...document.querySelectorAll('#tagMgr [data-id]:not([hidden]) input[type=checkbox]')].slice(0,4)) c.click()`);
  check(await B.until(`return (await (await fetch('/api/songs?all=1')).json()).filter(s=>s.tags?.includes('jaren 80')).length===4`), 'four ticks: four songs carry jaren 80');
  await shot(B, 'manage-1440');
  await B.ev(`document.querySelector('#tagMgr [data-ta=rename]').click()`);
  await B.until(`return !!document.getElementById('tagRename')`);
  await B.type('#tagRename', 'Jaren tachtig');
  await B.ev(`document.getElementById('tagRename').form.requestSubmit()`);
  check(await B.until(`return (await (await fetch('/api/songs?all=1')).json()).filter(s=>s.tags?.includes('Jaren tachtig')).length===4`), 'a rename changes every song');
  await B.ev(`document.querySelector('#tagMgr .ovClose')?.click()`);
  check(await A.until(`return !!document.querySelector('#sList .sl-tags')&&[...document.querySelectorAll('#sList .sl-tags')].some(t=>t.textContent.includes('Jaren tachtig'))`, 9000), "Sanne's list shows the renamed label live");

  // The status chip still combines with the filters (Klaar AND the panel).
  const hit = fx.findIndex(s => s.key === 'E' && s.tempo >= 120 && s.tags.includes('vloervuller'));
  await call(B, 'PATCH', `/api/songs/${ids[hit]}`, { status: 'klaar' });
  await call(B, 'PATCH', `/api/songs/${ids[0]}`, { status: 'klaar' });
  await B.ev(`document.querySelector('#sFilter [data-f="klaar"]').click()`);
  check(await B.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length===1`) && same(await rows(B), [fx[hit].title]), 'status and filters combine: one Klaar song passes');
  await B.ev(`document.querySelector('#sFilter [data-f=""]').click()`);

  // ---- the panel in English, German and French ----
  for (const lang of ['en', 'de', 'fr']) {
    const c = cat(lang);
    await B.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.settings')||'{}'),lang:'${lang}'}))`);
    await B.go('/liedjes');
    await B.until(`return document.documentElement.lang==='${lang}'`, 9000);
    if (await B.ev(`return document.getElementById('sfPanel')?.hidden!==false`)) await B.click('#sFilter [data-ff]');
    const txt = await B.until(`const p=document.getElementById('sfPanel');return p&&!p.hidden&&p.textContent`);
    check(txt && txt.includes(c['songfilter.key']) && txt.includes(c['songfilter.tempo']) && txt.includes(c['songfilter.labels']) && txt.includes(c['songfilter.clear']), `${lang}: the panel speaks ${lang}`, txt?.slice(0, 200));
  }
  await B.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.settings')||'{}'),lang:'nl'}))`);
  finish();
} catch (e) { finish(e) }
