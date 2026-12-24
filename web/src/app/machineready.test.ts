import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANGS, useLanguage, type Dict } from './i18n.ts';
import { readyHTML, readyKey, type Ready } from './machineready.ts';

const catalog = (lang: string): Dict => JSON.parse(readFileSync(new URL('../../i18n/' + lang + '.json', import.meta.url), 'utf8'));
useLanguage('nl', catalog('nl'));
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const opts = { stale: false, image: 'ghcr.io/stronk-dev/akkoord-machine:parts', when: () => '22 dec. 10:00', copyIcon: '' };
const gpu = { index: 0, name: 'NVIDIA GeForce RTX 3060', busy: 12, encode: 0, decode: 0, free: 10240, nvenc_used: 1, video: '', parts: '' };
const parts = (ok: boolean) => ({ script: true, python: true, models: [{ name: 'mel-roformer.fp16.onnx', ok: true }, { name: 'htdemucs_fp16weights.onnx', ok }] });
const ready = (r: Partial<Ready>): Ready => ({ at: 1, nvidia: 'ok', driver: '570.86.15', cuda: '12.8', nvenc_limit: 3, gpus: [gpu], ...r });

test('no report, no block: a NAS or an older machine', () => {
  assert.equal(readyHTML(undefined, opts), '');
  assert.equal(readyHTML(null, opts), '');
});

test('a ready GPU host: driver, CUDA, free sessions, both kinds can start, models in place', () => {
  const t = text(readyHTML(ready({ parts: parts(true) }), opts));
  for (const s of ['NVIDIA-stuurprogramma 570.86.15 · CUDA 12.8', 'GPU 0 · NVIDIA GeForce RTX 3060', '2 van 3 NVENC-sessies vrij', '11 GB vrij geheugen',
    'Video: kan nu', 'Partijen: kan nu', 'Partijen-modellen aanwezig (2 van 2)', 'Gemeten 22 dec. 10:00']) assert.ok(t.includes(s), s + ' in ' + t);
  assert.ok(!/warn/.test(readyHTML(ready({ parts: parts(true) }), opts)));
});

test('waiting: every session in use, the engine busy, too little memory, no counter', () => {
  let t = text(readyHTML(ready({ gpus: [{ ...gpu, nvenc_used: 3, video: 'sessions', parts: 'video' }] }), opts));
  assert.ok(t.includes('0 van 3 NVENC-sessies vrij') && t.includes('Video wacht: alle NVENC-sessies in gebruik') && t.includes('Partijen wachten: videoverwerking bezig'), t);
  t = text(readyHTML(ready({ gpus: [{ ...gpu, nvenc_used: -1, video: 'unknown', parts: 'memory' }] }), opts));
  assert.ok(t.includes('NVENC-sessies niet te tellen') && t.includes('Video wacht: geen meetgegevens') && t.includes('Partijen wachten: te weinig vrij geheugen'), t);
});

test('a missing model is named, with the line that fetches it', () => {
  const h = readyHTML(ready({ parts: parts(false) }), opts);
  assert.ok(text(h).includes('1 van 2 aanwezig. Nog nodig: htdemucs_fp16weights.onnx.'));
  assert.match(h, /<code>docker run --rm -v akkoord-models:\/opt\/akkoord-stems\/models --entrypoint python ghcr\.io\/stronk-dev\/akkoord-machine:parts /);
  assert.match(h, /data-copy-models/);
  assert.ok(text(readyHTML(ready({ parts: { ...parts(true), script: false } }), opts)).includes('Partijen-software ontbreekt'));
  assert.ok(text(readyHTML(ready({ parts: { ...parts(true), python: false } }), opts)).includes('Python voor Partijen ontbreekt'));
});

test('no driver visible, a driver that does not answer, the GPU switched off', () => {
  let t = text(readyHTML(ready({ nvidia: 'missing', gpus: [] }), opts));
  assert.ok(t.includes('Geen NVIDIA-stuurprogramma zichtbaar') && t.includes('--gpus all'), t);
  t = text(readyHTML(ready({ nvidia: 'failed', gpus: [] }), opts));
  assert.ok(t.includes('antwoordt niet') && t.includes('--gpus all'), t);
  assert.ok(text(readyHTML(ready({ nvidia: 'off', gpus: [] }), opts)).includes('-devices cpu'));
  assert.ok(text(readyHTML(ready({ gpus: [] }), opts)).includes('geen videokaart'));
});

test('out of contact: the last measurement is labelled, not shown as now', () => {
  const h = readyHTML(ready({}), { ...opts, stale: true });
  assert.ok(text(h).includes('Laatste meting 22 dec. 10:00. De machine meldt zich nu niet') && /data-stale/.test(h) && !text(h).includes('Gemeten'));
});

test('names are escaped', () => {
  assert.ok(!readyHTML(ready({ gpus: [{ ...gpu, name: '<img src=x>' }] }), opts).includes('<img'));
});

test('a redraw notices states, not the live load', () => {
  const a = ready({ parts: parts(false) });
  assert.deepEqual(readyKey(a), readyKey({ ...a, at: 99, gpus: [{ ...gpu, busy: 80, free: 1 }] }));
  assert.notDeepEqual(readyKey(a), readyKey({ ...a, gpus: [{ ...gpu, nvenc_used: 2 }] }));
  assert.notDeepEqual(readyKey(a), readyKey(ready({ parts: parts(true) })));
});

test('every readiness text exists in every language', () => {
  const keys = Object.keys(catalog('nl')).filter(k => k.startsWith('machReady.') || k === 'uiBeheer.machineParts' || k === 'uiBeheer.machineModels');
  assert.ok(keys.length >= 28);
  for (const lang of LANGS) { const d = catalog(lang); for (const k of keys) assert.ok(d[k]?.trim(), lang + ': ' + k) }
});
