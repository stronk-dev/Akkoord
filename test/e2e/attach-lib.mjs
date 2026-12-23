// Attachments in a conversation (J08, DESIGN §10 "Attachments"): the shared
// steps of overleg.mjs. After the rehearsal Anna sends a photo (the real file
// chooser) and a 30-second voice message (the fake microphone) in Algemeen;
// Bas opens the photo and plays the voice message at 1440 and at 390; Bas
// sends a file at a song's thread and Anna downloads it; offline, Anna's
// message waits in the outbox and goes once the connection is back.
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, sleep, listeners } from './cdp.mjs';
import { oneTransport } from './onetransport.mjs';

const dir = mkdtempSync(join(tmpdir(), 'akkoord-attach-'));

/** Clicks sel, catches the file chooser it opens and hands it the files on disk. */
export async function choose(p, sel, paths) {
  await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
  const opened = new Promise(res => {
    const f = m => { if (m.method === 'Page.fileChooserOpened' && m.sessionId === p.sessionId) { listeners.delete(f); res(m.params) } };
    listeners.add(f);
    setTimeout(() => { listeners.delete(f); res(null) }, 6000);
  });
  // A real tap: the browser opens a file chooser only on a user gesture.
  await p.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });
  const ev = await opened;
  await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
  if (!ev) return false;
  await p.send('DOM.setFileInputFiles', { files: paths, backendNodeId: ev.backendNodeId });
  return true;
}

/** A JPEG made by the browser, written to disk (name). */
async function photo(p, name) {
  const b64 = await p.ev(`const c=Object.assign(document.createElement('canvas'),{width:640,height:480});const x=c.getContext('2d');
    x.fillStyle='#2b6';x.fillRect(0,0,640,480);x.fillStyle='#fff';x.font='64px sans-serif';x.fillText('Na de repetitie',40,260);
    return c.toDataURL('image/jpeg',0.85).split(',')[1]`);
  const path = join(dir, name);
  writeFileSync(path, Buffer.from(b64, 'base64'));
  return path;
}

const lastMsg = sel => `const l=[...document.querySelectorAll('.cvl li.cvm[data-c]')].reverse().find(li=>li.querySelector(${JSON.stringify(sel)}));return l?l.dataset.c:''`;

