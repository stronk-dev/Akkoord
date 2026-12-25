// Browser test of Aanvullen (AANVULLEN.md §3 J3, §5.2, A2 and A4): the icon in
// the text editor's toolbar (badge, tooltip, always visible at 390) opens one
// proposal for the whole song in place of the text; bars on chord-only rows
// only, a Nakijken row marked "?" and not taken, Overnemen and Laten per
// change, filter chips, Volgende, Alleen een deel. Terug saves nothing; Selectie
// opslaan saves one labelled revision with one undo; a stale base keeps the
// proposal and starts again on the newest version. Bars without audio come
// from Tempo and the line times, or are counted (all Nakijken). The journey
// J3: Bewerken, the Aanvullen icon, Selectie opslaan. Fictional songs only.
// Sources (A8, A9): a song without chords offers Akkoorden erbij (the server's
// catalogue, faked here, or a pasted chart), a chord-only song offers Tekst
// erbij (LRCLIB, faked, or pasted words); preview first, capo shapes one tap,
// Bron per section, a doubtful chart all Nakijken, the group "Maatstrepen
// boven zang weg", Aanpassen in place; no request carries the words.
// usage: node test/e2e/aanvullen.mjs <baseURL> <invite>
import { tapEditorLine } from './editor-ui.mjs';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);

// Sung lines with chords, an intro and a solo as plain chord rows, Tempo and line times (testdata/bars/zangtijden).
const SONG = [
  'Title: Stoeplied', 'Artist: De Testband', 'Tempo: 92', 'Duration: 0:43', 'Line times: 11.11 16.33',
  'Word times: 1fvhx7y:5020:0@0:2@330:7@980:9@1630:13@2280:15@2930:20@3590:22@4240 22cutk:5010:0@0:2@330:5@980:7@1630:15@2280:17@2930:19@3590',
  '', '[Intro @0:01]', 'Am7 Dmaj7 Am7 E7sus4', '', '[Couplet 1]', 'Am7               Dmaj7', 'De stoep is warm, de lucht is grijs',
  '   Am7             E7sus4', 'ik tel de druppels op de ruit', '', '[Solo @0:21.9]', 'Am7 Dmaj7 Am7 E7sus4 Am7 Dmaj7 E7sus4', ''].join('\n');
// No times at all: counted bars, every one Nakijken.
const COUNTED = 'Title: Telliedje\nTempo: 120\nTime: 4/4\n\n[Intro]\nC G Am F\n\n[Couplet]\nC G\nwe tellen tot vier\n';
const INTRO = '| Am7 | Dmaj7 | Am7 | E7sus4 |';
const SOLO = '| Am7 | Dmaj7 | Am7 | E7sus4 | Am7 | Dmaj7 | E7sus4 | % |';

