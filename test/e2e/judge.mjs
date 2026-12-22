// Two listeners choose a better take, hear it in the set and restore the old one.
// Run via the runner with ffmpeg disabled so publication uses the browser upload path.
import { sources } from './song-actions.mjs';
import { page, check, finish, sleep } from './cdp.mjs';
import { mkdirSync } from 'node:fs';
const [base, invite, second] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS || process.env.SHOTS;
async function shot(p, name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await sleep(250);
  await p.shot(`${shots}/judge-${name}.png`);
}

// Run in the uploader's tab. Short, synthetic WAVs with one pitch per run.
async function seed() {
  const call = async (method, url, data) => {
    const binary = data instanceof Uint8Array;
    const r = await fetch(url, { method, headers: { 'X-Akkoord': '1', 'Content-Type': binary ? 'audio/wav' : 'application/json' },
      body: binary ? data : JSON.stringify(data) });
    if (!r.ok) throw Error(method + ' ' + url + ' ' + await r.text());
    return r.json();
  };
  const { id: song } = await call('POST', '/api/songs', { body: 'Title: De laatste pont\n\n[Intro]\nC G Am F\n' });
  const { id: set } = await call('POST', '/api/setlists', { name: 'Aan het water', items: [{ song }] });
  const seconds = 12;
  async function upload(meta, n, pitch = 0) {
    const rate = 8000, samples = rate * seconds * n;
    const b = new Uint8Array(44 + samples * 2), v = new DataView(b.buffer);
    const tag = (i, s) => [...s].forEach((ch, j) => b[i + j] = ch.charCodeAt(0));
    tag(0, 'RIFF'); v.setUint32(4, b.length - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) {
      const hz = 220 + 55 * (pitch + Math.floor(i / (seconds * rate)));
      v.setInt16(44 + 2 * i, 8000 * Math.sin(i * 2 * Math.PI * hz / rate), true);
    }
    const { id } = await call('POST', '/api/recordings', { ...meta, size: b.length, type: 'audio/wav' });
    await call('PUT', `/api/recordings/${id}/chunk?offset=0`, b);
    return call('POST', `/api/recordings/${id}/complete`, {});
  }
  async function session(day, titles, publish) {
    const { id: event } = await call('POST', '/api/planner/events', { day, part: 'avond', kind: 'repetitie', place: 'De Werf' });
    const meta = { day, event, part: 'avond', name: 'Repetitie in De Werf' };
    const { id, rev } = await upload(meta, titles.length);
    const r = await call('PUT', '/api/recordings/' + id, { ...meta, rev, state: 'published', duration: titles.length * seconds,
      skips: [], chapters: titles.map((title, i) => ({ title, song, start: i * seconds, end: (i + 1) * seconds })) });
    const takes = [];
    if (publish) {
      const plan = await call('POST', `/api/recordings/${id}/publish`, { rev: r.rev });
      for (const [i, chapter] of plan.render.entries()) {
        const take = await upload({ take_of: id, chapter, rev: r.rev }, 1, i);
        takes.push(take.id);
      }
    }
    return { id, takes, night: `n${day}_avond_${event}`, chapters: r.chapters };
  }
  const old = await session('2026-12-05', ['Akoestisch'], true);
  await call('PUT', '/api/recordings/refs', { song, recording: old.takes[0] });
  const whole = await session('2026-12-08', ['Met toetsen', 'Zonder toetsen'], false);
  const recent = await session('2026-12-12', ['Strakke brug', 'Vrij tempo', 'Lange intro'], true);
  return { song, set, old: old.takes[0], whole, recent };
}

