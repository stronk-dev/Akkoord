// Sample backing tracks (make samples): renders an instrumental for each
// sample song from its own chords, sections, tempo and time signature (a
// strummed guitar, a soft pad, a bass root and a quiet click), and the
// Voorbeeld-sessie from two of them. No npm dependencies: Node's TS stripping
// runs it, the song parser is the app's own (web/src/song), and the local
// ffmpeg encodes the WAV to Opus in WebM (mono). It writes:
//
//   songs/*.txt         section stamps ([Verse 1 @0:02]) that match the audio,
//                       so Meezingen and Meespelen follow it exactly
//   audio/<slug>.webm   one backing track per song
//   audio/sessie.webm   the Voorbeeld-sessie
//   audio/manifest.json durations, overview peaks and the session's chapters
//
// Timing contract (song/linetime.ts, song/timeline.ts): one bar of count-in
// clicks, then every chord on a line is one bar, a sung line without chords
// is one bar holding the last chord, and a section starts where its stamp
// says. The audio is generated here and is public domain (Unlicense).
//
// usage: node internal/samples/samplegen.ts [ffmpeg]

import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSong, arranged } from '../../web/src/song/parse.ts';
import { tokenize, parseChord, type Chord } from '../../web/src/song/chord.ts';
import { headerRows, stampHeader, unstampHeader } from '../../web/src/song/timeline.ts';

const DIR = dirname(fileURLToPath(import.meta.url));
const FFMPEG = process.argv[2] || 'ffmpeg';
const SR = 48000;
const SESSION = ['2-kortjakje', '4-auld-lang-syne']; // the Voorbeeld-sessie: these two, a pause between

// A tiny deterministic random source: the same song gives the same file.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296) * 2 - 1 };
}
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** Chord tones as intervals above the root: enough for the qualities a sample uses. */
function intervals(q: string): number[] {
  const third = /^(m(?!aj)|min|mi(?!n))/.test(q) || /dim|°|o\d/.test(q) ? 3 : /sus2/.test(q) ? 2 : /sus/.test(q) ? 5 : 4;
  const fifth = /dim|°|b5/.test(q) ? 6 : /aug|\+|#5/.test(q) ? 8 : 7;
  const out = [0, third, fifth];
  if (/maj7|M7|Δ/.test(q)) out.push(11);
  else if (/7/.test(q)) out.push(/dim7|°7/.test(q) ? 9 : 10);
  else if (/6/.test(q)) out.push(9);
  return out;
}

interface Bar { t: number; chord: Chord; first: boolean } // first: the song's count-in is over

/** The bars of a song in play order, the stamped text and the length. */
function schedule(src: string) {
  const song = parseSong(src);
  const beats = parseInt(song.meta.time || '4', 10) || 4;
  const bpm = Number(song.meta.tempo) || 100;
  const bar = (beats * 60) / bpm;
  const secs = arranged(song);
  const bars: Bar[] = [];
  let t = bar; // one bar of count-in
  let last: Chord | null = null;
  const starts: number[] = [];
  for (const s of secs) {
    starts.push(t);
    for (const l of s.lines) {
      if (l.kind === 'pair' || l.kind === 'chords') {
        const cs = tokenize(l.chords).filter(x => x.chord).map(x => x.chord!);
        if (!cs.length) { if (last) bars.push({ t, chord: last, first: false }); t += bar; continue }
        for (const c of cs) { bars.push({ t, chord: c, first: false }); last = c; t += bar }
      } else if (l.kind === 'lyric' && l.lyric.trim()) {
        if (last) bars.push({ t, chord: last, first: false });
        t += bar;
      }
    }
  }
  if (!last) throw new Error(song.title + ': no chords');
  // Stamp every section with its start (the sheet follows the audio exactly).
  const lines = src.split('\n'), rows = headerRows(src);
  if (rows.length !== song.sections.length) throw new Error(song.title + ': every section needs a [header]');
  for (const r of rows) lines[r] = unstampHeader(lines[r]);
  const seen = new Map<number, number>();
  secs.forEach((s, seq) => {
    const idx = song.sections.indexOf(s), occ = seen.get(idx) ?? 0;
    seen.set(idx, occ + 1);
    lines[rows[idx]] = stampHeader(lines[rows[idx]], starts[seq], occ);
  });
  const end = t + bar; // the last chord rings for a bar
  return { title: song.title, beats, bar, bars, last, end, stamped: lines.join('\n') };
}

// ---------- instruments ----------

