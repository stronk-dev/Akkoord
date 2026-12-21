// Browser test of the song history (docs/UX.md §4b3 (edit model), decision 3): grips are
// part of each revision, revisions carry a kind and a label, the history
// compares two versions (text with chord changes, and the grips), and
// restoring goes through the Proberen bar and leaves an undo toast.
// usage: node test/e2e/history.mjs <baseURL> <invite>
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

const BODY = 'Title: Proefliedje\nKey: C\n\n[Couplet]\nC        G\nzing een lied\n';
const CHANGED = BODY.replace('C        G', 'C        Am');
const setSrc = (p, text) => p.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input'))`);
const doc = (p, id) => p.ev(`return (await fetch('/api/songs/${id}')).json()`);
const revs = (p, id) => p.ev(`return (await fetch('/api/songs/${id}/revisions')).json()`);
const cFrets = d => d?.sheet?.chords?.find(g => g.n === 'C')?.f?.join(',');

try {
  const A = await page(BASE);
  await A.join(INV, 'Anna');
  await A.go('/liedjes');
  await setSrc(A, BODY);
  const list = await A.until(`const l=await (await fetch('/api/songs')).json();return l.length===1&&l`);
  const id = list[0].id;
  await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(BODY)}`);

  if(await A.ev("return vSongs.dataset.edit!=='1'"))await A.click('#pEdit');
  // 1. A grip: pick a shape for C from the strip. That is a "grips" revision.
  await A.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
  await A.until(`return !!document.querySelector('#strip [data-sym="C"]')`);
  await A.click('#strip [data-sym="C"]');
  await A.until(`return document.getElementById('inspT').textContent==='C' && document.querySelectorAll('#inspB .gb').length>1`);
  await A.ev(`document.querySelectorAll('#inspB .gb')[0].click()`);
  let d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet&&d.sheet.chords.length===1&&d`);
  const first = cFrets(d);
  let r = await revs(A, id);
  check(first && r.length === 2 && r[0].kind === 'grips' && r[0].grips, 'a grip pick is a revision of kind grips', r);

  // 2. A chord in the text: a "text" revision of its own (the kind changed: no merge).
  await setSrc(A, CHANGED);
  await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(CHANGED)}`);
  r = await revs(A, id);
  check(r.length === 3 && r[0].kind === 'text' && r[1].kind === 'grips', 'then a chord in the text: two revisions with kinds', r.map(x => x.kind));

  // 3. Another grip for C: the current grips differ from those of revision 2.
  await A.click('#strip [data-sym="C"]');
  await A.until(`return document.getElementById('inspT').textContent==='C' && document.querySelectorAll('#inspB .gb').length>1`);
  await A.ev(`[...document.querySelectorAll('#inspB .gb')].find((b,i)=>i>0&&!b.classList.contains('cur')).click()`);
  d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet.chords[0].f.join(',')!==${JSON.stringify(first)}&&d`);
  const second = cFrets(d);
  r = await revs(A, id);
  check(second && second !== first && r.length === 4 && r[0].kind === 'grips', 'a second grip pick after the text: its own grips revision', r.map(x => x.kind));
  const gripsRev = r[2].id;

  // The library stays usable beside the old sheet while a selection loads.
  // Hold the real response to hit the interval before the chart is replaced.
  await A.ev(`const original=window.fetch;
    window.fetch=async (input,init)=>{
      const response=await original(input,init);
      if(new URL(input.url||input,location.href).pathname.endsWith('/songs/${id}')&&(init?.method||'GET')==='GET'){
        window.fetch=original;
        await new Promise(resolve=>window.releaseSheet=resolve);
      }
      return response;
    }`);
  await A.click(`#sList [data-k="b${id}"] b`);
  check(await A.until(`return !!window.releaseSheet &&
    !!document.querySelector('#sInfo').closest('[inert][aria-busy=true]') &&
    !document.querySelector('#sList').closest('[inert]')`), 'a pending selection blocks stale chart actions but not the song list');
  await A.ev(`window.releaseSheet?.();delete window.releaseSheet`);
  check(await A.until(`return !document.querySelector('#sInfo').closest('[inert],[aria-busy=true]')`), 'chart actions return as soon as the selection loads');

  // History: kinds are shown; compare the first grips revision with the current one.
  await A.click('#sInfo'); await A.click('.pop [data-a=versions]');
  await A.until(`return !!document.querySelector('#inspB [data-va=history]')`);
  await A.click('#inspB [data-va=history]');
  check(await A.until(`return document.querySelectorAll('#inspB [data-r]').length===4`), 'history lists four revisions');
  check(await A.ev(`return [...document.querySelectorAll('#inspB .hk')].map(e=>e.textContent).join(',')`) === 'Grepen,Tekst,Grepen,Tekst', 'history shows each revision kind');
  await A.click(`#inspB [data-r="${gripsRev}"]`);
  check(await A.until(`return document.getElementById('src').value===${JSON.stringify(BODY)} && document.getElementById('src').readOnly`), 'viewing an old revision shows its text, read-only');
  check(await A.until(`const c=document.querySelector('#histDiff .d-chord');return !!c && c.querySelector('del')?.textContent.trim()==='G' && c.querySelector('ins')?.textContent.trim()==='Am'`),
    'compare: the chord change is highlighted (G → Am)', await A.ev(`return document.getElementById('histDiff').innerHTML`));
  check(await A.until(`const l=document.querySelector('#histGrips .dgrips li.g-chg');return !!l && l.textContent.includes('C')`), 'compare: the grip change is listed', await A.ev(`return document.getElementById('histGrips').innerHTML`));
  // Any two: comparing against itself says so.
  await A.type('#histTo', String(gripsRev));
  check(await A.until(`return document.getElementById('histDiff').textContent.includes('Dezelfde versie')`), 'compare any two: the same version');

  // Restore: the Proberen bar first, nothing saved yet, the old grips on the sheet.
  const head = (await doc(A, id)).rev;
  await A.click('#histNote [data-h=restore]');
  check(await A.until(`const n=document.getElementById('histNote');return !n.hidden && n.classList.contains('trybar') && !!n.querySelector('[data-h=apply]') && !!n.querySelector('[data-h=back]')`), 'restore shows the Proberen bar (Terug / Terugzetten voor de band)');
  check((await doc(A, id)).rev === head, 'the preview saves nothing');
  // Terug leaves it as it was; try again.
  await A.click('#histNote [data-h=back]');
  check(await A.until(`return document.getElementById('histNote').hidden && document.getElementById('src').value===${JSON.stringify(CHANGED)}`), 'Terug: back to the current version');
  await A.click('#sInfo'); await A.click('.pop [data-a=versions]');
  await A.until(`return !!document.querySelector('#inspB [data-va=history]')`);
  await A.click('#inspB [data-va=history]');
  await A.until(`return !!document.querySelector('#inspB [data-r="${gripsRev}"]')`);
  await A.click(`#inspB [data-r="${gripsRev}"]`);
  await A.until(`return document.getElementById('src').readOnly`);
  await A.click('#histNote [data-h=restore]');
  await A.until(`return !!document.querySelector('#histNote [data-h=apply]')`);
  await A.click('#histNote [data-h=apply]');
  d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.rev!==${head}&&d`);
  check(d && d.body === BODY && cFrets(d) === first, 'Terugzetten voor de band: the old text and the old grips return', d && { body: d.body, c: cFrets(d) });
  r = await revs(A, id);
  check(r[0].kind === 'restore' && r[0].label.startsWith('Teruggezet naar'), 'a labelled restore revision', r[0]);
  check(await A.until(`return document.getElementById('src').value===${JSON.stringify(BODY)} && !document.getElementById('src').readOnly && document.getElementById('histNote').hidden`), 'the editor shows the restored version');

  // Undo: a new revision with the text and grips from before.
  check(await A.until(`const t=document.getElementById('toast');return t && !t.hidden && !!t.querySelector('button.undo')`), 'an undo toast');
  await A.click('#toast button.undo');
  d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.body===${JSON.stringify(CHANGED)}&&d`);
  check(d && cFrets(d) === second, 'undo brings back the text and grips from before the restore', d && { body: d.body, c: cFrets(d) });
  r = await revs(A, id);
  check(r.length === 6 && r[0].kind === 'restore' && r[0].label === 'Terugzetten ongedaan gemaakt', 'undo is a new labelled revision; nothing is lost', r.map(x => x.kind + ':' + x.label));
  check(await A.until(`return document.getElementById('src').value===${JSON.stringify(CHANGED)}`), 'the editor shows the undone state');
  await sleep(1500); // no stray autosave after the undo
  check((await revs(A, id)).length === 6, 'no extra autosave revision after the undo');
  finish();
} catch (e) { finish(e) }
