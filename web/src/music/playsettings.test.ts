import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePlay, splitCents, joinCents, fmtCents, foldSteps, referenceCents, type PlayInput } from './playsettings.ts';

const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/music');
function golden(name: string, value: unknown) {
  const f = join(gold, name), got = JSON.stringify(value, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(f)) writeFileSync(f, got);
  assert.equal(got, readFileSync(f, 'utf8'), `${name} differs (UPDATE=1 to accept a deliberate change)`);
}

test('a correction splits into a semitone and at most ±50 cents, and joins back', () => {
  assert.deepEqual(splitCents(30), { semis: 0, fine: 30 });
  assert.deepEqual(splitCents(50), { semis: 0, fine: 50 });
  assert.deepEqual(splitCents(51), { semis: 1, fine: -49 });
  assert.deepEqual(splitCents(-130), { semis: -1, fine: -30 });
  assert.deepEqual(splitCents(-170), { semis: -2, fine: 30 });
  assert.deepEqual(splitCents(1200), { semis: 12, fine: 0 });
  assert.deepEqual(splitCents(5000), { semis: 12, fine: 0 }, 'clamped to an octave');
  for (let c = -1200; c <= 1200; c++) {
    const { semis, fine } = splitCents(c);
    assert.ok(Math.abs(fine) <= 50, String(c));
    assert.equal(joinCents(semis, fine), c);
  }
  assert.equal(joinCents(-1, -30), -130);
  assert.equal(joinCents(0, 80), 50, 'the fine part stays within ±50');
  assert.equal(joinCents(13, 0), 1200);
  assert.equal(fmtCents(30), '+30 ct');
  assert.equal(fmtCents(-130), '−½ −30 ct');
  assert.equal(fmtCents(200), '+1');
});

test('folding keeps the key and drops an octave', () => {
  assert.equal(foldSteps(7), 7);
  assert.equal(foldSteps(8), -4);
  assert.equal(foldSteps(-10), 2);
  assert.equal(foldSteps(-10, true), -10, 'an exact request keeps its octave');
  assert.equal(foldSteps(14, true), 2, 'beyond an octave always folds');
  assert.equal(referenceCents(440), 0);
  assert.equal(referenceCents(432), -32);
  assert.equal(referenceCents(442), 8);
});

test('the moment replaces my own key; the stage adds to it', () => {
  const me = { semis: -2 };
  assert.equal(resolvePlay({ context: 'song', source: 'audio', member: me }).sheet.steps, -2);
  assert.equal(resolvePlay({ context: 'setlist', source: 'audio', member: me, entry: { transpose: -1 } }).sheet.steps, -1);
  assert.equal(resolvePlay({ context: 'podium', source: 'audio', member: me, entry: { transpose: 0 } }).sheet.steps, 0, 'a gig in the written key still replaces mine');
  const stage = resolvePlay({ context: 'podium', source: 'audio', member: me, entry: { transpose: -1 }, stage: 2 });
  assert.equal(stage.sheet.steps, 1);
  assert.equal(stage.origin, 'podium');
  assert.equal(resolvePlay({ context: 'podium', source: 'audio', member: me, stage: 1 }).sheet.steps, -1, 'no entry: the stage adds to my key');
});

test('sheet and audio always agree, or the result says what is heard', () => {
  const sources = ['audio', 'stems', 'local', 'youtube', 'spotify', 'manual', 'none'] as const;
  for (const source of sources) for (let semis = -12; semis <= 12; semis++) for (const entry of [null, { transpose: 5 }]) for (const stage of [0, 4]) for (const band of [0, 30, -130]) {
    const r = resolvePlay({ base: 'G', context: entry ? 'podium' : 'song', source, member: { semis }, entry, stage, recording: { band } });
    const mod = (n: number) => ((n % 12) + 12) % 12;
    if (r.audio.cents != null) {
      assert.ok(Math.abs(r.audio.cents) <= 1200, JSON.stringify(r));
      assert.equal(mod(r.audio.heard), mod(r.sheet.steps), `${source} heard ${r.audio.heard} vs sheet ${r.sheet.steps}`);
      assert.equal(r.audio.cents, r.audio.correction + 100 * r.audio.steps);
      assert.ok(r.agree);
    } else if (source === 'youtube' || source === 'spotify') {
      assert.equal(r.agree, mod(r.sheet.steps) === 0);
      if (!r.agree) assert.equal(r.follow, 0, 'the sheet can follow the embed');
      assert.ok(r.notes.some(n => n.includes('niet verschuiven')), 'embeds say plainly they cannot shift');
      assert.equal(r.parts.preset, null);
    }
  }
});

