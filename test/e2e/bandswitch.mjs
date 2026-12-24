// Browser test of a band switch (W54, design S99; the band leader's choice
// of 23 Dec: everything stops, it resumes on return, drafts are kept per band).
// One member in two bands. Band 1 has a distinctive take, song, lyric line
// and a half-written comment; band 2 has none of them.
// - the switch stays a fresh page: no band 1 text, request or storage read in band 2;
// - a half comment on band 1's take survives a switch and a plain reload, is never
//   read for band 2's take, and goes once it is posted;
// - back in band 1: Verder luisteren · m:ss resumes the take at its second,
//   Verder meespelen bij {sectie} opens Meespelen on the song again;
// - the band page's composer keeps its text through a reload;
// - signing out warns about drafts left on this device, then clears them.
// usage: node test/e2e/bandswitch.mjs <baseURL> <inviteBand1> <inviteBand2> [screenshot dir]
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV1, INV2, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);
const TAKE = 'Zeemeeuwen bij eb', SONG = 'Wadlopers', LYRIC = 'vleugels boven het slik', DRAFT = 'de brug is te snel', POST = 'kanaalconcept voor de buurt';
const MARKS = [TAKE, SONG, LYRIC, DRAFT];
const wav = (name, seconds) => `
  const rate=8000, n=${seconds}*rate, wav=new Uint8Array(44+n*2), dv=new DataView(wav.buffer);
  const tag=(i,s)=>[...s].forEach((c,j)=>wav[i+j]=c.charCodeAt(0)), u=(i,x)=>dv.setUint32(i,x,true);
  tag(0,'RIFF');u(4,36+n*2);tag(8,'WAVEfmt ');u(16,16);u(20,65537);u(24,rate);u(28,rate*2);u(32,1048578);tag(36,'data');u(40,n*2);
  for(let i=0;i<n;i++)dv.setInt16(44+2*i,Math.round(3000*Math.sin(2*Math.PI*220*i/rate)),true);
  const band=location.pathname.split('/')[2], H={'Content-Type':'application/json','X-Akkoord':'1'};
  const r=await (await fetch('/api/b/'+band+'/recordings',{method:'POST',headers:H,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-20',size:wav.length,type:'audio/wav'})})).json();
  await fetch('/api/b/'+band+'/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:wav});
  await fetch('/api/b/'+band+'/recordings/'+r.id+'/complete',{method:'POST',headers:H});
  await fetch('/api/b/'+band+'/recordings/'+r.id+'/share',{method:'POST',headers:H,body:JSON.stringify({band:true})});
  return r.id;`;
// Every text and attribute value of the page, to look for band 1's markers.
const visible = `const out=[document.body.innerText];for(const el of document.querySelectorAll('*'))for(const a of el.attributes)out.push(a.value);return out.join('\\n')`;
const field = `document.querySelector(':is(#rCms,#rCf) .rcf textarea')`;

