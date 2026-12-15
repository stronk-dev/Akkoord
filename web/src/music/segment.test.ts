import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SR, HOP, analyze, classify, propose, regions, peaks, skipTarget, stepChapter, chapterAt, tidy, splitAt, mergeNext, subtract, addSpan,
  assignSetlist, complement, rescale, parseWav, wavToMono, Resampler, frameAt, frameSync, flatness, Analyzer, type Label,
} from './segment.ts';

// ---------- synthetic signals (seeded, so the tests are stable) ----------
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 } }
const floor = (n: number, r: () => number, amp = 0.0005) => Float32Array.from({ length: n }, () => (r() * 2 - 1) * amp);

/** A band: a sustained chord with harmonics (changing every 2 s), kick and snare as decaying noise bursts at 120 BPM, hi-hats on eighths. */
function music(sec: number, seed = 1): Float32Array {
  const r = rng(seed), n = Math.round(sec * SR), x = floor(n, r);
  const chords = [[110, 138.6, 164.8], [98, 123.5, 146.8], [87.3, 110, 130.8], [82.4, 103.8, 123.5]];
  for (let i = 0; i < n; i++) {
    const t = i / SR, ch = chords[Math.floor(t / 2) % chords.length];
    let s = 0;
    for (const f of ch) for (let h = 1; h <= 4; h++) s += (0.05 / h) * Math.sin(2 * Math.PI * f * h * t);
    s += 0.06 * Math.sin(2 * Math.PI * ch[0] * 4 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.5 * t)); // a lead line
    const beat = t % 0.5, eighth = t % 0.25;
    s += (beat < 0.12 ? Math.exp(-beat * 30) * (0.35 * Math.sin(2 * Math.PI * 55 * beat) + 0.25 * (r() * 2 - 1)) : 0);
    s += (eighth < 0.04 ? Math.exp(-eighth * 90) * 0.08 * (r() * 2 - 1) : 0);
    x[i] += s;
  }
  return x;
}

/** Talk: syllables (voiced buzz or noise) of 100..250 ms with short gaps, phrases of 3..8 syllables, pauses of 0.3..0.9 s. */
function talk(sec: number, seed = 2, noisy = false): Float32Array {
  const r = rng(seed), n = Math.round(sec * SR), x = floor(n, r);
  let i = Math.round(r() * 0.3 * SR);
  while (i < n) {
    const syl = 3 + Math.floor(r() * 6);
    for (let k = 0; k < syl && i < n; k++) {
      const len = Math.round((0.1 + r() * 0.15) * SR), f0 = 100 + r() * 80, amp = 0.15 + r() * 0.2;
      let ph = 0;
      for (let j = 0; j < len && i + j < n; j++) {
        const env = Math.sin((Math.PI * j) / len) ** 2, f = f0 * (1 + 0.1 * Math.sin((Math.PI * j) / len));
        ph += f / SR;
        const v = noisy ? r() * 2 - 1 : 2 * (ph % 1) - 1;
        x[i + j] += amp * env * v * 0.6;
      }
      i += len + Math.round((0.04 + r() * 0.08) * SR);
    }
    i += Math.round((0.3 + r() * 0.6) * SR);
  }
  return x;
}
const silence = (sec: number, seed = 3) => floor(Math.round(sec * SR), rng(seed), 0.0003);
const cat = (...xs: Float32Array[]) => { const out = new Float32Array(xs.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of xs) { out.set(x, o); o += x.length } return out };
const share = (ls: Label[], l: Label, from = 0, to = ls.length) => ls.slice(from, to).filter(x => x === l).length / (to - from);
const w = (sec: number) => Math.round(sec / HOP);

test('flatness: a sine is tonal, noise is flat', () => {
  const sine = Float32Array.from({ length: 256 }, (_, i) => Math.sin(2 * Math.PI * 440 * i / SR));
  const r = rng(9), noise = Float32Array.from({ length: 256 }, () => r() * 2 - 1);
  assert.ok(flatness(sine) < 0.05, `sine ${flatness(sine)}`);
  assert.ok(flatness(noise) > 0.4, `noise ${flatness(noise)}`);
});

test('a band playing is music', () => {
  const a = analyze(music(60)), ls = classify(a);
  assert.equal(a.duration, 60);
  assert.ok(share(ls, 'music') > 0.9, `music share ${share(ls, 'music')} lefr ${a.lefr[40]} beat ${a.beat[40]} flat ${a.flat[40]}`);
});

