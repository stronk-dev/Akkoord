// G25 B9 (S77), Jouw partij. Lies joins De Kraaien on alto sax; the band
// never had a sax and she has no roles yet. On the song she looks at the head:
// the chip reads "Jij: kies je partij"; it opens "Jouw partij in Zoutwater",
// where the sax is in the one list (two taps from the song), she joins the
// Bezetting by its own form (Direct opslaan or a proposal, two leden here) and
// writes her own Altsaxofoon lane at a section. The same entry: the section
// panel's "Mijn partij hier" and the editor's Partijen ▾ "+ Regel voor …". The
// Bezetting's add button reads "Iemand of een rol toevoegen".
// S92 (band leader's decision, 23 Dec 2026: "Invoeren zoals ze leest"): her
// sheet reads in E♭, so she types her lane as she reads it (F on the pad);
// the band's text gets it in concert pitch (G♯ in G), the tab editor shows it
// back as F, and an untouched Klaar leaves the text alone.
import { page, check, finish, sleep } from './cdp.mjs';
import { clipped } from './labels.mjs';
const [base, invite, second] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
const shot = async (p, name) => { if (shots) await p.shot(shots + '/eigenpartij-' + name + '.png') };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const song = `Title: Zoutwater
Key: G

[Couplet 1]
G         C
Het water staat hoog
D         G
de boten blijven thuis

[Refrein]
C         G
Zout op de lippen
D         G
zout in het haar

[Brug]
Em        C
Stil nu
D
wacht
`;
const own = '#ownPart[open] ';
const theme = async (p, dark) => { await p.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`); await sleep(150) };

try {
  const noor = await page(base);
  await noor.join(invite, 'Noor');
  await call(noor, 'PUT', '/api/planner/roles', { roles: ['zang', 'gitaar'] });
  const id = (await call(noor, 'POST', '/api/songs', { body: song })).j.id;
  const lies = await page(base);
  await lies.join(second, 'Lies');
  const me = (await call(lies, 'GET', '/api/me')).j.id;
  await lies.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  await lies.go('/liedjes/' + id);

  // The chip on the head always reads Jij: …; without a role, Jij: kies je partij, whole and tappable.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await lies.size(w, h); await sleep(250);
    const chip = await lies.until(`const b=document.getElementById('sRoles');if(!b||!b.offsetWidth)return;const r=b.getBoundingClientRect();
      return {text:b.textContent.trim(),inside:r.left>=0&&r.right<=innerWidth,hit:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),h:r.height,chev:b.querySelectorAll('.ic').length===2&&b.lastElementChild?.matches('.ic')&&b.lastElementChild.getBoundingClientRect().width>0}`, 8000);
    check(chip?.text === 'Jij: kies je partij' && chip.inside && chip.hit && chip.chev, `${w}: the head chip reads "Jij: kies je partij ▾" and can be tapped`, chip);
    const cut = await lies.ev(clipped('#sRoles'));
    check(!cut.length, `${w}: the chip's words are whole`, cut);
    for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `chip-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(lies, false);
  }

  // Tap 1: the chip opens Jouw partij in Zoutwater. Tap 2: the one list, with the alto sax under Blazers.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await lies.size(w, h); await sleep(200);
    await lies.click('#sRoles');
    const sheet = await lies.until(`const d=document.querySelector('${own}');if(!d)return;const s=d.querySelector('#opInst');
      const alto=[...s.querySelectorAll('optgroup')].find(g=>[...g.children].some(o=>o.value==='altsaxofoon'));
      const r=d.getBoundingClientRect(),sr=s.getBoundingClientRect();
      return {title:d.querySelector('h2').textContent,select:!!s.offsetWidth&&!s.closest('details:not([open])'),group:alto?.label,
        fits:r.left>=-1&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1,inView:sr.top>=0&&sr.bottom<=innerHeight,
        pick:d.textContent.includes('Kies eerst wat je speelt'),noBezetting:!document.querySelector('.songRoles[open]')}`, 6000);
    check(sheet?.title === 'Jouw partij in Zoutwater' && sheet.noBezetting, `${w}: the chip opens "Jouw partij in Zoutwater", not the Bezetting`, sheet);
    check(sheet?.select && sheet.inView && sheet.group === 'Blazers' && sheet.fits, `${w}: what you play is one list in view, the alto sax under Blazers (2 taps from the song)`, sheet);
    check(sheet?.pick, `${w}: without an instrument the sheet asks to choose it first`, sheet);
    for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `sheet-empty-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(lies, false);
    await lies.type('#opInst', 'altsaxofoon');
    const chosen = await lies.until(`const d=document.querySelector('${own}');const j=d?.querySelector('[data-own=join]');if(!j)return;
      return {join:j.textContent.trim(),fact:d.querySelector('.opFact')?.textContent,write:[...d.querySelectorAll('[data-own=write]')].map(b=>b.textContent.trim())}`);
    check(chosen?.join === 'Toevoegen als Altsaxofoon' && /nog niet in de bezetting/.test(chosen.fact), `${w}: not in the Bezetting yet, "Toevoegen als Altsaxofoon"`, chosen);
    check(chosen?.write?.[0]?.startsWith('Altsaxofoon-regel schrijven bij') && chosen.write.some(t => t === 'Brug'), `${w}: write an Altsaxofoon lane at the section in view, or another`, chosen);
    for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `sheet-sax-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(lies, false);
    if (w === 390) { await lies.click(own + '.ovClose'); await lies.until(`return !document.querySelector('${own}')`) }
  }

  // Toevoegen als Altsaxofoon: the Bezetting's own form, prefilled, with the band's choice Direct opslaan or a proposal.
  await lies.click(own + '[data-own=join]');
  const form = await lies.until(`const f=document.querySelector('.songRoles[open] form');if(!f)return;
    return {label:f.querySelector('[name=label]').value,inst:f.querySelector('select[name=instrument]').value,me:f.querySelector('select[data-member="${me}"]').value,
      modes:[...f.querySelectorAll('[name=mode]')].map(r=>r.value+(r.checked?'*':''))}`, 6000);
  check(form?.label === 'Altsaxofoon' && form.inst === 'altsaxofoon' && form.me === 'yes', 'Toevoegen opens the Bezetting form with Altsaxofoon and me on it', form);
  check(form?.modes?.join() === 'now*,later', 'the band\'s rule: Direct opslaan (chosen) or as a proposal', form);
  await shot(lies, 'join-form-1440');
  await lies.click('.songRoles[open] form [type=submit]');
  const saved = await lies.until(`const r=await (await fetch('/api/songroles/${id}')).json();return r.parts.find(p=>p.instrument==='altsaxofoon'&&p.players.some(a=>a.id===${me}))`, 6000);
  check(!!saved, 'Lies is on the song\'s Altsaxofoon part', saved);
  const add = await lies.until(`return document.querySelector('.songRoles[open] [data-role=add]')?.textContent.trim()`);
  check(add === 'Iemand of een rol toevoegen', 'the Bezetting\'s add button reads "Iemand of een rol toevoegen"', add);
  await lies.click('.songRoles[open] [data-close]');
  check(await lies.until(`return document.getElementById('sRoles').textContent.trim()==='Jij: Altsaxofoon'`, 6000), 'the chip now reads "Jij: Altsaxofoon"', await lies.ev(`return sRoles.textContent`));

  // Write her lane at the Brug: the tab editor on her part, then the lane in the song text under [Brug].
  await lies.click('#sRoles');
  check(await lies.until(`return !!document.querySelector('${own}[data-own=write]')`), 'after joining the sheet offers her own lines');
  check(await lies.ev(`return document.querySelector('${own}').textContent.includes('Je staat in de bezetting')&&!document.querySelector('${own}[data-own=join]')`), 'in the Bezetting: no Toevoegen');
  await shot(lies, 'sheet-joined-1440');
  // In the Bezetting as Altsaxofoon her sheet reads in E♭ (J85, her own view): she still writes her
  // lane, as she reads it, and the sheet says Akkoord converts it to the band's key (S92).
  const says = await lies.ev(`return [document.querySelector('${own}[data-own-lines]').textContent,document.getElementById('vSongs').classList.contains('transformed')]`);
  check(/zoals je hem op je blad leest/.test(says[0]) && /toonsoort van de band/.test(says[0]) && !/klinkend/.test(says[0]) && says[1],
    'her sheet in E♭: the sheet says she writes as she reads and Akkoord converts it to the band\'s key', says);
  const writes = await lies.ev(`return [...document.querySelectorAll('${own}[data-own=write]')].map(b=>b.textContent.trim())`);
  const at = writes.findIndex(t => t === 'Brug' || t.endsWith(' bij Brug'));
  check(at >= 0, 'the sheet offers the Brug for a new lane', writes);
  await lies.ev(`document.querySelectorAll('${own}[data-own=write]')[${at}].click()`);
  const editor = await lies.until(`const d=document.getElementById('tabEdit');return d?.open&&document.getElementById('tgPart')?.value`, 6000);
  check(editor === 'Altsaxofoon', 'the tab editor opens on her part, Altsaxofoon', editor);
  const pitchNote = await lies.ev(`return document.querySelector('#tabEdit .tgpitch')?.textContent`);
  check(pitchNote === 'Zoals op je blad, in E. De band krijgt het in G.', 'the tab editor says she types as on her sheet (in E) and the band gets it in G', pitchNote);
  const preview = await lies.ev(`return document.querySelector('#tabEdit .tgpreview pre')?.textContent.split('\\n')[0]`);
  check(/C#m/.test(preview || '') && !/\bEm\b/.test(preview || ''), 'the preview shows the Brug\'s chords as her sheet does (C#m, not Em)', preview);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await lies.size(w, h); await sleep(250);
    const cut = await lies.ev(clipped('#tabEdit .tgpitch'));
    check(!cut.length, `${w}: the tab editor's pitch line is whole`, cut);
    for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `tabedit-asread-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(lies, false);
  }
  // One note on the pad (a note grid for a wind part), then Klaar.
  check(await lies.ev(`const k=document.querySelector('#tabEdit .tgpad [data-k="F"]');if(!k)return false;k.click();return true`), 'her part opens as a note grid with a pad', await lies.ev(`return [...document.querySelectorAll('#tabEdit .tgpad [data-k]')].map(b=>b.dataset.k).slice(0,12)`));
  await lies.click('#tabEdit [data-a=ok]');
  const body = await lies.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;const brug=b.slice(b.indexOf('[Brug]'));return brug.includes('\\nAltsaxofoon:\\n')&&b`, 8000);
  check(!!body, 'an Altsaxofoon: lane is in the song text under [Brug]', body || await lies.ev(`return [document.querySelector('.toast,#toast')?.textContent, document.getElementById('tabEdit')?.open]`));
  // S92: F as she reads it on her E♭ sheet is G♯ in the band's text (concert pitch, key G), and F again on her sheet.
  const laneLine = body ? body.slice(body.indexOf('[Brug]')).split('\n').find((l, i, a) => a[i - 1] === 'Altsaxofoon:') : '';
  check(/^\|\s*G#(\s|\|)/.test(laneLine || '') && !/\bF\b/.test(laneLine || ''), 'her F is saved as G# (concert pitch in G) in the band\'s text', laneLine);
  const onSheet = await lies.until(`const lb=[...document.querySelectorAll('#pages .ak-part')].find(e=>e.textContent.includes('Altsaxofoon'));if(!lb)return;
    const n=lb.nextElementSibling;return n&&n.textContent.replace(/\s+/g,' ').trim()`, 6000);
  check(/^\|? ?F\b/.test(onSheet || '') && !/G#|G♯/.test(onSheet || ''), 'her sheet shows the lane as she typed it: F', onSheet);

  // The sheet lists her lane to open; the section panel and the editor offer the same entry.
  await lies.click('#sRoles');
  const lane = await lies.until(`return [...document.querySelectorAll('${own}[data-own=lane]')].map(b=>b.textContent.trim())`);
  check(lane?.[0] === 'Brug · bewerken', 'Je eigen regels lists "Brug · bewerken"', lane);
  // Brug · bewerken opens her lane in her pitch (F); Klaar without a change leaves the band's text as it was.
  await lies.click(own + '[data-own=lane]');
  const cells = await lies.until(`const d=document.getElementById('tabEdit');if(!d?.open)return;return [...d.querySelectorAll('.tgx span')].map(s=>s.textContent)`, 6000);
  check(cells?.[0] === 'F' && !cells.includes('G#'), 'the tab editor opens her lane as she reads it: F', cells);
  await lies.click('#tabEdit [data-a=ok]');
  await lies.until(`return !document.getElementById('tabEdit')?.open`);
  await sleep(800);
  const again = await lies.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`);
  check(again === body, 'an untouched Klaar leaves the band\'s text as it was', again);
  await lies.click('#sRoles');
  await lies.until(`return !!document.querySelector('${own}[data-own=lane]')`);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `sheet-lane-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.click(own + '.ovClose');
  await lies.ev(`[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith('Refrein')).click()`);
  const tile = await lies.until(`return [...document.querySelectorAll('#secBar .sb-tile')].map(b=>b.textContent.trim())`);
  check(tile?.includes('Mijn partij hier'), 'the section panel offers "Mijn partij hier"', tile);
  await shot(lies, 'secbar-1440');
  await lies.ev(`[...document.querySelectorAll('#secBar .sb-tile')].find(b=>b.textContent.trim()==='Mijn partij hier').click()`);
  check(await lies.until(`return document.getElementById('tabEdit')?.open&&tgPart.value==='Altsaxofoon'`, 6000), 'Mijn partij hier opens a lane for her part at the Refrein');
  await lies.click('#tabEdit [data-a=cancel]');
  await lies.until(`return !document.getElementById('tabEdit')?.open`);
  await lies.click('#pEdit');
  await lies.until(`return !!document.getElementById('edParts')?.offsetWidth`, 6000);
  await lies.click('#edParts');
  const items = await lies.until(`const m=[...document.querySelectorAll('.pop [role=menuitem]')].map(b=>b.textContent.trim());return m.length&&m`);
  check(items?.[0]?.startsWith('+ Regel voor Altsaxofoon'), 'the editor\'s Partijen ▾ starts with "+ Regel voor Altsaxofoon"', items);
  await shot(lies, 'edparts-1440');
  finish();
} catch (e) { finish(e) }