const p = await page(base);
const shots = process.env.E2E_SHOTS;
const shot = async n => { if (shots) await p.shot(shots + '/aanvullen-' + n + '.png') };
const api = (method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const make = async body => (await api('POST', '/api/songs', { body })).j.id;
const doc = async id => (await api('GET', `/api/songs/${id}`)).j;
const revs = async id => (await api('GET', `/api/songs/${id}/revisions`)).j;
const src = () => p.ev(`return document.getElementById('src').value`);
const blocks = () => p.ev(`return [...document.querySelectorAll('#fillPane .fch')].map(b=>({id:b.dataset.id,on:b.classList.contains('on'),level:[...b.classList].find(c=>c.startsWith('lv-')),q:b.matches('.fpair.lv-Nakijken')||!!b.querySelector('.fq'),qb:b.querySelectorAll('.fqb').length,dim:b.classList.contains('dim')}))`);
const tapIn = (id, which) => p.click(`#fillPane [data-id="${id}"] [data-${which}]`);
// The sung lines and the chord line above each.
// A whole row of the text (the solo's bars start like the intro's).
const row = (t, r) => t.split('\n').includes(r);
const sung = t => { const L = t.split('\n'); return L.flatMap((l, i) => /\b[a-z]{4,}\b/.test(l) && !/^\w[\w ]*:/.test(l) && !/^\[/.test(l) ? [L[i - 1], l] : []) };

async function openSong(id) {
  await p.go('/liedjes/' + id);
  await p.until(`return !!document.getElementById('src') && document.querySelectorAll('#pages .ak-c').length>0`, 8000);
}
// J3 step 1: Bewerken.
async function bewerken() {
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
  return p.until(`return document.getElementById('edFill')?.offsetWidth>0`, 4000);
}

try {
  await p.join(invite, 'Mila');
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(250);
    // A title per width, so the second song is not offered as a version of the first.
    const S = SONG.replace('Title: Stoeplied', `Title: Stoeplied ${w}`);
    const id = await make(S);
    await openSong(id);

    // ---- the entry: Bewerken, then the icon in the editor toolbar ----
    check(await bewerken(), 'Bewerken shows the Aanvullen icon in the editor toolbar at ' + w);
    const btn = await p.ev(`const b=document.getElementById('edFill'),r=b.getBoundingClientRect(),t=document.getElementById('edTools').getBoundingClientRect();
      return {label:b.getAttribute('aria-label'),tip:b.dataset.tip,icon:!!b.querySelector('svg'),inBar:r.top>=t.top-1&&r.bottom<=t.bottom+1,more:document.getElementById('edMore').getAttribute('aria-expanded')}`);
    check(btn.label.startsWith('Aanvullen: ontbrekende akkoorden, maatstrepen, tekst of timing laten inschatten') && btn.tip.includes('niets bewaard tot je de selectie opslaat') && btn.icon, 'icon with tooltip and label at ' + w, btn);
    check(btn.inBar && btn.more !== 'true', 'the icon is visible without opening the toolbar\'s Meer at ' + w, btn);
    check(await p.until(`return document.getElementById('edFillN').textContent==='5' && !document.getElementById('edFillN').hidden`, 4000), 'the badge includes the two optional chord rows above lyrics (5) at ' + w, await p.text('#edFillN'));
    const n0 = (await revs(id)).length;

    // ---- J3 step 2: the proposal ----
    await p.click('#edFill');
    check(await p.until(`return !!document.querySelector('#fillPane .fch') && !document.getElementById('tryBar').hidden`), 'the proposal opens in the editor with the Proberen bar at ' + w);
    check((await p.text('#tryApply')) === 'Selectie opslaan (1)', 'only the one preselected change will be saved', await p.text('#tryApply'));
    check(await p.ev(`return getComputedStyle(document.querySelector('#textPane .edwrap')).display==='none' && document.getElementById('edFill').getAttribute('aria-pressed')==='true'`), 'the review takes the place of the text field');
    let b = await blocks();
    check(b.length === 3 && b.map(x => x.id).join(' ') === 'field:time bars:8 bars:17', 'one change per chord-only row plus Time:', b);
    check(b[1].on && b[1].level === 'lv-Waarschijnlijk' && !b[1].q, 'the timed intro is taken by default', b[1]);
    check(!b[2].on && b[2].q && b[2].qb === 8 && b[0].q && !b[0].on, 'Nakijken rows carry a "?", dashed bars, and are not taken', [b[0], b[2]]);
    const plan = await p.text('#fillPane .fplan');
    check(plan.includes('Gebruikt: Tempo · regeltijden') && plan.includes('4/4'), 'the plan line says what was used', plan);
    check(await p.ev(`return document.querySelector('#fillPane .fch[data-id="bars:8"] del').textContent==='Am7 Dmaj7 Am7 E7sus4' && document.querySelector('#fillPane .fch[data-id="bars:8"] ins').textContent==='${INTRO}'`), 'old struck through, new inline');
    let t = await src();
    check(row(t, INTRO) && t.includes('Am7 Dmaj7 Am7 E7sus4 Am7 Dmaj7 E7sus4') && !t.includes('Time:'), 'the sheet shows the song as it would be saved');
    check(JSON.stringify(sung(t)) === JSON.stringify(sung(S)), 'sung lines are untouched');
    const fit = await p.ev(`const f=document.getElementById('fillPane');return {page:document.scrollingElement.scrollWidth<=innerWidth+1,pane:f.scrollWidth<=f.clientWidth+1}`);
    check(fit.page && fit.pane, 'no sideways scroll at ' + w, fit);
    await shot('proposal-' + w);
    check((await revs(id)).length === n0, 'opening the proposal saves nothing');

    if (w === 1440) {
      // Filter chips and Volgende: Nakijken first.
      await p.click('#fillPane [data-ff=check]');
      b = await blocks();
      check(b[1].dim && !b[0].dim && !b[2].dim, 'the Nakijken chip dims the other changes', b);
      await p.click('#fillPane [data-nav="1"]');
      check(await p.until(`return document.activeElement?.closest('.fch')?.dataset.id==='field:time'`, 2000), 'Volgende goes to the first change to check');
      await p.click('#fillPane [data-ff=all]');
      // Overnemen and Laten per change; the sheet follows.
      await tapIn('bars:17', 'take'); await tapIn('bars:8', 'leave');
      t = await src();
      check(row(t, SOLO) && !row(t, INTRO), 'Overnemen and Laten change the sheet at once');
      check((await p.text('#fSum')).includes('1 van 3 gekozen'), 'the summary counts what is taken', await p.text('#fSum'));
      // A heading on the preview narrows the existing proposal, keeping the decision in that section.
      await p.ev(`[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith('Solo')).click()`);
      check(await p.until(`return document.getElementById('fScope').value==='s2'
        && !document.querySelector('#secBar:not([hidden])')`), 'a sheet heading picks the section in Aanvullen');
      b = await blocks();
      check(b.some(x => x.id==='bars:17' && x.on), 'the accepted Solo change survives narrowing the scope', b);
      await p.type('#fScope', '');
      await p.type('#fScope', 's2');
      b = await blocks();
      check(b.map(x => x.id).join(' ') === 'field:time bars:17', 'Alleen een deel: only the Solo and the field', b);
      await p.type('#fScope', '');
      check((await blocks()).length === 3, 'back to the whole song');
      // Terug: nothing saved, the text is back.
      await p.click('#tryBack');
      check(await p.until(`return !document.getElementById('fillPane') && document.getElementById('tryBar').hidden`), 'Terug closes the proposal');
      check((await src()) === S && (await revs(id)).length === n0, 'Terug saves nothing and gives the text back');
      // Section editing and the fill tool have distinct homes.
      await tapEditorLine(p,'[Solo');
      check(await p.until(`const b=document.querySelector('#secBar:not([hidden])');return b?.querySelector('.sb-nm')?.textContent.startsWith('Solo')&&!b.textContent.includes('Aanvullen')`),'the section editor leaves Aanvullen in the toolbar');
      await p.click('#secBar [data-sb=x]');
      await p.click('#edFill');
      await p.until(`return !!document.querySelector('#fillPane .fch')`);
    }

    // ---- J3 step 3: Selectie opslaan ----
    if (w === 390) {
      await p.click('#fillPane [data-scope-section="2"]');
      check(await p.until(`return document.getElementById('fScope').value==='s2'`)
        && (await blocks()).map(x=>x.id).join(' ')==='field:time bars:17',
        'at 390 the review heading narrows to the Solo without needing the sheet');
      await p.type('#fScope', '');
      await tapIn('bars:17', 'take');
    }
    await p.click('#tryApply');
    check(await p.until(`return !document.getElementById('fillPane') && document.getElementById('tryBar').hidden`, 6000), 'Selectie opslaan closes the proposal at ' + w);
    const d = await doc(id), rl = await revs(id);
    const want = w === 390 ? 'Aangevuld: maatstrepen · Intro, Solo' : 'Aangevuld: maatstrepen · Intro';
    check(row(d.body, INTRO) && (w === 390) === row(d.body, SOLO) && !d.body.includes('Time:'), 'saved: taken rows written, Nakijken rows left unless taken at ' + w, d.body);
    check(rl.length === n0 + 1 && rl.some(r => r.label === want), 'one labelled revision at ' + w, rl.map(r => r.label));
    check(JSON.stringify(sung(d.body)) === JSON.stringify(sung(S)), 'no bar line on a sung line or the chord line above it');
    await shot('saved-' + w);
    // Undo: one step back, as a new revision.
    check(await p.until(`return !!document.querySelector('#toast:not([hidden]) .undo')`, 3000), 'an undo toast follows');
    await p.click('#toast .undo');
    check(await p.until(`return (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(S)}`, 6000), 'undo takes the whole step back at ' + w);
    check((await revs(id)).some(r => r.label === 'Ongedaan: ' + want), 'undo is a revision too');
  }

  // ---- a stale base keeps the proposal ----
  await p.size(1440, 900); await sleep(200);
  const sid = await make(SONG.replace('Title: Stoeplied', 'Title: Stoeplied wissel'));
  await openSong(sid);
  await bewerken();
  await p.click('#edFill');
  await p.until(`return !!document.querySelector('#fillPane .fch')`);
  const cur = await doc(sid);
  const other = SONG.replace('Title: Stoeplied', 'Title: Stoeplied (live)');
  check((await api('PUT', `/api/songs/${sid}`, { body: other, base: cur.rev, kind: 'text', label: '' })).status === 200, 'someone else saves meanwhile');
  await p.click('#tryApply');
  check(await p.until(`return !!document.querySelector('#fillPane .fstale [data-retry]')`, 5000), 'a stale base says so and keeps the proposal');
  check((await doc(sid)).body === other, 'nothing was overwritten');
  await shot('stale-1440');
  await p.click('#fillPane [data-retry]');
  check(await p.until(`return !!document.querySelector('#fillPane .fch') && document.getElementById('src').value.includes('Stoeplied (live)')`, 5000), 'Opnieuw: the proposal on the newest version');
  await p.click('#tryApply');
  check(await p.until(`const b=(await (await fetch('/api/songs/${sid}')).json()).body;return b.includes('Stoeplied (live)')&&b.includes(${JSON.stringify(INTRO)})`, 6000), 'and it saves on top of their change');

  // ---- counted bars without any times: all Nakijken, nothing taken silently ----
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(200);
    const cid = await make(COUNTED.replace('Telliedje', `Telliedje ${w}`));
    await openSong(cid);
    await bewerken();
    await p.click('#edFill');
    await p.until(`return !!document.querySelector('#fillPane .fch')`);
    const cb = await blocks();
    check(cb.length === 1 && cb[0].q && !cb[0].on, 'counted bars are one Nakijken change, not taken at ' + w, cb);
    check((await p.text('#fillPane .fplan')).includes('Zonder tijden geteld'), 'the plan line says the bars are counted');
    await shot('counted-' + w);
    check(await p.ev(`return document.getElementById('tryApply').disabled && document.getElementById('tryApply').textContent==='Selectie opslaan (0)'`), 'save stays disabled until a change is selected');
    await tapIn(cb[0].id, 'take');
    await p.click('#tryApply');
    check(await p.until(`return (await (await fetch('/api/songs/${cid}')).json()).body.includes('| C | G | Am | F |')`, 6000), 'a counted row is written once taken at ' + w);
  }

  // Existing bars in the intro, all other chords over words. A sequence
  // match is evidence for review, never a request to save the whole song.
  for (const [w,h] of [[1440,900],[390,844]]) {
    await p.size(w,h);
    const verse = ['Am           F', 'Onder aan de kade', '   Dm          E', 'de lampen gaan uit'];
    const chart = [`Title: Oever ${w}`, 'Time: 4/4', '', '[Intro]', '| Am | F | Dm | E |', '',
      '[Couplet]', ...verse, ...verse, '', '[Slot]', 'F', 'Tot morgen', ''].join('\n');
    const id = await make(chart);
    await openSong(id);
    await bewerken();
    const before = (await revs(id)).length;
    await p.click('#edFill');
    check(await p.until(`return !!document.querySelector('#fillPane [data-pattern]')`), 'the repeated intro is offered above the words at '+w);
    const initial = await blocks();
    check(initial.length===5 && initial.every(c=>c.q&&!c.on) && await src()===chart,'all paired changes start unchecked',initial);
    await p.click('#fillPane [data-pattern]');
    check((await p.text('#tryApply'))==='Selectie opslaan (4)' && (await src()).includes('[Slot]\nF\n'), 'selecting the pattern leaves the last chord alone');
    check(await p.ev(`const f=document.querySelector('#fillPane .fpair .fpick');return f?.getAttribute('aria-checked')==='true' && f.textContent.includes('Onder aan de kade') && !document.querySelector('#fillPane .fchips')`), 'the checked chord and its words stay together without duplicate filters');
    const first = initial[0].id;
    await tapIn(first,'leave');
    check((await p.text('#tryApply'))==='Selectie opslaan (3)' && (await revs(id)).length===before, 'individual choices refine the preview before saving');
    await tapIn(first,'adjust');
    check(await p.ev(`return document.getElementById('tryApply').disabled`),'unfinished typing cannot be saved accidentally');
    await p.click('#fillPane [data-edit-cancel]');
    const preview = await src();
    check(preview.split('\n').filter(l=>l.includes('|')).length===4 && preview.includes(verse[0]), 'the preview has the intro and three chosen edits');
    check(await p.ev(`const f=document.getElementById('fillPane'),b=document.getElementById('tryApply').getBoundingClientRect();return b.width>0 && b.right<=innerWidth+1 && b.bottom<=innerHeight+1 && f.scrollWidth<=f.clientWidth+1`), 'save remains visible with no pane overflow at '+w);
    await shot('pattern-'+w);
    await p.click('#tryApply');
    check(await p.until(`return !document.getElementById('fillPane')`,6000) && (await doc(id)).body===preview && (await revs(id)).length===before+1, 'saving commits exactly the reviewed selection in one revision');
  }

  // ---------- sources: Akkoorden erbij and Tekst erbij (A8, A9) ----------
  // A tap that names what is missing when its target is not there.
  const tapOn = async sel => { const ok = await p.until(`return !!document.querySelector(${JSON.stringify(sel)})`, 3000); check(!!ok, 'on screen: ' + sel); if (ok) await p.click(sel) };
  const CAPO = ['Title: Fietsenrek', 'Artist: Iemand', 'Key: A', '', '[Couplet]', 'de fietsen staan te glimmen', 'de goot zingt met ons mee', '', '[Refrein]', 'rijden, rijden', 'tot het ochtend wordt', ''].join('\n');
  const CHART = { id: '9002', source: 'Chordonomicon', artist: 'Iemand', title: 'Fietsenrek', license: 'CC BY-NC 4.0', via: 'spotify', match: 'zeker',
    chords: ['G', 'C', 'D', 'G', 'Em', 'C', 'D', 'G'], parts: [{ kind: 'verse', n: 1, chords: ['G', 'C', 'D', 'G'] }, { kind: 'chorus', n: 1, chords: ['Em', 'C', 'D', 'G'] }] };
  const OTHER = { ...CHART, id: '7001', source: 'ChoCo', license: 'CC BY 4.0', chords: ['G', 'C', 'G', 'D', 'C', 'G', 'D', 'G'], parts: [{ kind: 'verse', n: 1, chords: ['G', 'C', 'G', 'D'] }, { kind: 'chorus', n: 1, chords: ['C', 'G', 'D', 'G'] }] };
  const LANTAARN = ['Title: Lantaarnpaal', 'Artist: De Voorbeeldband', 'Order: Couplet 1, Refrein, Couplet 2, Refrein', '', '[Couplet 1]', '| Am | F | C | G |', '| Am | F | E | E |', '', '[Refrein]', 'F   G   Am', 'F   G   C   E', '', '[Couplet 2]', '| Am | F | C | G |', '| Am | F | E | % |', ''].join('\n');
  const LRC = { id: 25, trackName: 'Lantaarnpaal', artistName: 'De Voorbeeldband', albumName: 'Avond', duration: 120, instrumental: false, hasSyncedLyrics: true, hasPlainLyrics: true };
  const SYNCED = '[00:10.00] De stoep is warm, de lucht is grijs\n[00:14.00] ik tel de druppels op de ruit\n[00:30.00] Onder de lantaarnpaal\n[00:34.00] wachten we op niets\n[00:50.00] De bakker veegt zijn drempel schoon\n[00:54.00] een hond die blaft naar de wind\n[01:10.00] Onder de lantaarnpaal\n[01:14.00] wachten we op niets';
  // The providers never see the test: the catalogue search and LRCLIB are answered here; every request is logged.
  const fake = () => p.ev(`const orig=window.__orig||window.fetch;window.__orig=orig;window.sent=[];
    window.fetch=async (url,o)=>{
      const u=String(url),body=typeof o?.body==='string'?o.body:'';
      sent.push({url:u,body,credentials:o?.credentials,ref:o?.referrerPolicy});
      if(u==='/api/catalogue/search'&&window.emptyChart)return Response.json({results:[],charts:[],chart_note:'Geen schema bij deze opname.'});
      if(u==='/api/catalogue/search')return Response.json({results:[],charts:[${JSON.stringify(CHART)},${JSON.stringify(OTHER)}]});
      if(u.startsWith('https://lrclib.net/api/v2/search'))return Response.json([${JSON.stringify(LRC)}]);
      if(u==='https://lrclib.net/api/get/25')return Response.json({...${JSON.stringify(LRC)},syncedLyrics:${JSON.stringify(SYNCED)}});
      if(u.startsWith('https://lrclib.net/'))return new Response(null,{status:404});
      return orig(url,o)}`);
  const words = ['fietsen staan', 'goot zingt', 'stoep is warm', 'lantaarnpaal'];
  const leaked = () => p.ev(`return sent.filter(r=>${JSON.stringify(words)}.some(w=>r.body.includes(w)||r.url.includes(encodeURIComponent(w)))).map(r=>r.url)`);

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(200);
    // J1 · Tekst alleen → akkoorden, from the catalogue.
    const S = CAPO.replace('Fietsenrek', `Fietsenrek ${w}`);
    const id = await make(S), n0 = (await revs(id)).length;
    await openSong(id); await fake();
    await bewerken();
    check(await p.until(`return document.getElementById('edFillN').textContent==='1'`, 4000), 'the badge counts the missing chords as one card at ' + w, await p.text('#edFillN'));
    await tapOn('#edFill');
    check(await p.until(`return !!document.querySelector('#fillPane [data-card=chords]')`), 'Akkoorden erbij is offered when chords are missing at ' + w);
    check(await p.ev(`return !document.querySelector('#fillPane [data-card=lyrics]') && document.querySelector('#fillPane [data-card=chords] .fsrch').textContent.includes('Couplet, Refrein')`), 'only the missing piece has a card, naming its sections');
    check((await p.ev(`return document.querySelector('#fillPane [data-card=chords] [name=title]').value`)) === `Fietsenrek ${w}`, 'artist and title come from the song');
    await shot('chords-card-' + w);
    await tapOn('#fillPane [data-card=chords] form button');
    check(await p.until(`return document.querySelectorAll('#fillPane [data-use-hit]').length===2`), 'the catalogue charts are listed with their verdict at ' + w);
    const q = await p.ev(`return sent.filter(r=>r.url==='/api/catalogue/search').map(r=>JSON.parse(r.body))`);
    check(q.length === 1 && Object.keys(q[0]).sort().join(',') === 'artist,title,wide' && q[0].title === `Fietsenrek ${w}`, 'the catalogue search sends only artist and title', q);
    await tapOn('#fillPane [data-use-hit="0"]');
    check(await p.until(`return document.querySelectorAll('#fillPane .fch.k-chords').length===4`), 'the chart becomes one change per sung line at ' + w);
    let t = await src();
    check(t.includes('de fietsen staan te glimmen') && /^\s*A\s+D\s*$/m.test(t), 'the sheet shows the sounding chords (P29: +2) before anything is saved');
    check((await p.text('#fillPane [data-card=chords] .fverdict')).includes('Past na transponeren'), 'the P29 verdict line is shown', await p.text('#fillPane [data-card=chords] .fused'));
    check((await revs(id)).length === n0, 'a source saves nothing');
    // K84: the chart's chords are spread over the words; where that is least sure the chord has a "?", and the line is taken all the same (20 Dec 2026).
    const cb = await blocks(), cq = cb.filter(b => b.qb);
    check(cq.length >= 1 && cq.every(b => b.on && b.q) && cb.every(b => b.on), 'an unsure chord shows its "?" and its line is taken at ' + w, cb);
    await shot('chords-' + w);
    if (w === 1440) {
      // The capo alternative, one tap.
      await tapOn('#fillPane [data-shapes]');
      t = await src();
      check(t.includes('Capo: 2') && /^\s*G\s+C\s*$/m.test(t), 'Vormen met Capo: 2 swaps to the shapes and adds Capo:', t);
      await tapOn('#fillPane [data-shapes]');
      check(!(await src()).includes('Capo:'), 'and back to the sounding chords');
      // Bron: the Refrein from the other chart.
      check(await p.until(`return !!document.querySelector('#fillPane [data-bron="chords:1"]')`), 'each section group offers its Bron');
      await p.type('#fillPane [data-bron="chords:1"]', 'cat:ChoCo:7001');
      check(await p.until(`return [...document.querySelectorAll('#fillPane .fch.k-chords')].map(b=>b.querySelector('.fwhat').textContent).join('|')==='Akkoorden · Couplet · uit Chordonomicon|Akkoorden · Couplet · uit Chordonomicon|Akkoorden · Refrein · uit ChoCo|Akkoorden · Refrein · uit ChoCo'`), 'Bron swaps that section only');
      await p.type('#fillPane [data-bron="chords:1"]', 'cat:Chordonomicon:9002');
      // Aanpassen: type the row yourself.
      await tapOn('#fillPane .fch[data-id="chords:5"] [data-adjust]');
      check(await p.until(`return !!document.querySelector('#fillPane .fch[data-id="chords:5"] textarea.fedit')`), 'Aanpassen opens the change as text');
      await p.ev(`const ta=document.querySelector('#fillPane textarea.fedit');ta.value='Bm                 D\\nde fietsen staan te glimmen'`);
      await tapOn('#fillPane .fch[data-id="chords:5"] [data-edit-done]');
      check(await p.until(`return document.getElementById('src').value.includes('Bm                 D\\nde fietsen staan te glimmen')`), 'the edit becomes the accepted version');
    }
    check(!(await leaked()).length, 'no request carried the words', await leaked());
    await tapOn('#tryApply');
    check(await p.until(`return !document.getElementById('fillPane')`, 6000), 'Selectie opslaan saves at ' + w);
    const d = await doc(id), rl = await revs(id);
    check(rl.length === n0 + 1 && rl.some(r => r.label === 'Aangevuld: akkoorden · Couplet, Refrein · uit Chordonomicon'), 'one labelled revision with the source', rl.map(r => r.label));
    check(d.body.includes('de goot zingt met ons mee') && (w === 1440 ? d.body.includes('Bm ') : /^\s*A\s+D\s*$/m.test(d.body)), 'the chords are in the saved text', d.body);

    // A doubtful pasted chart: every change Nakijken, nothing taken.
    const TW = `Title: Twijfel ${w}\n\n[Couplet]\nC       F\nde fietsen staan te glimmen\nG       C\nde goot zingt met ons mee\n\n[Refrein]\nrijden, rijden\ntot het ochtend wordt\n`;
    const tid = await make(TW);
    await openSong(tid); await fake(); await bewerken();
    await tapOn('#edFill');
    await p.until(`return !!document.querySelector('#fillPane [data-card=chords]')`);
    await p.ev('window.emptyChart=true');
    await tapOn('#fillPane [data-card=chords] form button');
    check(await p.until(`const el=document.querySelector('[data-no-chart]');
      return el && el.closest('section').textContent.includes('Geen schema bij deze opname.') &&
        [...el.querySelectorAll('button')].every(b=>b.offsetHeight>=44&&b.getBoundingClientRect().right<=innerWidth+1)`),
      'an empty catalogue reply offers both next steps at '+w);
    await shot('chords-empty-'+w);
    await tapOn('[data-retry-chart]');
    check(await p.ev(`const t=document.activeElement;return t?.name==='title'&&t.selectionStart===0&&t.selectionEnd===t.value.length&&
      sent.filter(r=>r.url==='/api/catalogue/search').length===1`),'retry selects the title without starting another search at '+w);
    await tapOn('[data-no-chart] [data-card-tab=paste]');
    check(await p.ev(`return document.activeElement?.dataset.paste==='chords'`),'type or paste focuses the chart at '+w);
    await p.type('#fillPane [data-paste=chords]', '[Couplet]\nC F G C\n\n[Refrein]\nAb Bb\nEb Ab\n');
    await tapOn('#fillPane [data-use-paste=chords]');
    check(await p.until(`return document.querySelectorAll('#fillPane .fch.k-chords').length===2`), 'a pasted chart gives changes at ' + w);
    const tb = await blocks();
    check(tb.every(b => b.level === 'lv-Nakijken' && !b.on && b.q), 'a doubtful chart: every change Nakijken, not taken', tb);
    check((await p.text('#fillPane [data-card=chords] .fused')).includes('Elke wijziging is nakijken'), 'the verdict line says so');
    await shot('doubt-' + w);
    await tapOn('#tryBack');
    await p.until(`return !document.getElementById('fillPane')`);

    // J2 · Akkoorden alleen → tekst, from LRCLIB (1440) or pasted (390).
    const L = LANTAARN.replace('Title: Lantaarnpaal', `Title: Lantaarnpaal ${w}`);
    const lid = await make(L), l0 = (await revs(lid)).length;
    await openSong(lid); await fake(); await bewerken();
    await tapOn('#edFill');
    check(await p.until(`return !!document.querySelector('#fillPane [data-card=lyrics]') && !document.querySelector('#fillPane [data-card=chords]')`), 'Tekst erbij is offered for a chord-only song at ' + w);
    if (w === 1440) {
      await p.type('#fillPane [data-card=lyrics] [name=title]', 'Lantaarnpaal');
      await tapOn('#fillPane [data-card=lyrics] form button');
      check(await p.until(`return !!document.querySelector('#fillPane [data-use-rec="0"]')`), 'LRCLIB records are listed');
      await tapOn('#fillPane [data-use-rec="0"]');
      await p.until(`return document.querySelectorAll('#fillPane .fch.k-lyrics').length>0`);
      const lr = await p.ev(`return sent.filter(r=>r.url.includes('lrclib.net')).map(r=>({url:r.url,c:r.credentials,ref:r.ref}))`);
      check(lr.length === 2 && lr[0].url === 'https://lrclib.net/api/v2/search?track_name=Lantaarnpaal&artist_name=De+Voorbeeldband' && lr[1].url === 'https://lrclib.net/api/get/25' && lr.every(r => r.c === 'omit' && r.ref === 'no-referrer'), 'LRCLIB gets only artist and title, then the record id', lr);
    } else {
      await tapOn('#fillPane [data-card=lyrics] [data-card-tab=paste]');
      await p.type('#fillPane [data-paste=lyrics]', 'De stoep is warm, de lucht is grijs\nik tel de druppels op de ruit\n\nOnder de lantaarnpaal\nwachten we op niets\n\nDe bakker veegt zijn drempel schoon\neen hond die blaft naar de wind\n');
      await tapOn('#fillPane [data-use-paste=lyrics]');
      // The Refrein plays twice but the paste has it once: to check, ticked by hand for the whole section.
      check(await p.until(`return document.querySelectorAll('#fillPane .fch.k-lyrics.lv-Nakijken.off').length===2`), 'a repeat without its own words is Nakijken, not taken');
      await tapOn('#fillPane [data-sec-take="1"]');
    }
    check(await p.until(`return document.querySelectorAll('#fillPane .fch.k-lyrics.on').length===6`), 'the words arrive as changes under the chords at ' + w);
    check(await p.ev(`return !document.querySelector('#fillPane .fch.k-bars') && !document.querySelector('#fillPane .fch[data-id="field:time"]')`), 'no bar lines are proposed where words go');
    check(await p.ev(`return document.querySelector('#fillPane .fdropg').textContent.includes('Maatstrepen boven tekst inschatten (4)') &&
      document.querySelector('#fillPane [data-dropall="0"]').getAttribute('aria-pressed')==='true'`), 'Houden is selected for the four written grids');
    const grids = text => text.split('\n').filter(line => line.includes('|')).map(line => line.replace(/\s+/g, ' ')).join('\n');
    t = await src();
    check(t.includes('De stoep is warm') && grids(t) === grids(L), 'adding words preserves every written bar, repeated chord and hold');
    await tapOn('#fillPane [data-id="lyrics:5"] [data-keepbars]');
    check(grids(await src()) === grids(L).split('\n').slice(1).join('\n'), 'removing bars on one row leaves the others in place');
    await tapOn('#fillPane [data-dropall="1"]');
    check(!grids(await src()), 'Weghalen removes the marks only on request');
    await tapOn('#fillPane [data-dropall="0"]');
    check(grids(await src()) === grids(L), 'Houden restores the written marks over the words');
    await shot('text-' + w);
    check(!(await leaked()).length, 'no request carried the words', await leaked());
    const fit = await p.ev(`const f=document.getElementById('fillPane');return document.scrollingElement.scrollWidth<=innerWidth+1&&f.scrollWidth<=f.clientWidth+1`);
    check(fit, 'no sideways scroll with the source cards at ' + w);
    await tapOn('#tryApply');
    check(await p.until(`return !document.getElementById('fillPane')`, 6000), 'Selectie opslaan saves the words at ' + w);
    const ld = await doc(lid), ll = await revs(lid);
    const src2 = w === 1440 ? 'LRCLIB' : 'Geplakt';
    check(ll.length === l0 + 1 && ll.some(r => r.label === `Aangevuld: tekst · Couplet 1, Refrein, Couplet 2 · uit ${src2}`), 'one labelled revision with the source', ll.map(r => r.label));
    check(grids(ld.body) === grids(L), 'the saved text keeps the original measures at ' + w);
    check(ld.body.includes('De bakker veegt zijn drempel schoon') && ld.body.includes('[Couplet 2]'), 'the words are in the saved text');
  }
  finish();
} catch (e) { finish(e) }
