import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spoor, type Loop } from './spoor.ts';

// Fictional band De Wolven (UX §4ao).
const lid: Loop = {
  slug: 'de-wolven', band: 'De Wolven', mode: 'full',
  next: { step: 'uitzoeken', title: 'Kies je partij in Papieren vliegers', line: 'Gitaar nog open', href: '/liedjes/31', label: 'Naar het liedje', waits: true },
  steps: [
    { id: 'kiezen', count: 2, unit: 'voorstellen', hint: 'Stem over 2 voorstellen', href: '/overleg/onderwerpen', label: 'Overleg', mine: true, songs: [{ title: 'Koffie om drie', href: '/overleg/82', me: true }, { id: 41, title: 'Lichtjes langs de dijk', status: 'suggestie' }] },
    { id: 'uitzoeken', count: 2, unit: 'liedjes', hint: 'Papieren vliegers: gitaar nog open', href: '/liedjes?status=uitzoeken', label: 'Liedjes · Uitzoeken', mine: true, songs: [{ id: 31, title: 'Papieren vliegers', me: true }, { id: 32, title: 'Haven bij nacht' }] },
    { id: 'oefenen', count: 5, unit: 'liedjes', hint: 'Zoutwater: jij nog niet', href: '/oefenen', label: 'Oefenen', songs: [{ id: 21, title: 'Zoutwater' }, { id: 22, title: 'Avondrood' }, { id: 23, title: 'Kade 9' }] },
    { id: 'klaar', count: 14, unit: 'liedjes', hint: '14 in het repertoire', href: '/liedjes?status=klaar', label: 'Liedjes · Klaar', songs: [{ id: 1, title: 'Brug van glas' }], more: 8 },
    { id: 'spelen', count: 12, unit: 'in de set', hint: 'vr 25 dec · 10 van 12 klaar', href: '/setlijsten/7', label: 'Setlijst · Kerst', songs: [], gig: { day: 'vr 25 dec', set: 'Kerst in De Ruif', set_id: 7, klaar: 10, oefenen: 2, total: 12, kan: 4, open: 1 } },
    { id: 'terug', count: 3, unit: 'nieuwe opnames', hint: '3 nieuwe opnames', href: '/opnames/58', label: 'Opnames', songs: [{ title: 'Opname van do 17 dec', href: '/opnames/913' }] },
  ],
};

test('six stations, each a link to its home, songs one tap to the song', () => {
  const h = spoor(lid, { badge: 'Wacht op je' });
  assert.equal((h.match(/class="lpst/g) ?? []).length, 6);
  for (const s of lid.steps) assert.ok(h.includes(`class="lpdot" aria-label=`) && h.includes(`href="${s.href.replace('&', '&amp;')}"`), s.id);
  assert.ok(h.includes('href="/liedjes/31" class="lpchip me"'), 'your song is ringed');
  assert.ok(h.includes('href="/overleg/82"'), 'a proposal opens its thread');
  assert.ok(h.includes('>+1<') && h.includes('>+8<'), 'the rest as a count (Oefenen +1, Klaar 8 more)');
  assert.ok(h.includes('Jouw volgende stap') && h.includes('href="/liedjes/31" class="btn pri lpgo"'), 'the call-out and its button');
  assert.ok(/class="lpst you" data-step="uitzoeken"/.test(h), 'the step of the call-out is yours');
  assert.ok(h.includes('10 van 12 klaar · 4 ja, 1 open') && h.includes('width:83.3%'), 'the set card with its readiness bar');
  assert.ok(h.includes('takes gaan terug naar Instuderen') && h.includes('class="lptrav"'), 'the return and the traveller');
  assert.ok(h.includes('Muziek maken · Wacht op je'));
});

test('an invaller has three stations; an empty band a ghost line; another band keeps its path', () => {
  const inv = spoor({ ...lid, mode: 'invaller', steps: lid.steps.filter(s => ['oefenen', 'spelen', 'terug'].includes(s.id)) });
  assert.equal((inv.match(/class="lpst/g) ?? []).length, 3);
  assert.ok(inv.includes('takes gaan terug naar Instuderen') && !inv.includes('class="lptrav"'), 'no Klaar station, so no traveller');
  const ghost = spoor({ ...lid, mode: 'ghost', next: undefined, calm: { key: 'Zo werkt de lus', title: 'Hier lopen straks jullie liedjes rond' }, steps: lid.steps.map(s => ({ ...s, count: 0, songs: [], gig: undefined, more: 0 })) });
  assert.equal((ghost.match(/class="lpdot dim"/g) ?? []).length, 6);
  assert.ok(!ghost.includes('lpchip') && !ghost.includes('lptrav') && ghost.includes('<b class="lpn">—</b>') && !ghost.includes('Jouw volgende stap'));
  const other = spoor({ ...lid, multi: true, slug: 'koperkapel', band: 'Koperkapel' });
  assert.ok(other.includes('href="/b/koperkapel/liedjes/31" data-band-link') && other.includes('Muziek maken · Koperkapel'));
});

test('two bands: one tile with a band switcher, the tab band shown first', () => {
  const h = spoor({ ...lid, multi: true, alts: [{ ...lid, multi: true, slug: 'koperkapel', band: 'Koperkapel', mode: 'ghost', next: undefined }] });
  assert.equal((h.match(/<section/g) ?? []).length, 1);
  assert.ok(/<button type="button" class="lpband" data-band="de-wolven" aria-pressed="true">De Wolven<i class="lpwait"/.test(h), 'the tab band first, marked when it waits');
  assert.ok(h.includes('data-band="koperkapel" aria-pressed="false">Koperkapel</button>'));
  assert.ok(h.includes('<div class="lpview" data-band="de-wolven" data-mode="full">') && h.includes('<div class="lpview" data-band="koperkapel" data-mode="ghost" hidden>'));
  assert.ok(h.includes('<span class="tq">Muziek maken</span>'), 'the bands are in the switcher, not the title');
});