test('talking is talk, voiced or noisy', () => {
  for (const noisy of [false, true]) {
    const a = analyze(talk(60, 2, noisy)), ls = classify(a);
    assert.ok(share(ls, 'music') < 0.1, `noisy=${noisy}: music share ${share(ls, 'music')} lefr ${a.lefr[40]} beat ${a.beat[40]} flat ${a.flat[40]}`);
  }
});

test('the quiet between is silence (next to music)', () => {
  const ls = classify(analyze(cat(music(20), silence(20))));
  assert.ok(share(ls, 'silence', w(21), w(40)) > 0.95, `silence share ${share(ls, 'silence', w(21), w(40))}`);
});

test('a session: talk, a song, silence, talk -> one chapter and skips around it', () => {
  const x = cat(talk(20), music(60), silence(10), talk(20, 5)), a = analyze(x);
  const { chapters, skips } = propose(classify(a), a.duration);
  assert.equal(chapters.length, 1, JSON.stringify(regions(classify(a))));
  assert.ok(Math.abs(chapters[0].start - 20) < 3 && Math.abs(chapters[0].end - 80) < 3, JSON.stringify(chapters));
  assert.equal(chapters[0].title, 'Nummer 1');
  assert.equal(skips.length, 2);
  assert.equal(skips[0].start, 0);
  assert.equal(skips[0].end, chapters[0].start);
  assert.equal(skips[1].start, chapters[0].end);
  assert.equal(skips[1].end, 110);
});

test('a short break inside a song is merged; short noodling is no chapter', () => {
  let a = analyze(cat(music(50), talk(5), music(50, 4)));
  let p = propose(classify(a), a.duration);
  assert.equal(p.chapters.length, 1, JSON.stringify(p));
  a = analyze(cat(talk(20), music(30), talk(20, 6)));
  p = propose(classify(a), a.duration);
  assert.equal(p.chapters.length, 0, JSON.stringify(p));
  assert.deepEqual(p.skips, [{ start: 0, end: 70 }]);
});

test('streaming in odd blocks gives the same analysis', () => {
  const x = cat(talk(10), music(10)), whole = analyze(x), s = new Analyzer();
  for (let i = 0; i < x.length; i += 1000 + (i % 7)) s.push(x.subarray(i, Math.min(x.length, i + 1000 + (i % 7))));
  const parts = s.finish();
  assert.deepEqual(Array.from(parts.db), Array.from(whole.db));
  assert.deepEqual(Array.from(parts.beat), Array.from(whole.beat));
});

test('propose: gaps, minimum length, padding, complement', () => {
  const L = (s: string) => [...s].map(c => (c === 'm' ? 'music' : c === 't' ? 'talk' : 'silence')) as Label[];
  // hop 1 s for readability: 3 talk, 5 music, 2 talk, 5 music, 3 silence
  const p = propose(L('tttmmmmmttmmmmmsss'), 18, { mergeGap: 3, minMusic: 10, pad: 0 }, 1);
  assert.deepEqual(p.chapters, [{ start: 3, end: 15, title: 'Nummer 1' }]);
  assert.deepEqual(p.skips, [{ start: 0, end: 3 }, { start: 15, end: 18 }]);
  assert.deepEqual(complement([{ start: 0, end: 5 }, { start: 5.5, end: 9 }], 10, 1), [{ start: 9, end: 10 }]);
  assert.deepEqual(rescale([{ start: 10, end: 20 }], 1.01, 20.1), [{ start: 10.1, end: 20.1 }]);
});

test('propose: silence before the first song and after the last is skipped, however short', () => {
  const L = (s: string) => [...s].map(c => (c === 'm' ? 'music' : 'silence')) as Label[];
  // 1 s silence, 12 music, 4 silence, 12 music, 1 s silence (shorter than minSkip 2, after 0.5 s padding)
  const p = propose(L('s' + 'm'.repeat(12) + 'ssss' + 'm'.repeat(12) + 's'), 30, { mergeGap: 3, minMusic: 10 }, 1);
  assert.deepEqual(p.chapters.map(c => [c.start, c.end]), [[0.5, 13.5], [16.5, 29.5]]);
  assert.deepEqual(p.skips, [{ start: 0, end: 0.5 }, { start: 13.5, end: 16.5 }, { start: 29.5, end: 30 }]);
  // a short gap between songs still needs minLen; the edges only edgeMin
  assert.deepEqual(complement([{ start: 0.2, end: 5 }, { start: 6, end: 9.7 }], 10, 2, 0), [{ start: 0, end: 0.2 }, { start: 9.7, end: 10 }]);
  // music to the very end: no skip after it
  assert.deepEqual(complement([{ start: 1, end: 10 }], 10, 2, 0), [{ start: 0, end: 1 }]);
});

