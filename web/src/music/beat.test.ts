import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accentGroups, parseGroups, parseMeter, parseTempo, clicks, countIn, position, tapTempo, barLen } from './beat.ts';

test('meter and tempo from song fields', () => {
  assert.deepEqual(parseMeter('3/4'), { beats: 3, unit: 4 });
  assert.deepEqual(parseMeter(' 6 / 8 '), { beats: 6, unit: 8 });
  assert.deepEqual(parseMeter(''), { beats: 4, unit: 4 });
  assert.deepEqual(parseMeter('walsje'), { beats: 4, unit: 4 });
  assert.deepEqual(parseMeter('4/5'), { beats: 4, unit: 4 });
  assert.equal(parseTempo('92'), 92);
  assert.equal(parseTempo('ca. 120 bpm'), 120);
  assert.equal(parseTempo('snel'), null);
  assert.equal(parseTempo('5'), null);
  assert.equal(barLen(120, parseMeter('3/4')), 1.5);
});

test('click grid: accents on beat 1, half-open interval', () => {
  const c = clicks(0, 2, 120, parseMeter('4/4'));
  assert.deepEqual(c.map(x => x.t), [0, 0.5, 1, 1.5]);
  assert.deepEqual(c.map(x => x.accent), [true, false, false, false]);
  const d = clicks(1.9, 2.6, 120, parseMeter('3/4'));
  assert.deepEqual(d.map(x => [x.t, x.beat]), [[2, 1], [2.5, 2]]);
  // a grid that starts before its origin keeps its bar phase
  const e = clicks(-1, 0, 120, parseMeter('2/4'));
  assert.deepEqual(e.map(x => [x.t, x.accent]), [[-1, true], [-0.5, false]]);
});

test('count-in: one bar ending at the start', () => {
  const c = countIn(10, 60, parseMeter('3/4'));
  assert.deepEqual(c.map(x => [x.t, x.accent]), [[7, true], [8, false], [9, false]]);
});

test('position in bars and beats', () => {
  assert.deepEqual(position(0, 120, parseMeter('4/4')), { bar: 1, beat: 1 });
  assert.deepEqual(position(2.6, 120, parseMeter('4/4')), { bar: 2, beat: 2 });
  assert.deepEqual(position(-0.4, 120, parseMeter('4/4')), { bar: 0, beat: 4 });
});

test('tap tempo: median of the last run, pauses reset', () => {
  assert.equal(tapTempo([0, 0.5]), null);
  assert.equal(tapTempo([0, 0.5, 1, 1.5]), 120);
  assert.equal(tapTempo([0, 0.5, 1.1, 1.5, 2]), 120); // one sloppy tap
  assert.equal(tapTempo([0, 0.6, 1.2, 10, 10.5, 11]), 120); // only after the pause
});

test('compound and uneven meters accent group starts, explicit patterns take priority', () => {
  for (const [time, accents] of [
    ['6/8',[1,4]], ['7/8',[1,3,5]], ['7/8 3 + 2 + 2',[1,4,6]],
    ['6/8 6',[1]], ['4/4 2+2',[1,3]], ['7/8 4+4',[1,3,5]],
  ] as const) {
    const m=parseMeter(time);
    assert.deepEqual(countIn(0,120,m).filter(c=>c.accent).map(c=>c.beat+1),accents);
  }
  for(const s of ['0+7','3+2','3++4','4+3+','a']) assert.equal(parseGroups(s,7),null);
  assert.deepEqual(accentGroups(parseMeter('4/4')), [4]);
});
test('eighths and triplets preserve beat numbers, bar lengths and pre-roll at window boundaries', () => {
  for(const [name,div] of [['achtsten',2],['triolen',3]] as const) {
    const m=parseMeter('6/8','120 '+name);
    const notes=clicks(-3,0,120,m);
    assert.equal(notes.length,6*div);
    assert.deepEqual(notes.filter(n=>n.accent).map(n=>n.t),[-3,-1.5]);
    assert.deepEqual(notes, [...clicks(-3,-1,120,m), ...clicks(-1,0,120,m)]);
    assert.equal(countIn(0,120,m).length,6*div);
    assert.equal(barLen(120,m),3);
    for(const [i,n] of notes.entries()) {
      assert.equal(n.sub ?? 0,i%div);
      assert.equal(position(n.t,120,m).beat,n.beat+1);
    }
  }
});