const judge = `(await (await fetch('/api/recordings/judge')).json())`;
const ballot = (id, name) => `${judge}.takes.find(t=>t.recording===${id})?.votes?.find(v=>v.name==='${name}')`;
const pressed = k => `return document.querySelectorAll('#judge[open] [data-jtake]')[${k}]?.getAttribute('aria-pressed')==='true'`;
const audio = `document.getElementById('recAudio')`;
const playing = id => `!a.paused && a.src.includes('/recordings/${id}/audio') && a.readyState>=1`;
async function idle(p) {
  if (!await p.until("return !document.querySelector('#judge .jbody[inert]')")) throw Error('Review still saving');
}
const waitButton = async (p, selector) => {
  await idle(p);
  if (!await p.until(`const b=document.querySelector(${JSON.stringify(selector)});return b?.offsetWidth>0&&!b.disabled`))
    throw Error('No active button ' + selector + ' in ' + await p.ev("return location.pathname"));
  await p.click(selector);
};
async function key(p, key) {
  await idle(p);
  const codes = { Escape: 27, ArrowLeft: 37, ArrowRight: 39 };
  const code = key in codes ? key : (+key ? 'Digit' : 'Key') + key.toUpperCase();
  for (const type of ['keyDown', 'keyUp']) {
    await p.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: codes[key] || key.toUpperCase().charCodeAt(0) });
  }
}
async function close(p) {
  await key(p, 'Escape');
  check(await p.until("return !document.querySelector('#judge[open]')"), 'Esc leaves the queue');
}
async function listen(p, set, id, start = 0) {
  await p.go('/setlijsten/' + set);
  await waitButton(p, '#lMain [data-a=listen]');
  const player = `document.getElementById('plAudio')`;
  check(await p.until(`const a=${player};return a && ${playing(id)} && a.currentTime>=${start}-0.1 && a.currentTime<${start + 3}`, 8000),
    `Luisteren plays recording ${id} from ${start}s`, await p.ev(`return [${player}?.src,${player}?.currentTime]`));
  await p.ev(`${player}?.pause()`);
}
async function panel(p, song) {
  await p.go('/liedjes/' + song);
  await sources(p);
  await p.until(`return document.querySelector('#sRecs [data-judge-key]')`);
}
const songLine = id => `#sRecs .sr-t[data-k^="${id}:"]`;
const rowIDs = selector => `[...document.querySelectorAll('${selector}')].map(l=>Number(l.dataset.id||l.dataset.k.split(':')[0]))`;
async function checkList(p, scope, rows, expected, hidden) {
  const ids = rowIDs(`${scope} ${rows}`);
  check(await p.until(`return ${ids}.join(',')==='${expected.join(',')}'`),
    scope + ' shows reference, best score and remaining take in order', await p.ev(`return ${ids}`));
  check(await p.ev(`return document.querySelector('${scope} [data-jshow]')?.textContent.includes('1')&&
    [...document.querySelectorAll('${scope} ${rows}')].every(l=>l.querySelector('[data-judge-key]'))&&
    document.querySelector('${scope}').textContent.includes('Strak na de brug')`), scope + ' shows the note, voting controls and hidden count');
  await waitButton(p, scope + ' [data-jshow]');
  check(await p.until(`return ${ids}.length===4&&${ids}.at(-1)===${hidden}`), scope + ' reveals the discarded take last');
}