/** A plucked string (Karplus-Strong) from t for len seconds, faded out at the end. */
function pluck(out: Float32Array, t: number, hz: number, len: number, amp: number, rand: () => number) {
  const n = Math.max(2, Math.round(SR / hz)), buf = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) { const v = rand(); buf[i] = (v + prev) / 2; prev = v } // a soft pick
  const start = Math.round(t * SR), total = Math.min(out.length - start, Math.round(len * SR)), fade = Math.round(0.04 * SR);
  let k = 0;
  for (let i = 0; i < total; i++) {
    const j = k, j2 = (k + 1) % n;
    const v = buf[j];
    buf[j] = 0.4985 * (buf[j] + buf[j2]);
    k = j2;
    const env = i > total - fade ? (total - i) / fade : 1;
    out[start + i] += v * amp * env;
  }
}

/** A soft pad: the chord's tones as sines with a slow swell. */
function pad(out: Float32Array, t: number, len: number, notes: number[], amp: number) {
  const start = Math.round(t * SR), total = Math.min(out.length - start, Math.round(len * SR));
  const att = 0.25 * SR, rel = 0.3 * SR;
  for (const m of notes) {
    const w = (2 * Math.PI * midiHz(m)) / SR, w2 = w * 1.003;
    for (let i = 0; i < total; i++) {
      const env = Math.min(1, i / att, (total - i) / rel);
      out[start + i] += amp * env * 0.5 * (Math.sin(w * i) + Math.sin(w2 * i + 1));
    }
  }
}

/** A round bass note with a quick decay. */
function bass(out: Float32Array, t: number, len: number, m: number, amp: number) {
  const start = Math.round(t * SR), total = Math.min(out.length - start, Math.round(len * SR));
  const w = (2 * Math.PI * midiHz(m)) / SR, fade = 0.03 * SR;
  for (let i = 0; i < total; i++) {
    const env = Math.min(1, i / (0.006 * SR), (total - i) / fade) * Math.exp(-i / (0.9 * SR));
    out[start + i] += amp * env * (Math.sin(w * i) + 0.35 * Math.sin(2 * w * i) + 0.12 * Math.sin(3 * w * i));
  }
}

/** A short, quiet click: higher on the downbeat. */
function click(out: Float32Array, t: number, down: boolean, amp: number) {
  const start = Math.round(t * SR), total = Math.min(out.length - start, Math.round(0.03 * SR));
  const w = (2 * Math.PI * (down ? 2000 : 1500)) / SR;
  for (let i = 0; i < total; i++) out[start + i] += amp * Math.exp(-i / (0.005 * SR)) * Math.sin(w * i);
}

/** Guitar-like voicing: a root between E2 and D#3, then fifth, octave, third, fifth, octave. */
function voicing(c: Chord): number[] {
  const iv = intervals(c.quality), root = 40 + ((c.root - 4 + 12) % 12);
  const third = iv[1], fifth = iv[2], top = iv[3];
  const v = [root, root + fifth, root + 12, root + 12 + third, root + 12 + fifth, root + 24];
  if (top !== undefined) v[4] = root + 12 + top; // a seventh or sixth on the second string
  return v;
}

function render(s: ReturnType<typeof schedule>, seed: number): Float32Array {
  const out = new Float32Array(Math.ceil((s.end + 0.6) * SR));
  const rand = rng(seed), beat = s.bar / s.beats;
  // Count-in: clicks only, a little louder.
  for (let b = 0; b < s.beats; b++) click(out, b * beat, b === 0, 0.6);
  const bars = s.bars.concat([{ t: s.end - s.bar, chord: s.last, first: false }]);
  bars.forEach((bar, i) => {
    const final = i === bars.length - 1;
    const notes = voicing(bar.chord), next = bars[i + 1]?.t ?? s.end + 0.5;
    // Strums: down on every beat (the downbeat strongest), up on the off-beats of 2 and 4 in 4/4.
    const strums: { t: number; up: boolean; amp: number }[] = [];
    if (final) strums.push({ t: bar.t, up: false, amp: 0.9 });
    else for (let b = 0; b < s.beats; b++) {
      strums.push({ t: bar.t + b * beat, up: false, amp: b === 0 ? 0.9 : 0.55 });
      if (s.beats === 4 && (b === 1 || b === 3)) strums.push({ t: bar.t + (b + 0.5) * beat, up: true, amp: 0.4 });
    }
    strums.forEach((st, k) => {
      const until = (strums[k + 1]?.t ?? next) - st.t + 0.02;
      const strings = st.up ? notes.slice(3).reverse() : notes;
      strings.forEach((m, j) => pluck(out, st.t + j * 0.011, midiHz(m), final ? s.bar + 0.5 : until, 0.16 * st.amp * (0.9 + 0.1 * rand()), rand));
    });
    pad(out, bar.t, next - bar.t + 0.15, [notes[2], notes[3], notes[4]].map(m => m + 12), 0.025);
    const root = bar.chord.bass ?? bar.chord.root, low = 36 + ((root - 0 + 12) % 12);
    bass(out, bar.t, final ? s.bar : s.beats === 4 ? beat * 2 : s.bar, low > 43 ? low - 12 : low, 0.32);
    if (!final && s.beats === 4) bass(out, bar.t + 2 * beat, beat * 2, (low > 43 ? low - 12 : low) + intervals(bar.chord.quality)[2], 0.22);
    if (!final) for (let b = 0; b < s.beats; b++) click(out, bar.t + b * beat, b === 0, 0.06);
  });
  return out;
}