try {
  const A = await page(BASE);
  // Every localStorage and sessionStorage read is logged, so band 2 can be shown not to read band 1's keys.
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const g=Storage.prototype.getItem;window.__reads=[];Storage.prototype.getItem=function(k){try{window.__reads.push(String(k))}catch(e){}return g.call(this,k)}})()` });
  await A.join(INV1, 'Anna');
  await A.go(INV2.replace(BASE, ''));
  await A.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  await A.age16(); await A.click('#inbA .pri');
  await A.until(`return ((await (await fetch('/api/me')).json()).bands||[]).length===2&&document.body.dataset.ready==='1'`, 15000);
  const me = await A.ev(`return (await fetch('/api/me')).json()`);
  const [one, two] = me.bands;
  check(!!one && !!two && one.slug !== two.slug, 'one account, a member of two bands', me.bands);
  const ownerOne = `${one.id}.${one.member}`;
  const inBand = (slug, ms = 12000) => A.until(`return location.pathname.startsWith('/b/${slug}/')&&document.body.dataset.ready==='1'`, ms);
  const viaChip = async b => {
    await A.click('#bandBtn');
    await A.until(`return !!document.querySelector('.pop.ctx [role=menuitem]')`);
    await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.includes(${JSON.stringify(b.name)})).click()`);
    return inBand(b.slug);
  };

  // ---------- band 1: a take, a song, the take playing and a half comment ----------
  await A.size(1440, 900);
  await A.go(`/b/${one.slug}/vandaag`);
  const take = await A.ev(wav(TAKE, 40));
  const song = (await A.ev(`return (await fetch('/api/b/${one.slug}/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:${JSON.stringify(`Title: ${SONG}\nTempo: 120\n\n[Couplet]\nC G\n${LYRIC}\nAm F\nlaag water\n\n[Refrein]\nF G\nnog een regel\n`)}})})).json()`)).id;
  check(take > 0 && song > 0, 'band 1 has its take and song', { take, song });
  await A.until(`return (await (await fetch('/api/b/${one.slug}/recordings/${take}')).json()).state!=='uploading'`, 20000);
  await A.go(`/b/${one.slug}/opnames/${take}`);
  await A.until(`return !!document.querySelector('#rPlay')`, 10000);
  await A.click('#rPlay');
  check(await A.until(`return !recAudio.paused&&recAudio.currentTime>0`, 8000), 'band 1: the take plays');
  await A.ev(`recAudio.currentTime=14`);
  await A.until(`return recAudio.currentTime>=14`);
  await A.click('[data-a=cmnew]');
  await A.until(`return !!${field}`);
  await A.ev(`const t=${field};t.value=${JSON.stringify(DRAFT)};t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await sleep(300);

  // ---------- switch to band 2 with the band chip ----------
  check(await viaChip(two), 'band chip: band 2 opens', await A.ev(`return location.pathname`));
  await sleep(800);
  check(await A.ev(`return recAudio.paused&&!recAudio.currentSrc`), 'band 2: the take stopped (everything stops on a switch)');
  const seen = await A.ev(visible);
  check(MARKS.every(m => !seen.includes(m)), 'band 2: none of band 1\'s take, song, lyric or draft in the page or its attributes', MARKS.filter(m => seen.includes(m)));
  const urls = await A.ev(`return performance.getEntriesByType('resource').map(e=>e.name)`);
  check(!urls.some(u => u.includes(`/api/b/${one.slug}/`)), 'band 2: no request to band 1', urls.filter(u => u.includes(`/api/b/${one.slug}/`)));
  const reads = await A.ev(`return window.__reads`);
  const foreign = reads.filter(k => k.startsWith(`akkoord.draft.${ownerOne}.`) || k.startsWith(`akkoord.resume.${ownerOne}`) || k.startsWith(`akkoord.songs.draft.${one.slug}.`));
  check(!foreign.length, 'band 2: no storage key of band 1 is read', foreign);
  const keys = await A.ev(`return Object.keys(localStorage)`);
  check(keys.includes(`akkoord.draft.${ownerOne}.take.${take}`), 'band 1\'s take comment is kept on the device, under band 1\'s key', keys.filter(k => k.startsWith('akkoord.draft') || k.startsWith('akkoord.resume')));
  check(!keys.some(k => (k.startsWith('akkoord.draft.') || k.startsWith('akkoord.resume.')) && !k.includes(ownerOne) && !k.includes(`${two.id}.${two.member}`) && !k.includes('scene.')), 'every draft and resume key carries its band and member', keys.filter(k => k.startsWith('akkoord.draft') || k.startsWith('akkoord.resume')));

  // Band 2's own take never shows band 1's draft, even under band 1's key for the same id.
  const other = await A.ev(wav('Oefensessie', 8));
  await A.ev(`localStorage.setItem('akkoord.draft.${ownerOne}.take.${other}',JSON.stringify({v:'NIET VOOR DEZE BAND',t:Date.now()}))`);
  await A.until(`return (await (await fetch('/api/b/${two.slug}/recordings/${other}')).json()).state!=='uploading'`, 20000);
  await A.go(`/b/${two.slug}/opnames/${other}`);
  await A.until(`return !!document.querySelector('#rPlay')`, 10000);
  await sleep(400);
  check(!(await A.ev(visible)).includes('NIET VOOR DEZE BAND') && !(await A.ev(`return !!${field}?.value`)), 'band 2\'s take: an empty composer, no text from another band\'s key');
  await A.ev(`localStorage.removeItem('akkoord.draft.${ownerOne}.take.${other}')`);

  // ---------- back to band 1: the offer, the draft ----------
  check(await viaChip(one), 'band chip: back in band 1');
  const offer = await A.until(`const m=document.getElementById('recMini');return m&&!m.hidden&&m.dataset.offer&&m.textContent`, 6000);
  check(!!offer && offer.includes('Verder luisteren') && /0:1[3-5]/.test(offer) && offer.includes(TAKE), 'back in band 1: Verder luisteren · m:ss for the take that was playing', offer);
  if (SHOTS) for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`);
    await A.size(w, h); await sleep(350);
    const r = await A.ev(`const r=recMini.getBoundingClientRect();return {l:r.left,r:r.right,b:r.bottom,w:innerWidth,h:innerHeight}`);
    check(r.l >= 0 && r.r <= r.w + 1 && r.b <= r.h + 1, `offer on screen at ${w}${dark ? ' dark' : ''}`, r);
    await A.shot(`${SHOTS}/bandswitch-offer-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await A.ev(`delete document.documentElement.dataset.theme`);
  await A.size(1440, 900);
  await A.click('#recMini [data-m=resume-rec]');
  const at = await A.until(`return !recAudio.paused&&recAudio.currentTime>0&&recAudio.currentTime`, 8000);
  check(at >= 13 && at <= 17, 'Verder luisteren: the take plays on from its second', at);
  check(await A.ev(`return !recMini.dataset.offer`), 'the offer makes way for the player');

  await A.go(`/b/${one.slug}/opnames/${take}`);
  check(await A.until(`return ${field}?.value===${JSON.stringify(DRAFT)}`, 8000), 'band 1\'s take: the half comment is back in its field');
  await A.go(`/b/${one.slug}/opnames/${take}`); // a plain reload keeps it too
  check(await A.until(`return ${field}?.value===${JSON.stringify(DRAFT)}`, 8000), 'a plain reload keeps the half comment');
  await A.ev(`${field}.closest('form').querySelector('[type=submit]').click()`);
  check(await A.until(`return document.getElementById('rCms').textContent.includes(${JSON.stringify(DRAFT)})&&!${field}?.value`, 8000), 'the comment posts');
  check(!(await A.ev(`return Object.keys(localStorage)`)).includes(`akkoord.draft.${ownerOne}.take.${take}`), 'posted: its draft is gone from the device');
  await A.ev(`document.querySelector('#recMini :is([data-m=x],[data-m=resume-x-rec])')?.click()`);

  // ---------- Meespelen: stops on a switch, Verder meespelen on return ----------
  await A.go(`/b/${one.slug}/liedjes/${song}`);
  await A.until(`return document.querySelector('#sLinks [data-play]')`, 8000);
  await A.click('#sLinks [data-play]');
  await A.until(`return document.querySelector('#dkSrc [data-src=metro]')`);
  await A.click('#dkSrc [data-src=metro]');
  if (!await A.until(`return document.getElementById('dkPlay')?.dataset.on==='true'`, 2500)) await A.click('#dkPlay');
  check(await A.until(`return document.getElementById('dkPlay')?.dataset.on==='true'`, 8000), 'Meespelen plays (metronome)');
  await sleep(4000);
  check(await viaChip(two), 'switch to band 2 while playing along');
  check(!(await A.ev(visible)).includes(SONG), 'band 2: nothing of the song played along with');
  check(await viaChip(one), 'back to band 1');
  const along = await A.until(`const m=document.getElementById('recMini');return m&&!m.hidden&&m.dataset.offer&&m.textContent`, 6000);
  check(!!along && /Verder meespelen bij (Couplet|Refrein)/.test(along) && along.includes(SONG), 'back in band 1: Verder meespelen bij {sectie}', along);
  if (SHOTS) for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`);
    await A.size(w, h); await sleep(350);
    const r = await A.ev(`const m=recMini,r=m.getBoundingClientRect(),b=m.querySelector('[data-m=resume-along]').getBoundingClientRect();return {l:r.left,r:r.right,b:r.bottom,w:innerWidth,h:innerHeight,tap:b.height}`);
    check(r.l >= 0 && r.r <= r.w + 1 && r.b <= r.h + 1 && r.tap >= 44, `Verder meespelen on screen and 44 px tall at ${w}${dark ? ' dark' : ''}`, r);
    await A.shot(`${SHOTS}/bandswitch-along-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await A.ev(`delete document.documentElement.dataset.theme`);
  await A.size(1440, 900);
  await A.click('#recMini [data-m=resume-along]');
  check(await A.until(`return location.pathname==='/b/${one.slug}/liedjes/${song}'&&document.getElementById('dkPlay')?.dataset.on==='true'`, 10000), 'Verder meespelen: the song opens and plays along again');
  await A.ev(`document.querySelector('#recMini [data-m=x]')?.click()`);

  // ---------- the band page's composer keeps its text ----------
  await A.go(`/b/${one.slug}/band/bandpagina#knCompose`);
  if (await A.until(`return !!document.querySelector('#knCompose textarea')`, 6000)) {
    await A.ev(`const t=document.querySelector('#knCompose textarea');t.value=${JSON.stringify(POST)};t.dispatchEvent(new Event('input',{bubbles:true}))`);
    await A.go(`/b/${one.slug}/band/bandpagina#knCompose`);
    check(await A.until(`return document.querySelector('#knCompose textarea')?.value===${JSON.stringify(POST)}`, 6000), 'Bandpagina: a half post survives a reload');
  } else check(false, 'Bandpagina: the composer is there');

  // ---------- sign-out warns about drafts, then clears them ----------
  await A.go(`/b/${one.slug}/opnames/${take}`);
  await A.click('[data-a=cmnew]');
  await A.until(`return !!${field}`);
  await A.ev(`const t=${field};t.value='nog een gedachte';t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await A.click('#whoBtn');
  await A.until(`return [...document.querySelectorAll('[role=menu] hr + [role=menuitem]')].at(-1)?.textContent.includes('Uitloggen')`);
  await A.ev(`[...document.querySelectorAll('[role=menu] hr + [role=menuitem]')].at(-1).click()`);
  const warn = await A.until(`const d=document.querySelector('dialog.dlg[open]');return d&&d.textContent`, 6000);
  check(!!warn && /concept/.test(warn), 'sign-out: warns that drafts stay on this device', warn);
  if (SHOTS) for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`);
    await A.size(w, h); await sleep(350);
    await A.shot(`${SHOTS}/bandswitch-signout-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`return location.pathname==='/'&&(await fetch('/api/me')).status===401`, 10000), 'signed out');
  const left = await A.ev(`return Object.keys(localStorage).filter(k=>k.startsWith('akkoord.draft.')||k.startsWith('akkoord.songs.draft.')||k.startsWith('akkoord.resume.'))`);
  check(!left.length, 'signed out: no drafts or resume points of this account left on the device', left);
  finish();
} catch (e) { finish(e) }