try {
  const A = await page(base), B = await page(base);
  await A.join(invite, 'Anna'); await B.join(second, 'Bas');
  await A.size(1440, 900); await B.size(390, 844);
  await A.go('/opnames');
  const { song, set, old, whole, recent } = await A.ev(`return (${seed.toString()})()`);
  const [best, dropped, other] = recent.takes;
  const night = '/opnames/sessie/' + recent.night + '?deel=opnames'; // the evening's recordings side by side keep the judge button (I09)
  const ref = `(await (await fetch('/api/recordings/refs?song=${song}')).json())[0]`;
  const review = await B.ev(`return ${judge}`);
  check(review.takes.length === 4 && !review.takes.some(t => [whole.id, recent.id].includes(t.recording)) &&
    await B.ev(`return (await fetch('/api/recordings/${whole.id}')).status===404`),
    'Bas sees the three performances and reference, with neither private recording in his queue');
  const winner = review.takes.find(t => t.recording === best).key;
  const rejected = review.takes.find(t => t.recording === dropped).key;

  await A.go(night);
  await waitButton(A, '#rnHead [data-judge-night]');
  check(await A.until(pressed(0)) && await A.ev(`return document.querySelectorAll('#judge [data-jtake]').length===3 &&
    document.querySelector('#judge').textContent.includes('De laatste pont')`), 'one song with three runs opens from the rehearsal');
  await waitButton(A, '#judge [data-jplay=a]');
  check(await A.until(`const a=${audio};return ${playing(best)}`), 'A plays the selected run');
  await A.ev(`${audio}.currentTime=4`);
  await waitButton(A, '#judge [data-jplay=b]');
  check(await A.until(`const a=${audio};return ${playing(old)} && Math.abs(a.currentTime-4)<1.5`), 'B carries the four-second offset to the old reference');
  await A.ev(`${audio}.pause()`);
  await key(A, '1');
  check(await A.until(`return ${ballot(best, 'Anna')}?.rating===1`), '1 saves Goed');
  await key(A, 'r');
  check(await A.until(`return ${ballot(best, 'Anna')}?.propose`), 'R proposes the current take');
  await key(A, 'n');
  check(await A.until(`return document.activeElement?.matches('#judge [data-jnote]')`), 'N focuses a per-take note');
  await A.type('#judge [data-jnote]', 'Strak na de brug');
  await waitButton(A, '#judge [data-jpost]');
  check(await A.until(`const v=${ballot(best, 'Anna')};return v?.note==='Strak na de brug' && v.rating===1 && v.propose`),
    'the note preserves the rating and proposal');
  await shot(A, '1440');
  await key(A, 'ArrowRight');
  check(await A.until(pressed(1)), 'right moves to the second run');
  await key(A, '3');
  check(await A.until(`return ${ballot(dropped, 'Anna')}?.rating===3`), '3 saves Weg ermee');
  await key(A, 'ArrowRight');
  check(await A.until(pressed(2)), 'right advances within the song');
  await key(A, '2');
  check(await A.until(`return ${ballot(other, 'Anna')}?.rating===2`), '2 saves Matig');
  await key(A, 'ArrowLeft');
  check(await A.until(pressed(1)), 'left returns to the previous run');
  await close(A);
  check(await A.until(`return ${judge}.progress?.['${recent.night}']===${JSON.stringify(rejected)}`), 'the server remembers Anna’s place');
  await A.go(night);
  await waitButton(A, '#rnHead [data-judge-night]');
  check(await A.until(pressed(1)), 'Anna resumes on her last run after reloading');
  await close(A);

  await B.go('/opnames');
  await waitButton(B, '#noticeBtn');
  const notice = `[...document.querySelectorAll('#inspB .ntl [data-n]')].find(n=>n.textContent.includes('Takes beoordelen (3)'))`;
  check(await B.until(`return !!${notice}`), 'the bell invites Bas to judge three takes');
  await B.ev(`${notice}.click()`);
  check(await B.until(pressed(0)) && await B.ev(`return location.pathname.endsWith('${night.split('?')[0]}')&&
    document.getElementById('judge').textContent.includes('Strak na de brug')`),
    'Bas starts independently at the first run with Anna’s note');
  await waitButton(B, '#judge [data-jrate="1"]');
  check(await B.until(`return ${judge}.takes.find(t=>t.recording===${best})?.good===2`), 'phone tap gives the run two distinct Goed votes');
  await waitButton(B, '#judge [data-jpropose]');
  check(await B.until(`return ${judge}.takes.find(t=>t.recording===${best})?.proposals===2`), 'two members propose the same run');
  await shot(B, '390');
  check(await B.ev(`const d=document.getElementById('judge'),r=d.getBoundingClientRect();return d.scrollWidth<=d.clientWidth+1&&
    r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&
    [...d.querySelectorAll('[data-jrate]')].every(b=>b.getBoundingClientRect().height>=40)`),
    'the phone dialog fits the viewport and has large rating targets');
  await waitButton(B, '#judge [data-jnext]');
  check(await B.until(pressed(1)), 'the queue still offers a run someone voted to hide');
  await waitButton(B, '#judge [data-jrate="3"]');
  check(await B.until(`return ${judge}.takes.find(t=>t.recording===${dropped})?.bad===2`), 'both members vote Weg ermee');
  await waitButton(B, '#judge [data-jsummary]');
  check(await B.until(`return document.querySelector('#judge [data-jswitch]')?.dataset.jswitch===${JSON.stringify(winner)}`),
    'the summary suggests the highest-rated take');
  await shot(B, 'summary-390');
  await close(B);
  check(await B.ev(`return ${ref}?.recording===${old}`), 'a suggestion leaves the old reference intact');
  await listen(B, set, old);

  await B.size(1440, 900);
  // K27: Opnames → Liedjes → the song: its takes panel (the same one as on the song page).
  await B.go('/opnames');
  await waitButton(B, `#rList .rs-row[data-song="${song}"]`);
  const group = '#rSongRecs';
  await B.until(`return document.querySelector('${group} [data-judge-key]')`);
  await checkList(B, group, '.sr-t[data-k]', [old, best, other], dropped);
  await shot(B, 'library-1440');

  // Bas is editing in one tab when another device saves first. Keep both
  // versions available for review until he explicitly submits again.
  await waitButton(B, group + ' .sr-t[data-k^="' + other + ':"] [data-judge-key]');
  check(await B.until("return !!document.querySelector('#judge[open] [data-jnote]')"), 'a line opens an individual take');
  await B.type('#judge [data-jnote]', 'Intro inkorten');
  const remote = { key: review.takes.find(t => t.recording === other).key, note: 'Twee maten', rev: 0, rating: 2 };
  check(await B.ev(`return (await fetch('/api/recordings/judge',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify(${JSON.stringify(remote)})})).ok`), 'Bas saves another note first on a second device');
  await waitButton(B, '#judge [data-jpost]');
  check(await B.until(`return document.querySelector('#judge [data-jnote]')?.value==='Intro inkorten'&&
    document.querySelector('#judge [role=status]')?.textContent.includes('Twee maten')&&${ballot(other, 'Bas')}?.note==='Twee maten'`),
    'a stale save keeps the draft visible and shows the conflicting note without overwriting it');
  await waitButton(B, '#judge [data-jpost]');
  check(await B.until(`const v=${ballot(other, 'Bas')};return v?.note==='Intro inkorten'&&v.rating===2`),
    'an explicit retry keeps the other device’s rating');
  await close(B);
  await panel(B, song);
  await checkList(B, '#sRecs', '.sr-t[data-k]', [old, best, other], dropped);
  check(await B.ev(`const b=document.querySelector('${songLine(best)} [data-judge-key]');return b.querySelector('.jmine b')?.textContent==='2'&&
    ['Anna','Bas'].every(name=>b.querySelector('.jmine').getAttribute('aria-label').includes(name))`),
    'the song line identifies my mark, the tally and both voters');
  check(await B.ev(`return document.querySelector('#sRecs [data-jswitch]')?.dataset.jswitch===${JSON.stringify(winner)}`),
    'the song panel suggests the same take');
  await shot(B, 'song-1440');
  await waitButton(B, '#sRecs [data-jswitch]');
  check(await B.until(`return ${ref}?.recording===${best}&&document.querySelector('${songLine(best)}.isref')`),
    'Wisselen explicitly changes the reference');
  await listen(B, set, best);
  await panel(B, song);
  await waitButton(B, songLine(old) + ' [data-rr]');
  check(await B.until(`return ${ref}?.recording===${old}`), 'the previous take can be chosen again');
  await listen(B, set, old);

  // The same song twice inside a newly shared whole recording. Pick its second
  // chapter and verify both the queue’s start offset and loss of access.
  const share = band => A.ev(`const r=await fetch('/api/recordings/${whole.id}/share',{method:'POST',
    headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({band:${band}})});return r.ok`);
  check(await share(true), 'Anna shares a whole recording');
  await panel(B, song);
  const chapter = whole.chapters[1];
  const line = `#sRecs .sr-t[data-k="${whole.id}:${chapter.id}"]`;
  await waitButton(B, line + ' [data-rr]');
  check(await B.until(`const r=${ref};return r?.recording===${whole.id}&&r.chapter==='${chapter.id}'&&
    document.querySelector('${line}.isref')&&document.querySelectorAll('#sRecs .sr-t.isref').length===1`),
    'only the chosen chapter of a shared whole is flagged');
  await listen(B, set, whole.id, chapter.start);
  // The judging round's own address (the evening's page has no judge button; I09).
  await B.go('/opnames/sessie/' + whole.night + '?beoordelen=1');
  check(await B.until(`return document.querySelectorAll('#judge[open] [data-jtake]').length===2`),
    'both shared chapters are eligible before publication');
  const oldKey = await B.ev("return document.querySelector('#judge [data-jtake]').dataset.jtake");
  await close(B);
  check(await share(false), 'Anna withdraws the whole recording');
  await B.go('/opnames/sessie/' + whole.night + '?beoordelen=1');
  check(await B.ev(`return !document.querySelector('#judge[open],#rnHead [data-judge-night]')&&
    !${judge}.takes.some(t=>t.recording===${whole.id}) && ${ref}?.recording!==${whole.id}`),
    'returning to a withdrawn review exposes neither a chapter nor a reference');
  check(await B.ev(`return (await fetch('/api/recordings/judge',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({key:${JSON.stringify(oldKey)},rating:1,rev:0})})).status===404`),
    'a previously valid take key can no longer be rated after withdrawal');
  finish();
} catch (e) { finish(e) }
