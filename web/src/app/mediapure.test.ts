import test from 'node:test';
import assert from 'node:assert/strict';
import { preferLowVideo, nightKey, parseNight, sessionDay, isTonight, exifTime, jpegTaken, movTaken, clampView, zoomAt, swipeDir, swipeClose } from './mediapure.ts';

test('night keys round-trip and match the server (store.NightKey)', () => {
  assert.equal(nightKey('2026-12-12'), 'n2026-12-12__0');
  assert.equal(nightKey('2026-12-12', 'avond', 5), 'n2026-12-12_avond_5');
  assert.deepEqual(parseNight('n2026-12-12_avond_5'), { day: '2026-12-12', part: 'avond', event: 5 });
  assert.deepEqual(parseNight('n2026-12-12__0'), { day: '2026-12-12', part: '', event: 0 });
  assert.equal(parseNight('2026-12-12_avond'), null);
  assert.equal(parseNight('n2026-12-12_nacht_0'), null);
});

test('tonight: the session day runs until 04:00 the next morning', () => {
  assert.equal(sessionDay(new Date(2026, 11, 16, 20, 15)), '2026-12-16');
  assert.equal(sessionDay(new Date(2026, 11, 17, 1, 30)), '2026-12-16');
  assert.equal(sessionDay(new Date(2026, 11, 17, 4, 0)), '2026-12-17');
  assert.equal(sessionDay(new Date(2027, 0, 1, 2, 0)), '2026-12-31');
  assert.equal(isTonight('n2026-12-16_avond_7', new Date(2026, 11, 17, 0, 10)), true);
  assert.equal(isTonight('n2026-12-17__0', new Date(2026, 11, 17, 0, 10)), true); // a recording dated by the calendar after midnight
  assert.equal(isTonight('n2026-12-16_avond_7', new Date(2026, 11, 17, 9, 0)), false);
  assert.equal(isTonight('n2026-12-15_avond_7', new Date(2026, 11, 16, 20, 0)), false);
  assert.equal(isTonight('', new Date()), false);
});

test('EXIF time with and without an offset', () => {
  assert.equal(exifTime('2026:12:12 21:40:00', '+01:00'), Date.UTC(2026, 11, 12, 20, 40));
  assert.equal(exifTime('2026:12:12 21:40:00', '-05:00'), Date.UTC(2026, 11, 13, 2, 40));
  assert.equal(exifTime('2026:12:12 21:40:00'), new Date(2026, 11, 12, 21, 40).getTime());
  assert.equal(exifTime('0000:00:00 00:00:00'), 0);
});

// A JPEG head: SOI, APP1 Exif (big endian) with an Exif IFD holding DateTimeOriginal and OffsetTimeOriginal.
function jpegWithExif(): Uint8Array {
  const date = '2026:12:12 21:40:00\0', off = '+01:00\0';
  const t: number[] = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8];
  const u16 = (v: number) => [v >> 8, v & 255], u32 = (v: number) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  // IFD0 at 8: one entry (ExifIFD) -> 8 + 2 + 12 + 4 = 26
  t.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));
  // Exif IFD at 26: two entries -> 26 + 2 + 24 + 4 = 56
  t.push(...u16(2), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(56), ...u16(0x9011), ...u16(2), ...u32(7), ...u32(76), ...u32(0));
  for (const c of date + off) t.push(c.charCodeAt(0));
  const body = [...'Exif\0\0'].map(c => c.charCodeAt(0)).concat(t);
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...u16(body.length + 2), ...body, 0xff, 0xda, 0, 2]);
}

test('the capture time of a JPEG', () => {
  assert.equal(jpegTaken(jpegWithExif()), Date.UTC(2026, 11, 12, 20, 40));
  assert.equal(jpegTaken(new Uint8Array([0x89, 0x50])), 0);
});

test('the creation time of an MP4 (mvhd)', async () => {
  const box = (typ: string, body: number[]) => { const n = body.length + 8; return [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...[...typ].map(c => c.charCodeAt(0)), ...body] };
  const secs = (Date.UTC(2026, 11, 12, 20, 47, 30) - Date.UTC(1904, 0, 1)) / 1000;
  const mvhd = new Array(100).fill(0); mvhd[4] = secs >>> 24; mvhd[5] = (secs >> 16) & 255; mvhd[6] = (secs >> 8) & 255; mvhd[7] = secs & 255;
  const file = new Uint8Array([...box('ftyp', [...'qt  '].map(c => c.charCodeAt(0))), ...box('mdat', new Array(40).fill(1)), ...box('moov', box('mvhd', mvhd))]);
  const read = async (at: number, n: number) => file.subarray(at, at + n);
  assert.equal(await movTaken(read, file.length), Date.UTC(2026, 11, 12, 20, 47, 30));
  assert.equal(await movTaken(read, 10), 0);
});

test('zoom stays inside the picture and swipes need intent', () => {
  assert.deepEqual(clampView({ scale: 2, x: 500, y: -500 }, 400, 300), { scale: 2, x: 200, y: -150 });
  assert.deepEqual(clampView({ scale: 0.5, x: 10, y: 10 }, 400, 300), { scale: 1, x: 0, y: 0 });
  const z = zoomAt({ scale: 1, x: 0, y: 0 }, 2, 100, 0, 400, 300);
  assert.equal(z.scale, 2); assert.equal(z.x, -100); // the point under the finger stays put
  assert.equal(swipeDir(-120, 10, 200, false), 1);
  assert.equal(swipeDir(120, 10, 200, false), -1);
  assert.equal(swipeDir(-120, 10, 200, true), 0);
  assert.equal(swipeDir(-30, 0, 100, false), 0);
  assert.equal(swipeClose(5, 140, false), true);
  assert.equal(swipeClose(5, 140, true), false);
});

test('session videos respect the listener, data saver and slow links without a speed test', () => {
  assert.equal(preferLowVideo(true),true);
  assert.equal(preferLowVideo(false),false);
  for (const net of [{saveData:true},{effectiveType:'3g'},{effectiveType:'2g'},{downlink:1.75}]) assert.equal(preferLowVideo(false,net),true);
  assert.equal(preferLowVideo(false,{effectiveType:'4g',downlink:8}),false);
  assert.equal(preferLowVideo(false,{downlink:0}),false);
});