test('my own correction replaces the band value for me only', () => {
  const band = resolvePlay({ context: 'recording', source: 'audio', recording: { band: 30 } });
  assert.equal(band.audio.cents, 30);
  const mine = resolvePlay({ context: 'recording', source: 'audio', recording: { band: 30, mine: -20 } });
  assert.equal(mine.audio.cents, -20);
  assert.ok(mine.audio.mine);
  assert.equal(mine.chip, '−20 ct (alleen jij)');
  assert.equal(resolvePlay({ context: 'recording', source: 'audio', recording: { band: 30, mine: 0 } }).audio.cents, 0, 'zero is a choice too');
});

const scenarios: Array<[string, PlayInput]> = [
  ['J1 home, my key moves sheet and audio', { base: 'G', context: 'song', source: 'audio', member: { semis: -2, mix: 'no-rest' }, parts: 'ready', recording: { band: 0 } }],
  ['J1 home, YouTube cannot shift', { base: 'G', context: 'song', source: 'youtube', member: { semis: -2, speed: 0.8 }, rates: [0.25, 0.5, 0.75, 1, 1.25] }],
  ['J1 home, Spotify', { base: 'G', context: 'song', source: 'spotify', member: { semis: 0, speed: 0.8 } }],
  ['J2 studio, gig key and a flat take', { base: 'E', context: 'podium', source: 'audio', entry: { transpose: -1 }, member: { semis: 3, mix: 'no-drums', speed: 0.75 }, parts: 'ready', recording: { band: 30 } }],
  ['J2 studio, parts still being made', { base: 'E', context: 'setlist', source: 'audio', entry: { transpose: 0 }, member: { mix: 'no-drums' }, parts: 'making', recording: { band: 0 } }],
  ['J3 gig, nothing differs', { base: 'A', context: 'podium', source: 'none', entry: { transpose: 0 }, member: { semis: -2 } }],
  ['J3 gig, stage plus half a tone on a backing track', { base: 'Bb', context: 'podium', source: 'local', entry: { transpose: -2 }, stage: 1 }],
  ['J4 old take, 30 cents flat, only for me', { base: 'D', context: 'recording', source: 'audio', recording: { band: 0, mine: 30 }, member: { speed: 0.75 } }],
  ['J4 a semitone plus 30 cents low', { base: 'D', context: 'recording', source: 'audio', recording: { band: 130 } }],
  ['Origineel bypasses everything', { base: 'C', context: 'song', source: 'audio', member: { semis: 2 }, recording: { band: 30 }, original: true }],
  ['gig a long way down folds an octave', { base: 'C', context: 'setlist', source: 'audio', entry: { transpose: -10 }, recording: { band: 0 } }],
  ['the member asked for the octave', { base: 'C', context: 'song', source: 'audio', member: { semis: -10 }, keepOctave: true }],
  ['device reference at 438 Hz', { base: 'F', context: 'song', source: 'stems', device: { reference: 438 } }],
  ['capo changes shapes only', { base: 'E', context: 'song', source: 'audio', member: { semis: 1, capo: 3 } }],
  ['manual link', { base: 'G', context: 'song', source: 'manual', member: { semis: 2 } }],
  ['no base key known', { context: 'setlist', source: 'audio', entry: { transpose: -2 }, recording: { band: 30 } }],
];

test('golden: the journeys and edge cases', () => {
  golden('playsettings.golden.json', Object.fromEntries(scenarios.map(([name, i]) => [name, resolvePlay(i)])));
});