// ---------- files ----------

function normalise(a: Float32Array) {
  let top = 1e-9;
  for (const v of a) top = Math.max(top, Math.abs(v));
  const g = 0.89 / top;
  for (let i = 0; i < a.length; i++) a[i] *= g;
}

function wav(a: Float32Array): Buffer {
  const b = Buffer.alloc(44 + a.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + a.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(a.length * 2, 40);
  for (let i = 0; i < a.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a[i] * 32767))), 44 + i * 2);
  return b;
}

/** Overview peaks like the browser's (music/segment.ts): min/max int8 pairs, at most 2000. */
function peaks(a: Float32Array, n = 1000): { peaks: number[]; peak_ref: number } {
  const k = Math.ceil(a.length / n), out: number[] = [];
  let top = 1e-9;
  for (const v of a) top = Math.max(top, Math.abs(v));
  const q = (v: number) => Math.max(-128, Math.min(127, Math.round((v / top) * 127)));
  for (let i = 0; i < a.length; i += k) {
    let lo = 0, hi = 0;
    for (let j = i; j < Math.min(a.length, i + k); j++) { lo = Math.min(lo, a[j]); hi = Math.max(hi, a[j]) }
    out.push(q(lo), q(hi));
  }
  return { peaks: out, peak_ref: Math.round(20 * Math.log10(top) * 10) / 10 };
}

function encode(a: Float32Array, name: string, kbps: number, tmp: string) {
  const w = join(tmp, name + '.wav'), o = join(DIR, 'audio', name + '.webm');
  writeFileSync(w, wav(a));
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', w, '-ac', '1', '-c:a', 'libopus', '-b:a', kbps + 'k',
    '-vbr', 'constrained', '-application', 'audio', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', o]);
  return statSync(o).size;
}

const tmp = mkdtempSync(join(tmpdir(), 'samplegen-'));
try {
  const manifest: Record<string, unknown> = {};
  const rendered = new Map<string, { a: Float32Array; title: string }>();
  for (const f of readdirSync(join(DIR, 'songs')).filter(f => f.endsWith('.txt')).sort()) {
    const slug = f.slice(0, -4), path = join(DIR, 'songs', f);
    const s = schedule(readFileSync(path, 'utf8'));
    writeFileSync(path, s.stamped);
    const a = render(s, [...slug].reduce((h, c) => h * 31 + c.charCodeAt(0), 7));
    normalise(a);
    rendered.set(slug, { a, title: s.title });
    const size = encode(a, slug, 60, tmp);
    manifest[slug] = { file: slug + '.webm', duration: Math.round((a.length / SR) * 1000) / 1000, ...peaks(a) };
    console.log(`${slug}.webm  ${(a.length / SR).toFixed(1)} s  ${Math.round(size / 1024)} KB`);
  }
  // The Voorbeeld-sessie: two songs with a quiet pause (room tone) between, a chapter each.
  const gap = 3, noise = rng(99);
  const parts = SESSION.map(k => rendered.get(k)!);
  const total = parts.reduce((n, p) => n + p.a.length, 0) + gap * SR;
  const sess = new Float32Array(total), chapters: unknown[] = [];
  let at = 0;
  parts.forEach((p, i) => {
    if (i) { for (let j = 0; j < gap * SR; j++) sess[at + j] = 0.004 * noise(); at += gap * SR }
    sess.set(p.a, at);
    chapters.push({ start: Math.round((at / SR) * 1000) / 1000, end: Math.round(((at + p.a.length) / SR) * 1000) / 1000, song: SESSION[i], title: p.title });
    at += p.a.length;
  });
  const size = encode(sess, 'sessie', 44, tmp);
  manifest.sessie = { file: 'sessie.webm', duration: Math.round((total / SR) * 1000) / 1000, ...peaks(sess), chapters };
  console.log(`sessie.webm  ${(total / SR).toFixed(1)} s  ${Math.round(size / 1024)} KB`);
  writeFileSync(join(DIR, 'audio', 'manifest.json'), JSON.stringify(manifest) + '\n');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
