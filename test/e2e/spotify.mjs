// Browser test of a member's own Spotify link (DESIGN §7.0c) against the
// in-process stand-in (-fake-spotify): Spotify's consent page, token endpoint
// and Web API, all on this machine. The admin sets the app's keys and
// switches Koppelen per lid on in Beheer → Server → Liedjes; Anna links in
// Ik → Instellingen → Diensten (fresh session, PKCE, back with a toast),
// saves a setlist with two linked songs and one without as a private
// playlist (the sheet lists the missing one; Openen in Spotify points at the
// stand-in's playlist id), updates the same playlist, and unlinks with a
// confirm. Once at 1440 px, once at 390 px.
// usage: node test/e2e/spotify.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const shots = process.env.E2E_SHOTS || process.env.SHOTS;
const fits = (p, sel) => p.ev(`const c=document.querySelector(${JSON.stringify(sel)});if(!c)return false;const r=c.getBoundingClientRect();
  return r.width>0&&r.left>=-1&&r.right<=innerWidth+1&&c.scrollWidth<=c.clientWidth+1&&[...c.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.width===0||q.right<=innerWidth+1&&q.height>=28})`);
const into = (p, sel) => p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
const text = (p, sel) => p.ev(`return document.querySelector(${JSON.stringify(sel)})?.textContent||''`);

