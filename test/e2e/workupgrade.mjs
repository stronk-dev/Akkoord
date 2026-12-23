// Browser test of the song-work upgrade (0195_song_work, DESIGN §7.0.5):
// a band's releases written at schema 0194 (workupgrade.sql, created by
// olddb) are upgraded by this binary at its first start, not replayed.
// A lid then finds each song's attribution where the band reads it: the
// song's Gegevens, Band → Bandpagina → Releases, the release page, its
// share sheet and the release edit sheet, at 390 and 1440.
//   Nachtvlinder, an original released without the old tick: unknown,
//     never "Cover"; the edit sheet asks once.
//   Regen, artist Koper, released without the tick: Cover, Origineel van Koper.
//   Ochtend, released with the tick: Eigen werk.
// usage: node test/e2e/workupgrade.mjs <baseURL> <invite (direct, the upgraded band)>
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const COVER = /\bcover\b/i;
const fits = `document.documentElement.scrollWidth<=innerWidth+1`;
const songs = [
  { id: 1, title: 'Nachtvlinder', work: '', makers: '' },
  { id: 2, title: 'Regen', work: 'cover', makers: 'Koper' },
  { id: 3, title: 'Ochtend', work: 'own', makers: '' },
];
const shot = async (p, name, w) => { if (SHOTS) await p.shot(`${SHOTS}/workupgrade-${name}-${w}.png`) };

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Roos');
  // The server's view first: the upgrade linked each release to its song.
  const list = await A.ev(`return (await (await fetch('/api/band/releases')).json()).releases`);
  for (const s of songs) {
    const r = list?.find(x => x.id === s.id);
    check(r?.song_id === s.id && r.work === s.work && !!r.cover_only === (s.work === 'cover') && r.state === 'live',
      `${s.title}: the upgraded release carries the song and its attribution`, r);
  }
  for (const [w, h] of [[390, 844], [1440, 1000]]) {
    await A.size(w, h);
    // The song's Gegevens: the question stays open for an unknown song.
    for (const s of songs) {
      await A.go('/liedjes/' + s.id);
      await A.until(`return !!document.querySelector('#sFacts [data-fact=gegevens]')`);
      await A.click('#sFacts [data-fact=gegevens]');
      const got = await A.until(`const d=document.getElementById('edData');const work=d?.open&&d.querySelector('[name=work]');if(!work)return false;
        const label=d.querySelector('[data-makers]');
        return {work:work.value,shown:work.selectedOptions[0]?.textContent,makers:d.querySelector('[name=makers]').value,
          label:label.hidden?'':label.querySelector('span').textContent,fit:${fits}&&d.getBoundingClientRect().right<=innerWidth+1}`);
      const want = { '': ['Nog niet ingevuld', ''], cover: ['Cover', 'Origineel van'], own: ['Eigen werk', 'Geschreven door'] }[s.work];
      check(got && got.work === s.work && got.shown === want[0] && got.label === want[1] && got.makers === s.makers && got.fit,
        `${s.title}: Gegevens shows ${want[0]}${s.makers ? ' · ' + s.makers : ''} at ${w}`, got);
      if (s.id === 1) await shot(A, 'gegevens-unknown', w);
      if (s.id === 2) await shot(A, 'gegevens-cover', w);
      await A.click('#edData [data-cancel]');
      await A.until(`return !document.getElementById('edData')?.open`);
    }
    // Band → Bandpagina → Releases.
    await A.go('/band/bandpagina');
    const rows = await A.until(`const l=document.getElementById('bRelList');if(!l||l.querySelectorAll('[data-release]').length<3)return false;
      return {rows:Object.fromEntries([...l.querySelectorAll('[data-release]')].map(r=>[r.dataset.release,r.querySelector('.small')?.innerText||''])),fit:${fits}}`);
    check(rows && !COVER.test(rows.rows[1]) && !/Eigen werk/.test(rows.rows[1]), `Releases: Nachtvlinder says neither Cover nor Eigen werk at ${w}`, rows);
    check(rows && /Cover/.test(rows.rows[2]), `Releases: Regen is a Cover at ${w}`, rows);
    check(rows && /Eigen werk/.test(rows.rows[3]) && !COVER.test(rows.rows[3]), `Releases: Ochtend is Eigen werk at ${w}`, rows);
    check(rows?.fit, `Releases fits at ${w}`);
    await A.ev(`document.getElementById('bRelList')?.scrollIntoView({block:'start'})`);
    await shot(A, 'releases', w);
    // The edit sheet: an unknown song asks once, a known one says what it is.
    await A.click('#bRelList [data-release="1"] [data-rel=edit]');
    const ask = await A.until(`const d=document.querySelector('#relDlg[open]');if(!d||!d.querySelector('#rsAsk'))return false;
      return {ask:!d.querySelector('#rsAsk').hidden,work:d.querySelector('#rsWork').hidden,picked:!!d.querySelector('[name=own]:checked'),fit:d.getBoundingClientRect().right<=innerWidth+1}`);
    check(ask && ask.ask && ask.work && !ask.picked && ask.fit, `the edit sheet asks once for Nachtvlinder, nothing pre-picked, at ${w}`, ask);
    await shot(A, 'edit-unknown', w);
    await A.ev(`document.querySelector('#relDlg[open]')?.close()`);
    await A.until(`return !document.querySelector('#relDlg[open]')`);
    await A.click('#bRelList [data-release="2"] [data-rel=edit]');
    const known = await A.until(`const d=document.querySelector('#relDlg[open]');if(!d||!d.querySelector('#rsWork'))return false;
      return {ask:d.querySelector('#rsAsk').hidden,work:!d.querySelector('#rsWork').hidden&&d.querySelector('#rsWork').innerText}`);
    check(known && known.ask && /Cover van/.test(known.work) && /Koper/.test(known.work), `the edit sheet names Regen a cover of Koper without asking at ${w}`, known);
    await A.ev(`document.querySelector('#relDlg[open]')?.close()`);
    await A.until(`return !document.querySelector('#relDlg[open]')`);
    // The release page and its share sheet.
    for (const s of songs) {
      await A.go(`/scene/bands/1/r/${s.id}`);
      const pg = await A.until(`const p=document.getElementById('relPage');if(document.getElementById('relTitle')?.textContent!==${JSON.stringify(s.title)})return false;
        return {text:p.innerText,fit:${fits}}`);
      check(pg && !COVER.test(pg.text) && pg.fit, `${s.title}: the release page makes no cover claim and fits at ${w}`, pg && pg.text.slice(0, 300));
      if (s.id === 1) await shot(A, 'page-unknown', w);
      await A.click('#relPage [data-rel-share]');
      const sh = await A.until(`const d=document.querySelector('#relShare[open]');return d?{text:d.innerText,embed:!!d.querySelector('#relEmbed'),fit:d.getBoundingClientRect().right<=innerWidth+1}:false`);
      check(sh && COVER.test(sh.text) === (s.work === 'cover') && sh.fit,
        `${s.title}: the share sheet ${s.work === 'cover' ? 'says it is a cover' : 'makes no cover claim'} at ${w}`, sh);
      check(sh && !sh.embed, `${s.title}: no public embed for a band-only release at ${w}`);
      if (s.id === 2) await shot(A, 'share-cover', w);
      await A.click('#relShare .dlga button');
      await A.until(`return !document.querySelector('#relShare[open]')`);
    }
  }
  finish();
} catch (e) { finish(e) }