export async function attachmentsJourney({ A, B, call, alg, song }) {
  // Anna, on her phone after the rehearsal: Algemeen, the photo button, the camera roll.
  await A.size(390, 844);
  await A.go(`/overleg/${alg}`);
  check(await A.until(`return !!document.querySelector('.cvf [data-a=attpic]')&&!!document.querySelector('.cvf [data-a=attfile]')&&!!document.querySelector('.cvf [data-a=voice]')`), 'attach: the composer offers a photo, a file and a voice message');
  const pic = await photo(A, 'whiteboard.jpg');
  check(await choose(A, '.cvf [data-a=attpic]', [pic]), 'attach: the photo button opens the file chooser');
  check(await A.until(`return !!document.querySelector('.cvctx .cvpick img')&&document.querySelector('.cvctx').textContent.includes('whiteboard.jpg')`), 'attach: the picked photo shows as a chip with its preview');
  await A.type('.cvf textarea', 'Het bord van vanavond');
  await A.ev(`document.querySelector('.cvf').requestSubmit()`);
  const photoMsg = await A.until(lastMsg('.cvatt-t img'), 15000);
  check(photoMsg && await A.until(`return !document.querySelector('.cvout')`), 'attach: the photo is sent with the text, no bubble left in the outbox', photoMsg);
  // A 30-second voice message: tap the microphone, talk, tap Versturen.
  await A.click('.cvf [data-a=voice]');
  check(await A.until(`return !!document.querySelector('.cvctx .cvrec')`), 'voice: recording shows with its clock');
  await sleep(30500);
  check(await A.ev(`return /^0:(29|30|31)$/.test(document.querySelector('.cvrect')?.textContent||'')`), 'voice: the clock counts to 0:30', await A.ev(`return document.querySelector('.cvrect')?.textContent`));
  await A.click('.cvctx [data-a=voicesend]');
  const voiceMsg = await A.until(lastMsg('.cvvoice ak-preview'), 15000);
  const len = await A.ev(`return document.querySelector('li[data-c="${voiceMsg}"] .cvvoice > .small')?.textContent`);
  check(voiceMsg && /^0:(29|30|31)$/.test(len || ''), 'voice: sent, with its length', { voiceMsg, len });
  // A short one to hear back before sending: Stoppen keeps it as a chip with a player.
  await A.click('.cvf [data-a=voice]');
  await A.until(`return !!document.querySelector('.cvctx .cvrec')`);
  await sleep(2500);
  await A.click('.cvctx [data-a=voicestop]');
  check(await A.until(`return !!document.querySelector('.cvctx .cvpick ak-preview')`), 'voice: Stoppen keeps it with a player to hear it back');
  await oneTransport(A, 'voice message before sending', '.cvctx .cvpick');
  await A.click('.cvctx .cvpick [data-a=unpick]');

  // Bas opens and plays them, on the desk and on his phone.
  for (const w of [1440, 390]) {
    await B.size(w, w === 390 ? 844 : 900);
    await B.go(`/overleg/${alg}`);
    const img = await B.until(`const i=document.querySelector('li[data-c="${photoMsg}"] .cvatt-t img');return i&&i.complete&&i.naturalWidth>0&&i.getBoundingClientRect().width`, 10000);
    check(img > 0, `${w}: Bas sees the photo in the chat`, img);
    await B.click(`li[data-c="${photoMsg}"] .cvatt-t`);
    check(await B.until(`const i=document.querySelector('dialog.mlb[open] .mlb-i');return i&&i.complete&&i.naturalWidth===640`, 8000), `${w}: the photo opens in the viewer, full size`);
    await B.ev(`document.querySelector('dialog.mlb[open] [data-m=lbclose]')?.click()||document.querySelector('dialog.mlb[open]')?.close()`);
    await B.until(`return !document.querySelector('dialog.mlb[open]')`);
    const played = await B.ev(`const b=document.querySelector('li[data-c="${voiceMsg}"] .cvvoice ak-preview button[data-listen]'),a=document.getElementById('recAudio');if(!b||!a)return 'none';a.muted=true;b.click();
      for(let i=0;i<40&&a.currentTime<1;i++)await new Promise(r=>setTimeout(r,100));const t=a.currentTime;b.click();return t`);
    check(typeof played === 'number' && played >= 1, `${w}: Bas plays the voice message`, played);
    const fits = await B.ev(`const l=document.querySelector('li[data-c="${voiceMsg}"]');return l.scrollWidth<=l.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`);
    check(fits, `${w}: photo and voice message fit the screen`);
    if (w === 1440) await oneTransport(B, 'voice message', `li[data-c="${voiceMsg}"] .cvvoice`);
    if (process.env.E2E_SHOTS) await B.shot(`${process.env.E2E_SHOTS}/attach-chat-${w}.png`);
  }

  // A file at a song: Bas puts the chord chart in the song's thread, Anna downloads it.
  const th = (await call(B, 'POST', '/api/convs', { kind: 'topic', title: 'Akkoordenschema', song: song.id })).j;
  const pdf = join(dir, 'akkoordenschema.pdf');
  writeFileSync(pdf, '%PDF-1.4\n% Akkoordenschema\n' + 'x'.repeat(2000));
  await B.size(1440, 900);
  await B.go(`/overleg/${th.id}`);
  await B.until(`return !!document.querySelector('.cvf [data-a=attfile]')`);
  check(await choose(B, '.cvf [data-a=attfile]', [pdf]), 'file: the file button opens the file chooser');
  await B.until(`return document.querySelector('.cvctx')?.textContent.includes('akkoordenschema.pdf')`);
  await B.ev(`document.querySelector('.cvf').requestSubmit()`);
  const fileMsg = await B.until(lastMsg('.cvfile'), 15000);
  check(!!fileMsg, 'file: sent at the song', fileMsg);
  await A.size(390, 844);
  await A.go(`/overleg/${th.id}`);
  const dl = await A.until(`const a=document.querySelector('li[data-c="${fileMsg}"] .cvfile');if(!a)return null;const r=await fetch(a.href);return {name:a.textContent,status:r.status,disp:r.headers.get('Content-Disposition'),size:(await r.arrayBuffer()).byteLength}`, 10000);
  check(dl && dl.status === 200 && /^attachment/.test(dl.disp) && dl.name.includes('akkoordenschema.pdf') && dl.size > 2000, 'file: Anna sees it at the song and downloads it', dl);
  const songThreads = (await call(A, 'GET', `/api/convs?song=${song.id}`)).j;
  check(songThreads.some(c => c.id === th.id && c.last_attach === 'file'), 'file: the song\'s thread list knows its last message is a file');

  // Offline: the message waits on Anna's phone and goes when she is back online.
  await A.go(`/overleg/${alg}`);
  await A.until(`return !!document.querySelector('.cvf [data-a=attpic]')`);
  await A.send('Network.enable');
  await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const pic2 = await photo(A, 'bus.jpg');
  await choose(A, '.cvf [data-a=attpic]', [pic2]);
  await A.until(`return !!document.querySelector('.cvctx .cvpick')`);
  await A.ev(`document.querySelector('.cvf').requestSubmit()`);
  check(await A.until(`return !!document.querySelector('.cvout.waiting')`, 10000), 'offline: the message waits, saying so', await A.ev(`return document.querySelector('.cvout')?.className`));
  await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await A.ev(`dispatchEvent(new Event('online'))`);
  check(await A.until(`return !document.querySelector('.cvout')&&!!document.querySelector('.cvl li.cvm[data-c] .cvatt-t img')`, 20000), 'offline: back online it is sent by itself');
  const sent = await A.until(lastMsg('.cvatt-t img'));
  check(await B.until(`const r=await (await fetch('/api/convs/${alg}')).json();return r.messages.some(m=>m.id===${sent}&&m.attachments?.[0]?.kind==='photo')`), 'offline: Bas has it');
  // Removing the message removes the photo for Bas too.
  await call(A, 'DELETE', `/api/messages/${sent}`);
  const gone = await B.ev(`const r=await (await fetch('/api/convs/${alg}')).json();const m=r.messages.find(m=>m.id===${sent});return !m||m.deleted&&!m.attachments`);
  check(gone, 'remove: the deleted message takes its photo along');
  await A.send('Network.disable');
}