test('peaks: at most n int8 pairs', () => {
  const a = analyze(music(30)), p = peaks(a, 20);
  assert.ok(p.length <= 40 && p.length % 2 === 0);
  assert.ok(p.every(v => Number.isInteger(v) && v >= -128 && v <= 127));
  assert.ok(Math.max(...p) === 127 || Math.min(...p) === -127);
});

test('playback: skips, chapters, stepping', () => {
  const skips = [{ start: 0, end: 10 }, { start: 50, end: 60 }];
  assert.equal(skipTarget(0, skips), 10);
  assert.equal(skipTarget(55, skips), 60);
  assert.equal(skipTarget(59.97, skips), null); // already at the end
  assert.equal(skipTarget(30, skips), null);
  const chs = [{ start: 10, end: 50 }, { start: 60, end: 100 }];
  assert.equal(chapterAt(20, chs), 0);
  assert.equal(chapterAt(55, chs), -1);
  assert.equal(stepChapter(20, chs, 1), 1);
  assert.equal(stepChapter(70, chs, -1), 1); // restart this one
  assert.equal(stepChapter(61, chs, -1), 0); // just started: the previous
  assert.equal(stepChapter(80, chs, 1), -1);
});

test('editing: tidy, split, merge, subtract, add', () => {
  const t = tidy([{ start: 30, end: 40, title: 'b' }, { start: 0, end: 35, title: 'a' }, { start: 50, end: 50.05, title: 'c' }], 38);
  assert.deepEqual(t, [{ start: 0, end: 35, title: 'a' }, { start: 35, end: 38, title: 'b' }]);
  const s = splitAt([{ start: 0, end: 10, title: 'a', song: 3 }], 0, 4, 'a2');
  assert.deepEqual(s, [{ start: 0, end: 4, title: 'a', song: 3 }, { start: 4, end: 10, title: 'a2', song: 3 }]);
  assert.deepEqual(mergeNext(s, 0), [{ start: 0, end: 10, title: 'a', song: 3 }]);
  assert.deepEqual(subtract([{ start: 0, end: 10 }, { start: 20, end: 30 }], { start: 5, end: 25 }), [{ start: 0, end: 5 }, { start: 25, end: 30 }]);
  assert.deepEqual(addSpan([{ start: 0, end: 5 }, { start: 20, end: 30 }], { start: 4, end: 21 }), [{ start: 0, end: 30 }]);
});

test('chapters follow the setlist, breaks skipped', () => {
  const chs = [{ start: 0, end: 1, title: 'Nummer 1' }, { start: 2, end: 3, title: 'Nummer 2' }, { start: 4, end: 5, title: 'Nummer 3' }];
  const got = assignSetlist(chs, [{ song: 7 }, { break: true }, { song: 9 }], id => ({ 7: 'Zeven', 9: 'Negen' } as any)[id]);
  assert.deepEqual(got, [{ start: 0, end: 1, title: '', song: 7, item: 0 }, { start: 2, end: 3, title: '', song: 9, item: 2 }, { start: 4, end: 5, title: 'Nummer 3' }]);
  const hand = assignSetlist([{ start: 0, end: 1, title: 'warmup' }, { start: 2, end: 3, title: 'Negen' }], [{ song: 7 }, { song: 9 }], id => ({ 7: 'Zeven', 9: 'Negen' } as any)[id]);
  assert.deepEqual(hand.map(c => c.title), ['warmup', ''], 'a hand title stays as the subtitle; the song\'s own name is none');
});

