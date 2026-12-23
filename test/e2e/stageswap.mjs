// Quick swaps on stage (E90, segment C20: coverbands). The leader runs the set
// on Podium with Samen on; the phone follows. From Meer, two taps: replace the
// next song with a suggestion near its key and tempo, push it later, or skip
// it. A swap or Later is a new revision of the set (rule 4); Overslaan skips the song for tonight only and leaves the standing set as it is (S43) and the following
// phone shows the new next song without a tap. Undo restores the order. A follower gets no swap controls. Offline the swap still
// changes the leader's stage, is kept on the device and reaches the band as a
// revision when the network returns. Screens at 390 and 1440, light and dark;
// the last button of the Meer panel can be scrolled to and tapped.
import { check, sleep } from './cdp.mjs';
import { clipped, wrapped, widths } from './labels.mjs';

export async function stageSwap({ a, b, add, action, status, shots }) {
  const shot = async (p, name) => { if (shots) { await sleep(300); await p.shot(`${shots}/stageswap-${name}.png`) } };
  const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
  const body = (t, key, bpm) => `Title: ${t}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${bpm}\nDuur: 3:00\n\n[Couplet]\n${key} ${key}\nla la\n`;
  const ids = {};
  for (const [t, k, bpm] of [['Havenlicht', 'G', 120], ['Lantaarn', 'D', 104], ['Nachtbus', 'D', 100], ['Slotlied', 'C', 110], ['Ver weg', 'Ab', 140], ['Toegift', 'E', 120]]) {
    ids[t] = (await add(a, '/api/songs', { body: body(t, k, bpm) })).id;
    await a.ev(`await fetch('/api/songs/${ids[t]}',{method:'PATCH',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({status:'klaar'})})`);
  }
  const set = await add(a, '/api/setlists', { name: 'Kroeg zaterdag', items: [{ song: ids.Havenlicht }, { song: ids.Lantaarn, transpose: 2 }, { song: ids.Slotlied }, { break: true }, { song: ids.Toegift }] });
  const saved = p => p.ev(`const s=await (await fetch('/api/setlists/${set.id}')).json();return {rev:s.rev,items:s.items.map(x=>x.break?'P':String(x.song))}`);
  const order = (...names) => JSON.stringify(names.map(n => n === 'P' ? 'P' : String(ids[n])));
  // Narrow: Meer opens with the section on top. Wide: the strip's Wissel opens the panel. One tap either way.
  const panel = async p => {
    // A desk bar has its own Meer too (S51); the Wissel section lives in the phone sheet only at ≤1220.
    if (await p.ev("return document.getElementById('stageMore').offsetWidth>0&&!!document.getElementById('stageTools').popover")) {
      if (!await p.ev("return document.getElementById('stageTools').matches(':popover-open')")) await p.click('#stageMore');
    } else if (!await p.ev("return document.getElementById('stageSwap')?.classList.contains('open')")) await p.click('#stageSwap .swbtn');
    return p.until("const s=document.querySelector('#stageSwap .swbody');return !!s&&!s.closest('[hidden]')&&s.offsetHeight>0");
  };
  const nextTitle = p => p.ev("return document.getElementById('stageNextTitle').textContent");

  await a.ev("localStorage.removeItem('akkoord.stage.auto')"); await b.ev("localStorage.removeItem('akkoord.stage.auto')");
  await a.size(1440, 900); await b.size(390, 844);
  await a.go('/setlijsten/' + set.id); await b.go('/liedjes');
  await a.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await a.click('#lMain [data-a=playall]');
  check(await a.until("return !stage.hidden&&stageQ.textContent.startsWith('1/')"), 'stage swap: the set runs on Podium');
  await action(a, 'Sessie starten');
  check(await status(b, 'Lars leidt'), 'stage swap: the phone is invited');
  await action(b, 'Stil volgen');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/')&&stageNextTitle.textContent==='Lantaarn'"), 'stage swap: the phone follows the set, Lantaarn next');

  // S37: with Wissel in the strip, no label of the leader's bar is cut off at a desk width.
  for (const w of [1440, 1280, 1221]) {
    await a.size(w, 900); await sleep(250);
    const cut = await a.ev(clipped('#stageStrip'));
    check(cut.length === 0, `stage swap ${w}: no label in the bar is cut off (Wissel shown)`, cut);
    if (cut.length) for (const part of (await a.ev(widths('#stageStrip'))).match(/.{1,200}(\s|$)/g)) console.log('FAIL   widths ' + w + ': ' + part.trim());
    if (shots && w !== 1440) await shot(a, `strip-${w}`);
    if (shots && w === 1280) { await dark(a, true); await shot(a, 'strip-1280-dark'); await dark(a, false) }
  }
  await a.size(1440, 900); await sleep(250);

  // ---------- swap: Meer (1) → a suggestion (2) ----------
  check(await panel(a), 'stage swap 1440: one tap opens the next song\'s section');
  const sec = await a.ev(`const s=document.getElementById('stageSwap');return {head:s.querySelector('h3').textContent.replace(/\\s+/g,' ').trim(),sugg:[...s.querySelectorAll('[data-sw-song] b')].map(b=>b.textContent),acts:[...s.querySelectorAll('[data-sw]')].map(b=>b.dataset.sw),btn:document.querySelector('#stageSwap .swbtn').getBoundingClientRect().bottom<=innerHeight}`);
  check(/^Volgende: Lantaarn/.test(sec.head) && sec.btn, 'stage swap 1440: Wissel in the strip opens the next song\'s section', sec);
  check(sec.sugg[0] === 'Nachtbus' && !sec.sugg.includes('Havenlicht') && !sec.sugg.includes('Slotlied') && sec.sugg.length <= 4, 'stage swap 1440: suggestions near its key and tempo, none already in the set', sec);
  check(sec.acts.includes('later') && sec.acts.includes('skip'), 'stage swap 1440: Later and Overslaan', sec);
  await shot(a, 'panel-1440');
  await dark(a, true); await shot(a, 'panel-1440-dark'); await dark(a, false);
  const rev0 = (await saved(a)).rev;
  await a.ev(`window.__sess=[];const of=window.fetch;window.fetch=async(u,o)=>{const r=await of(u,o);if(String(u).includes('/live/sessions')&&o?.method==='POST'){const b=JSON.parse(o.body||'{}');window.__sess.push([b.action,b.base,b.target?.view,b.target?.rev,b.target?.index,r.status])}return r}`);
  await a.click(`#stageSwap [data-sw-song="${ids.Nachtbus}"]`);
  check(await a.until("return stageNextTitle.textContent==='Nachtbus'"), 'stage swap: two taps and Nachtbus is next on the leader\'s stage', await nextTitle(a));
  check(await a.until("return !document.getElementById('stageSwap').classList.contains('open')"), 'stage swap: the panel closes after the pick');
  const s1 = await a.until(`const s=await (await fetch('/api/setlists/${set.id}')).json();return s.rev>${rev0}&&s`);
  check(s1 && JSON.stringify(s1.items.map(x => x.break ? 'P' : String(x.song))) === order('Havenlicht', 'Nachtbus', 'Slotlied', 'P', 'Toegift') && !s1.items[1].transpose, 'stage swap: saved for the band as a new revision, the old gig key gone with the old song', s1?.items);
  check(await b.until("return stageNextTitle.textContent==='Nachtbus'", 8000), 'stage swap: the following phone shows Nachtbus next without a tap', [await nextTitle(b), await b.text('#samen'), await a.ev('return JSON.stringify(window.__sess.map(x=>[x[0],x[2],x[3],x[4],x[5]]))')]);
  await shot(b, 'follower-390');
  await dark(b, true); await shot(b, 'follower-390-dark'); await dark(b, false);
  // The follower has no swap controls.
  await b.ev("document.getElementById('stageMore').offsetWidth&&document.getElementById('stageMore').click()");
  check(await b.ev("const s=document.getElementById('stageSwap');return !s||s.hidden||!s.offsetHeight"), 'stage swap: a follower gets no swap controls');
  await b.ev("const t=document.getElementById('stageTools');if(t.matches(':popover-open'))t.hidePopover()");

  // ---------- later and skip, each two taps ----------
  await panel(a);
  await a.click('#stageSwap [data-sw=later]');
  check(await a.until("return stageNextTitle.textContent==='Slotlied'"), 'stage swap: Later puts the song after the next one', await nextTitle(a));
  check(await a.until(`const s=await (await fetch('/api/setlists/${set.id}')).json();return JSON.stringify(s.items.map(x=>x.break?'P':String(x.song)))===${JSON.stringify(order('Havenlicht', 'Slotlied', 'Nachtbus', 'P', 'Toegift'))}`), 'stage swap: Later is saved', await saved(a));
  check(await b.until("return stageNextTitle.textContent==='Slotlied'", 8000), 'stage swap: the phone follows Later', await nextTitle(b));
  await panel(a);
  const revSkip = (await saved(a)).rev;
  await a.click('#stageSwap [data-sw=skip]');
  check(await a.until("return stageNextTitle.textContent==='Nachtbus'"), 'stage swap: Overslaan takes the next song out for tonight', await nextTitle(a));
  check(await a.until("return /vanavond/.test(document.getElementById('toast').textContent)"), 'stage swap: the toast says the song is skipped for tonight', await a.text('#toast'));
  await sleep(800);
  const afterSkip = await saved(a);
  check(afterSkip.rev === revSkip && JSON.stringify(afterSkip.items) === order('Havenlicht', 'Slotlied', 'Nachtbus', 'P', 'Toegift'), 'stage swap: Overslaan leaves the standing set as it was (no revision, the song stays for the next gig)', afterSkip);
  check(await b.until("return stageNextTitle.textContent==='Nachtbus'", 8000), 'stage swap: the phone follows Overslaan', await nextTitle(b));
  // Undo from the toast: the song is back as next tonight, still no revision.
  check(await a.until("return [...document.querySelectorAll('#toast button')].some(x=>/Ongedaan/.test(x.textContent))"), 'stage swap: the toast offers undo');
  await a.ev("[...document.querySelectorAll('#toast button')].find(x=>/Ongedaan/.test(x.textContent)).click()");
  check(await a.until("return stageNextTitle.textContent==='Slotlied'"), 'stage swap: undo puts the skipped song back as next', await nextTitle(a));
  check((await saved(a)).rev === revSkip, 'stage swap: undoing a skip saves nothing either', await saved(a));
  check(await b.until("return stageNextTitle.textContent==='Slotlied'", 8000), 'stage swap: the phone follows the undo', await nextTitle(b));
  // Moving on: both stands open the swapped-in order.
  await a.click('#stageSkip');
  check(await b.until("return stageQ.textContent.startsWith('2/')&&stage.textContent.includes('Slotlied')", 8000), 'stage swap: the next song opens on the phone too');
  // Skipped tonight: Volgende goes past it, on both stands.
  await panel(a);
  await a.click('#stageSwap [data-sw=skip]');
  check(await a.until("return stageNextTitle.textContent==='Toegift'"), 'stage swap: after Overslaan the next song is the one after it', await nextTitle(a));
  check(await a.until("return stageQ.textContent.startsWith('2/4')"), 'stage swap: the slot counter leaves the song skipped tonight out (2/4, not 2/5)', await a.text('#stageQ'));
  check(await b.until("return stageQ.textContent.startsWith('2/4')", 8000), 'stage swap: the phone counts the same slots', await b.text('#stageQ'));
  await a.click('#stageSkip');
  check(await a.until("return stage.textContent.includes('Toegift')"), 'stage swap: Volgende jumps past the skipped song', await a.text('#stageQ'));
  check(await a.until("return stageQ.textContent.startsWith('4/4')"), 'stage swap: the last song is 4/4 with one song skipped tonight', await a.text('#stageQ'));
  check(await b.until("return stage.textContent.includes('Toegift')", 8000), 'stage swap: the phone lands on the same song', await b.text('#stageQ'));
  await a.click('#stagePrev');
  check(await a.until("return stage.textContent.includes('Slotlied')&&stageNextTitle.textContent==='Toegift'"), 'stage swap: going back passes over the skipped song too', await a.text('#stageQ'));
  // S55: the night's skips reach the band for Gespeeld afterwards; the undone skip of Slotlied does not.
  const tonight = await a.ev(`const n=new Date(),d=new Date(n.getFullYear(),n.getMonth(),n.getDate()-(n.getHours()<4?1:0),12);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  const skipsNow = `const r=await fetch('/api/setlists/${set.id}/skips?day='+${JSON.stringify(tonight)});return r.ok?(await r.json()).songs:r.status`;
  check(await a.until(`const s=await (async()=>{${skipsNow}})();return Array.isArray(s)&&s.length===1&&s[0]===${ids.Nachtbus}`, 8000), 'stage swap: tonight\'s skip of Nachtbus reached the band; the undone skip of Slotlied did not', await a.ev(skipsNow));
  check(JSON.stringify(await b.ev(skipsNow)) === JSON.stringify([ids.Nachtbus]), 'stage swap: the following phone reads the same skips', await b.ev(skipsNow));
  await action(a, 'Stoppen');

  // ---------- 390, offline: kept on the device, saved when the network returns ----------
  await a.size(390, 844);
  check(await panel(a), 'stage swap 390: Meer opens with the swap section');
  check(await a.ev("return document.querySelector('#stageTools>:not(#stageToolsHead):not([hidden])')?.id==='stageSwap'||[...document.querySelectorAll('#stageTools>:not(#stageToolsHead)')].filter(x=>x.offsetHeight).sort((x,y)=>x.getBoundingClientRect().top-y.getBoundingClientRect().top)[0]?.id==='stageSwap'"), 'stage swap 390: the section is the first thing in Meer');
  check(await a.ev("const t=document.getElementById('stageTools'),l=[...t.querySelectorAll('button')].filter(x=>x.offsetWidth).at(-1);l.scrollIntoView({block:'end'});const r=l.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return l.contains(hit)&&r.bottom<=innerHeight"), 'stage swap 390: the last button of the Meer panel can be scrolled to and tapped');
  await a.ev("document.getElementById('stageTools').scrollTop=0");
  check(await a.ev("const h=document.querySelector('#stageSwap h3').getBoundingClientRect(),hd=document.getElementById('stageToolsHead').getBoundingClientRect();return h.top>=hd.bottom-1&&h.height>0"), 'stage swap 390: the next song\'s line shows under the sheet\'s head');
  // S37: Deel dit nummer and every other button of the Meer sheet keep their label on one line, nothing cut off.
  check(await a.ev("return document.getElementById('stageShare').offsetWidth>0"), 'stage swap 390: Deel dit nummer is in the Meer sheet once the session stopped');
  const wrap = await a.ev(wrapped('#stageTools')), cutSheet = await a.ev(clipped('#stageTools'));
  check(wrap.length === 0 && cutSheet.length === 0, 'stage swap 390: every label in the Meer sheet on one line and whole (Deel dit nummer too)', { wrap, cutSheet });
  await shot(a, 'panel-390');
  await dark(a, true); await shot(a, 'panel-390-dark'); await dark(a, false);
  const swapIn = await a.ev("return document.querySelector('#stageSwap [data-sw-song]')?.dataset.swSong");
  const revOff = (await saved(b)).rev;
  await a.send('Network.enable');
  await a.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await a.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))");
  const wasNext = await nextTitle(a);
  await a.click(`#stageSwap [data-sw-song="${swapIn}"]`);
  check(await a.until(`return stageNextTitle.textContent!==${JSON.stringify(wasNext)}&&/zodra er verbinding is/.test(document.getElementById('toast').textContent)`), 'stage swap offline: the stage changes and the toast says it waits for the network', [await nextTitle(a), await a.text('#toast')]);
  check((await saved(b)).rev === revOff && await a.ev(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.set.stage.')&&k.endsWith('.${set.id}'))`), 'stage swap offline: nothing reached the band yet; the change is kept on this device');
  await a.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await a.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))");
  const back = await b.until(`const s=await (await fetch('/api/setlists/${set.id}')).json();return s.rev>${revOff}&&s.items.some(x=>String(x.song)===${JSON.stringify(swapIn)})&&s`, 10000);
  check(!!back, 'stage swap offline: back online the swap is saved as a new revision without a tap', await saved(b));
  check(await a.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.set.stage.')&&k.endsWith('.${set.id}'))`), 'stage swap offline: the device copy is gone once saved');
  await a.click('#stageX');
  await a.size(1440, 900);
}