try {
  const A = await page(BASE);
  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);

  // ---- the songs and the setlist (two with a Spotify track, one without) ----
  const song = async body => (await call(A, 'POST', '/api/songs', { body })).j.id;
  const zon = await song('Title: Zonnebloem\nLink: https://open.spotify.com/track/1111111111AAAAAAAAAAAA\n\n[Couplet]\nC\nla la');
  const maan = await song('Title: Oude Haven\nhttps://open.spotify.com/track/2222222222BBBBBBBBBBBB\n\n[Couplet]\nAm\nla la');
  const jam = await song('Title: Pauze-jam\n\n[Couplet]\nG\nla la');
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Optreden De Kroon', date: '2026-12-21', items: [{ song: zon }, { song: jam }, { song: maan }] })).j;
  check(set?.id > 0, 'setlist made');

  // Off by default: no Diensten, no Naar Spotify.
  await A.go('/ik/instellingen');
  await sleep(500);
  check(!(await A.ev(`return !!document.getElementById('diensten')`)), 'off: no Diensten group');

  // ---- Beheer: the app's keys, then Koppelen per lid on ----
  const keys = await call(A, 'GET', '/api/admin/song-lookup');
  check((await call(A, 'PUT', '/api/admin/song-lookup', { rev: keys.j.rev, spotify_id: 'fakeclient0001', spotify_secret: 'fakesecret0001' })).status === 200, 'admin: Spotify keys set');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=server]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=server]').click()`);
  check(await A.until(`const t=document.querySelector('#admSpotify')?.textContent||'';return t.includes('koppelen per lid')&&t.includes('Uit')&&t.includes('/api/oauth/spotify/callback')`, 10000), 'Beheer: the Spotify card says Uit with the redirect URI', await text(A, '#admSpotify'));
  await A.click('#admSpotify [data-spa-toggle]');
  check(await A.until(`const t=document.querySelector('#admSpotify')?.textContent||'';return t.includes('Aan')&&t.includes('Gekoppeld: 0 van 5')`), 'Beheer: switched on, 0 of 5 seats used', await text(A, '#admSpotify'));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await sleep(250);
    check(await fits(A, '#admSpotify'), `Beheer: the Spotify card fits at ${w}px`);
    await into(A, '#admSpotify'); await sleep(150);
    if (shots) await A.shot(`${shots}/spotify-beheer-${w}.png`);
  }

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    // ---- Ik → Instellingen → Diensten: link ----
    await A.go('/ik/instellingen#luisteren');
    check(await A.until(`return document.querySelector('[data-sp-state=none]')&&!document.querySelector('[data-sp=link]').disabled`, 8000), `${w}: Diensten says Niet gekoppeld with Spotify koppelen`, await text(A, '#ikSettings [data-field=spotify]'));
    await A.ev(`const b=document.querySelector('[data-unfold=spotify]');if(b?.getAttribute('aria-expanded')==='false')b.click()`);
    check(await A.ev(`return !document.querySelector('[data-field=spotify] .sred').hidden&&document.querySelector('[data-field=spotify] .srv').textContent==='Niet gekoppeld'`), `${w}: the Spotify row says Niet gekoppeld and unfolds`);
    check(await fits(A, '#ikSettings [data-field=spotify]'), `${w}: the Diensten card fits`);
    await into(A, '#ikSettings [data-field=spotify]'); await sleep(150);
    if (shots) await A.shot(`${shots}/spotify-diensten-${w}.png`);
    await A.ev(`document.querySelector('[data-sp=link]').click()`);
    // Spotify's consent (the stand-in agrees at once), then back here.
    check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&!location.search.includes('spotify=')&&!!document.querySelector('[data-sp-state=linked]')`, 12000), `${w}: back in Instellingen, linked, the result gone from the address`, await A.ev(`return location.href`));
    check(await A.ev(`const t=document.querySelector('[data-sp-play]')?.textContent||'';return t.startsWith('Koppelen is voor afspeellijsten. Hele nummers in de speler:')&&t.includes('open.spotify.com')&&/In (Brave|Chrome|Edge|Firefox|Safari)/.test(t)`), `${w}: linked, Diensten says the link is for playlists and how whole tracks play`, await text(A, '#ikSettings [data-field=spotify]'));
    check(await A.until(`return document.getElementById('toast').textContent.includes('Spotify gekoppeld')`, 4000), `${w}: toast Spotify gekoppeld`);
    const st = await call(A, 'GET', '/api/spotify');
    check(st.j.state === 'linked' && !JSON.stringify(st.j).includes('AQ') && !JSON.stringify(st.j).includes('BQ'), `${w}: linked, no token in the status`, st.j);
    await into(A, '#ikSettings [data-field=spotify]'); await sleep(150);
    if (shots) await A.shot(`${shots}/spotify-linked-${w}.png`);

    // ---- the setlist as a playlist, then the same playlist updated ----
    const sheet = async () => {
      await A.go('/setlijsten/' + set.id);
      await A.until(`return !!document.querySelector('.lhead [data-a=options]')`, 8000);
      await A.click('.lhead [data-a=options]');
      check(await A.until(`return !!document.querySelector('#lOptions [data-a=spotify]')`), `${w}: Meer offers Naar Spotify`);
      await A.click('#lOptions [data-a=spotify]');
      check(await A.until(`const d=document.querySelector('dialog.spdlg');return d&&d.open&&d.textContent.includes('2 met Spotify-link')&&d.textContent.includes('1 zonder link')&&d.textContent.includes('Pauze-jam')`, 8000), `${w}: the sheet lists 2 with a link and Pauze-jam without`, await text(A, 'dialog.spdlg'));
      check(await fits(A, 'dialog.spdlg'), `${w}: the sheet fits`);
    };
    const save = async (done, step) => {
      await A.click('dialog.spdlg [data-sp-save]');
      check(await A.until(`const a=document.querySelector('dialog.spdlg [data-sp-open]');return !!a&&/^https:\\/\\/open\\.spotify\\.com\\/playlist\\/pl\\d+AKfake$/.test(a.href)&&a.target==='_blank'`, 10000), `${w} ${step}: Openen in Spotify points at the stand-in's playlist`, await text(A, 'dialog.spdlg'));
      check((await text(A, 'dialog.spdlg [data-sp-result]')).includes(done + ' in Spotify (2 nummers)'), `${w} ${step}: the result names the 2 tracks`, await text(A, 'dialog.spdlg [data-sp-result]'));
      check(!(await A.ev(`return !!document.querySelector('dialog.spdlg [data-sp-save]')`)), `${w} ${step}: no second save button once saved`);
      const href = await A.ev(`return document.querySelector('dialog.spdlg [data-sp-open]').href`);
      if (shots) await A.shot(`${shots}/spotify-${step}-${w}.png`);
      await A.click('dialog.spdlg [data-sp-close]');
      check(await A.until(`return !document.querySelector('dialog.spdlg')`), `${w} ${step}: the sheet closes`);
      return href;
    };
    await sheet();
    check(await A.ev(`return document.querySelector('dialog.spdlg input[name=name]')?.value==='Akkoord · Optreden De Kroon · 21 dec'`), `${w}: the name the member sees and can change`);
    check((await text(A, 'dialog.spdlg [data-sp-save]')).includes('Opslaan in Spotify'), `${w}: Opslaan in Spotify`);
    if (shots) await A.shot(`${shots}/spotify-sheet-${w}.png`);
    const made = await save('opgeslagen', 'made');
    await sheet();
    check(await A.ev(`const d=document.querySelector('dialog.spdlg');return d.querySelector('[data-sp-save]').textContent.includes('Bijwerken in Spotify')&&d.querySelector('[data-sp-diff]').textContent.includes('geen wijzigingen')&&!d.querySelector('input[name=name]')`), `${w}: a second time it offers Bijwerken in Spotify`, await text(A, 'dialog.spdlg'));
    check(await save('bijgewerkt', 'updated') === made, `${w}: the same playlist was updated`);

    // ---- unlink with a confirm: the link and playlist ids go at once ----
    await A.go('/ik/instellingen');
    await A.until(`return !!document.querySelector('[data-sp=unlink]')`, 8000);
    await A.click('[data-sp=unlink]');
    check(await A.until(`const d=[...document.querySelectorAll('dialog.dlg')].find(d=>d.textContent.includes('Spotify ontkoppelen?'));return !!d&&d.textContent.includes('blijven in Spotify staan')`), `${w}: unlink asks first`);
    await A.ev(`[...document.querySelectorAll('dialog.dlg')].find(d=>d.textContent.includes('Spotify ontkoppelen?')).querySelector('.pri').click()`);
    check(await A.until(`return !!document.querySelector('[data-sp-state=none]')`, 6000), `${w}: unlinked, the card says Niet gekoppeld`);
    const after = await call(A, 'GET', '/api/spotify/playlist?kind=setlist&id=' + set.id);
    check(after.j.state === 'none' && after.j.playlist === null, `${w}: the playlist id is forgotten`, after.j);
  }
} catch (e) {
  check(false, 'exception: ' + (e?.stack || e));
}
finish();