test('wav: header, 16-bit stereo to mono, resampling keeps the pitch', () => {
  const rate = 44100, n = rate, data = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) { const v = Math.round(Math.sin(2 * Math.PI * 500 * i / rate) * 16000); data[2 * i] = v; data[2 * i + 1] = v }
  const b = new Uint8Array(44 + data.byteLength), v = new DataView(b.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, i) => b[o + i] = c.charCodeAt(0));
  tag(0, 'RIFF'); v.setUint32(4, 36 + data.byteLength, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, data.byteLength, true); b.set(new Uint8Array(data.buffer), 44);
  const f = parseWav(b, b.length)!;
  assert.deepEqual(f, { format: 1, channels: 2, rate, bits: 16, dataOffset: 44, dataSize: data.byteLength });
  const mono = wavToMono(b.subarray(44), f);
  assert.equal(mono.length, n);
  assert.ok(Math.abs(mono[Math.round(rate / 2000)] - 16000 / 32768) < 0.01);
  const rs = new Resampler(rate), out = [...rs.push(mono.subarray(0, 10000)), ...rs.push(mono.subarray(10000))];
  assert.ok(Math.abs(out.length - SR) <= 1, `${out.length}`);
  let zc = 0; for (let i = 1; i < out.length; i++) if ((out[i - 1] < 0) !== (out[i] < 0)) zc++;
  assert.ok(Math.abs(zc - 1000) < 10, `zero crossings ${zc}`);
  assert.equal(parseWav(new TextEncoder().encode('<html><script>x</script></html>')), null);
});

test('mpeg frames: cut points on real frame boundaries', () => {
  // MPEG-1 layer III, 128 kbps, 44.1 kHz: 417 bytes, 418 with padding.
  const frame = (pad: boolean) => { const f = new Uint8Array(pad ? 418 : 417); f.set([0xff, 0xfb, pad ? 0x92 : 0x90, 0x64]); return f };
  const junk = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3]); // a false sync: no frame follows it
  const parts = [junk, frame(false), frame(true), frame(false), frame(false)];
  const b = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { b.set(p, o); o += p.length }
  assert.deepEqual(frameAt(b, 7), { len: 417, sig: frameAt(b, 7)!.sig });
  assert.equal(frameSync(b, 0), 7);
  assert.equal(frameSync(b, 8), 7 + 417);
  assert.equal(frameSync(b, 7 + 417 + 1), 7 + 417 + 418);
  // ADTS AAC frame of 100 bytes
  const adts = new Uint8Array(300);
  for (const at of [0, 100, 200]) adts.set([0xff, 0xf1, 0x50, 0x80, (100 >> 3) & 0xff, (100 & 7) << 5, 0xfc], at);
  assert.equal(frameAt(adts, 0)!.len, 100);
  assert.equal(frameSync(adts, 1), 100);
});

test('sensitivity: clamped options; a music bias moves the threshold', async () => {
  const { sensitivity, musicThreshold, proposeOpts, DEFAULT_SENS } = await import('./segment.ts');
  assert.deepEqual(sensitivity(undefined), DEFAULT_SENS);
  assert.deepEqual(sensitivity({ music: 9, silence: 'x' as any, minSong: 5, gap: 100 }), { music: 2, silence: 35, minSong: 15, gap: 30 });
  assert.ok(musicThreshold(1) < musicThreshold(0) && musicThreshold(-1) > musicThreshold(0));
  assert.deepEqual(proposeOpts({ minSong: 90, gap: 4 }), { mergeGap: 4, minMusic: 90 });
  // Talk at a distance becomes "music" only with a strong bias; the default keeps it talk.
  const x = cat(talk(30, 5), music(30, 6));
  const a = analyze(x);
  const def = classify(a), more = classify(a, { music: 2 }), less = classify(a, { music: -2 });
  const m = (ls: Label[]) => ls.filter(l => l === 'music').length;
  assert.ok(m(more) >= m(def) && m(def) >= m(less), `${m(less)} <= ${m(def)} <= ${m(more)}`);
  // A shorter minimum song length keeps a 30 s song as a chapter.
  assert.equal(propose(def, a.duration).chapters.length, 0);
  assert.equal(propose(def, a.duration, proposeOpts({ minSong: 20 })).chapters.length, 1);
  // Silence: a higher threshold calls the soft talk silence.
  const sil = classify(a, { silence: 20 });
  assert.ok(sil.filter(l => l === 'silence').length >= def.filter(l => l === 'silence').length);
});
