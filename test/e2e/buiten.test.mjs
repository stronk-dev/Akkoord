// Unit tests of the outside-app helpers (buiten-lib.mjs), without a browser
// or a server: node --test test/e2e/buiten.test.mjs (go test ./test/e2e/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { metaTags, visibleText, imageInfo, leaks, icsLint, icsEvents, icsEntryProblems, icsText, shareLineProblems, shareLine, mailHeaderProblems, mailLinks } from './buiten-lib.mjs';

const png = (w, h) => {
  const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return Buffer.concat([b, deflateSync(Buffer.alloc(1))]);
};
// A minimal JPEG: SOI, an APP0 segment, then SOF0 with height and width.
const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);

test('metaTags reads property and name in any attribute order, decoding entities', () => {
  const m = metaTags(`<title>Lantaarn &amp; zo</title><meta content="Kadelicht · De Wolven" property="og:title"><meta property='og:description' content='Studio &#183; 3:12'><meta name="twitter:card" content="summary_large_image"><meta property="og:title" content="tweede">`);
  assert.equal(m['og:title'], 'Kadelicht · De Wolven');
  assert.equal(m['og:description'], 'Studio · 3:12');
  assert.equal(m['twitter:card'], 'summary_large_image');
  assert.equal(m.title, 'Lantaarn & zo');
});

test('visibleText drops script, style and tags', () => {
  assert.equal(visibleText('<style>p{}</style><p>Hallo <b>daar</b></p><script>geheim()</script>'), 'Hallo daar');
});

test('imageInfo reads PNG and JPEG sizes', () => {
  assert.deepEqual(imageInfo(png(1200, 630)), { type: 'png', width: 1200, height: 630 });
  assert.deepEqual(imageInfo(jpeg(1200, 630)), { type: 'jpeg', width: 1200, height: 630 });
  assert.equal(imageInfo(Buffer.from('<svg/>')).type, '');
});

test('leaks finds whole words only, case-insensitive', () => {
  assert.deepEqual(leaks('Vlinderkoorts op de kade', ['vlinderkoorts', 'kad', 'Anna']), ['vlinderkoorts']);
  assert.deepEqual(leaks('Annabel speelt', ['Anna']), []);
});

const CAL = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Voorbeeld//NL', 'BEGIN:VTIMEZONE', 'TZID:Europe/Amsterdam', 'END:VTIMEZONE',
  'BEGIN:VEVENT', 'UID:event-1@voorbeeld', 'DTSTAMP:20270101T120000Z', 'DTSTART;TZID=Europe/Amsterdam:20270114T203000',
  'DTEND;TZID=Europe/Amsterdam:20270114T230000', 'SUMMARY:Optreden · De Wolven', 'LOCATION:De Kroeg\\, Utrecht',
  'URL:https://voorbeeld.nl/afspraak/1', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');

test('icsLint accepts a complete calendar and names what a strict one refuses', () => {
  assert.deepEqual(icsLint(CAL), []);
  assert.ok(icsLint(CAL.replace(/\r\n/g, '\n')).includes('a line ends without CR'));
  assert.ok(icsLint(CAL.replace('BEGIN:VTIMEZONE\r\nTZID:Europe/Amsterdam\r\nEND:VTIMEZONE\r\n', '')).some(p => /without a VTIMEZONE/.test(p)));
  assert.ok(icsLint(CAL.replace('DTSTAMP:20270101T120000Z\r\n', '')).includes('event-1@voorbeeld: no DTSTAMP'));
  assert.ok(icsLint(CAL.replace('SUMMARY:Optreden', 'SUMMARY:' + 'x'.repeat(80))).some(p => /octets/.test(p)));
});

test('icsEntryProblems wants a zoned start and end, the place and a URL', () => {
  const [ev] = icsEvents(CAL);
  assert.deepEqual(icsEntryProblems(ev, { place: 'De Kroeg', url: 'https://voorbeeld.nl/' }), []);
  assert.equal(icsText(ev.props.LOCATION), 'De Kroeg, Utrecht');
  const [floating] = icsEvents(CAL.replace(/;TZID=Europe\/Amsterdam/g, '').replace('URL:https://voorbeeld.nl/afspraak/1\r\n', '').replace(/DTEND:[^\r]*/, 'DURATION:PT3H'));
  assert.deepEqual(icsEntryProblems(floating), ['DTSTART 20270114T203000 has no TZID (floating time)', 'no DTEND (only DURATION)', 'no URL']);
});

test('shareLineProblems wants the local day, the time, the place and a deep link', () => {
  const base = 'https://voorbeeld.nl', want = { day: '2027-01-14', time: '19:30', place: 'Oefenhok Noord', base, path: '/afspraak/7' };
  assert.deepEqual(shareLineProblems('Repetitie do 14 jan · 19:30 · Oefenhok Noord · Kun je? https://voorbeeld.nl/b/wolven/afspraak/7', want), []);
  assert.deepEqual(shareLineProblems('Rehearsal Thu 14 Jan · 19:30 · Oefenhok Noord https://voorbeeld.nl/afspraak/7', { ...want, locale: 'en-GB' }), []);
  assert.deepEqual(shareLineProblems('Repetitie 2027-01-14 https://elders.nl/x', want),
    ['an ISO date', 'no weekday (do) in nl', 'no time (19:30)', 'no place (Oefenhok Noord)', 'a link to another host: https://elders.nl/x']);
  assert.equal(shareLine({ share: { title: 'Kadelicht', text: '', url: base + '/p/x' } }), 'Kadelicht https://voorbeeld.nl/p/x');
});

test('mailHeaderProblems wants one-click unsubscribe and a link home', () => {
  const base = 'https://voorbeeld.nl', h = { 'List-Unsubscribe': `<${base}/m/u/abc>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
  const m = { subject: 'De Wolven: verplaatst', text: `Zie ${base}/planner/2027-01?event=2\n`, hdr: k => h[k] || '' };
  assert.deepEqual(mailHeaderProblems(m, base), []);
  assert.deepEqual(mailLinks(m, base), [base + '/planner/2027-01?event=2']);
  delete h['List-Unsubscribe-Post'];
  assert.deepEqual(mailHeaderProblems({ ...m, text: '' }, base), ['no List-Unsubscribe-Post: List-Unsubscribe=One-Click', 'no text part', 'no link to this server in the text part']);
});
