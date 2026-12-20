import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankTakes, addMark, removeMark, keepMarksInside, splitMarks, allMarks, stepMark, snapPoints, snap, loopRange, loopTarget, sectionRepeat, slowerRate, orderTakes, orderSongTakes, votesByTake, MAX_MARKS } from './recmarks.ts';

const ch = (start: number, end: number, marks?: { t: number; label: string }[]) => ({ start, end, title: 'x', id: 'a' + start, marks });

test('addMark: sorted, clamped into the chapter, named, capped', () => {
  let c = addMark(ch(10, 100), 60, 'fout');
  c = addMark(c, 30, ' solo begint ');
  c = addMark(c, 500, 'einde');
  assert.deepEqual(c.marks, [{ t: 30, label: 'solo begint' }, { t: 60, label: 'fout' }, { t: 100, label: 'einde' }]);
  assert.equal(addMark(c, 40, '   '), c);
  let full = ch(0, 1000);
  for (let i = 0; i < MAX_MARKS + 3; i++) full = addMark(full, i, 'm');
  assert.equal(full.marks!.length, MAX_MARKS);
  assert.deepEqual(removeMark(c, 1).marks?.map(m => m.label), ['solo begint', 'einde']);
  assert.equal(removeMark(ch(0, 1, [{ t: 0.5, label: 'a' }]), 0).marks, undefined);
});

test('markers follow their chapter: dropped outside, split between halves', () => {
  const c = ch(10, 100, [{ t: 20, label: 'a' }, { t: 90, label: 'b' }]);
  assert.deepEqual(keepMarksInside([{ ...c, end: 50 }])[0].marks, [{ t: 20, label: 'a' }]);
  assert.equal(keepMarksInside([{ ...c, start: 95 }])[0].marks, undefined);
  const [a, b] = splitMarks({ ...c, end: 60, song: 3, item: 1 }, { ...c, start: 60, song: 3, item: 1 });
  assert.deepEqual(a.marks, [{ t: 20, label: 'a' }]);
  assert.deepEqual(b.marks, [{ t: 90, label: 'b' }]);
  assert.equal(a.id, 'a10');
  assert.equal((b as any).id, undefined);
  assert.equal(b.song, undefined);
});

test('stepMark: jump between markers across chapters', () => {
  const chs = [ch(0, 100, [{ t: 30, label: 'a' }, { t: 60, label: 'b' }]), ch(120, 200, [{ t: 150, label: 'c' }])];
  assert.deepEqual(allMarks(chs).map(m => [m.label, m.ch]), [['a', 0], ['b', 0], ['c', 1]]);
  assert.equal(stepMark(0, chs, 1), 30);
  assert.equal(stepMark(30, chs, 1), 60);
  assert.equal(stepMark(61, chs, 1), 150);
  assert.equal(stepMark(150, chs, 1), null);
  assert.equal(stepMark(150.5, chs, -1), 60);
  assert.equal(stepMark(29.5, chs, -1), null);
});

test('loop: snapping to chapter edges and markers, ranges and the wrap-around', () => {
  const chs = [ch(10, 100, [{ t: 42, label: 'solo' }])];
  const pts = snapPoints(chs);
  assert.deepEqual(pts, [10, 42, 100]);
  assert.equal(snap(43, pts, 2), 42);
  assert.equal(snap(45, pts, 2), 45);
  assert.deepEqual(loopRange(60, 42, 200), { start: 42, end: 60 });
  assert.equal(loopRange(42, 42.5, 200), null);
  assert.deepEqual(loopRange(190, 260, 200), { start: 190, end: 200 });
  const L = { start: 42, end: 60 };
  assert.equal(loopTarget(50, L), null);
  assert.equal(loopTarget(60, L), 42);
  assert.equal(loopTarget(10, L), 42);
  assert.equal(loopTarget(41.8, L), null); // just before: let it run in
  assert.equal(loopTarget(50, null), null);
});

test('favourite takes: most votes first, then newest', () => {
  const takes = [
    { recording: 1, chapter: 'a', day: '2026-11-01' },
    { recording: 2, chapter: 'b', day: '2026-12-01' },
    { recording: 3, chapter: 'c', day: '2026-10-01' },
    { recording: 4, day: '2026-12-10' }, // no id yet: cannot have votes
  ];
  const votes = [
    { member: 1, name: 'A', recording: 3, chapter: 'c' },
    { member: 2, name: 'B', recording: 3, chapter: 'c' },
    { member: 3, name: 'C', recording: 1, chapter: 'a' },
  ];
  assert.deepEqual(orderTakes(takes, votes).map(t => t.recording), [3, 1, 4, 2]);
  assert.deepEqual(orderTakes(takes, []).map(t => t.recording), [4, 2, 1, 3]);
  assert.equal(votesByTake(votes).get('3:c')?.length, 2);
});

test('song panel order: the reference, then favourites, then newest first', () => {
  const takes = [
    { recording: 1, chapter: 'a', day: '2026-10-03' },
    { recording: 2, chapter: 'b', day: '2026-11-14' },
    { recording: 3, chapter: 'c', day: '2026-12-05' },
    { recording: 4, chapter: 'd', day: '2026-12-05' },
    { recording: 5, day: '2026-09-01' },
  ];
  const votes = [{ member: 2, name: 'B', recording: 2, chapter: 'b' }];
  assert.deepEqual(orderSongTakes(takes, votes, 1).map(t => t.recording), [1, 2, 4, 3, 5]);
  assert.deepEqual(orderSongTakes(takes, []).map(t => t.recording), [4, 3, 2, 1, 5]);
  assert.deepEqual(orderSongTakes(takes, votes, 2).map(t => t.recording), [2, 4, 3, 1, 5]);
});

test('take ratings: prefer publication, reference survives rejection, tie stays, then favourites and newest', () => {
  const rows = [
    // source and its published replacement
    [1, 8, 3, 0, 0], [8, 8, 3, 0, 0],
    [2, 2, 0, 0, 2], [3, 3, 0, 1, 2], [4, 4, 1, 0, 1],
    [5, 5, 0, 0, 0], [6, 6, 0, 0, 0], [7, 7, 0, 0, 0],
  ];
  const describe = ([recording, id, good, ok, bad]: number[]) => ({
    recording, day: recording === 6 ? '2026-03-02' : '2026-03-01',
    favourites: recording === 4 ? 1 : 0,
    tally: { key: String(id), recording: id, good, ok, bad, reference: id === 2 }
  });
  const result = rankTakes(rows, describe);
  assert.equal(result.hidden, 1);
  assert.deepEqual(result.items.map(r => r[0]), [2,8,4,6,7,5]);
  assert.deepEqual(rankTakes(rows.reverse(), describe, true).items.map(r => r[0]), [2,8,4,6,7,5,3]);
});

test('sectionRepeat: one tap repeats a section, the same again stops', () => {
  const spans = [{ start: 0, end: 20 }, { start: 20, end: 45 }, { start: 45, end: 80 }];
  assert.deepEqual(sectionRepeat(null, spans, 5, 70, 1), { start: 20, end: 45 });
  assert.equal(sectionRepeat({ start: 20, end: 45 }, spans, 30, 70, 1), null);
  // Another section while repeating: the repeat moves there.
  assert.deepEqual(sectionRepeat({ start: 20, end: 45 }, spans, 30, 70, 0), { start: 0, end: 20 });
  // The section playing (pedal, R), clamped to the media's end.
  assert.deepEqual(sectionRepeat(null, spans, 50, 70), { start: 45, end: 70 });
  // Reaction time: up to 2 s into a section, the one that just ended repeats.
  assert.deepEqual(sectionRepeat(null, spans, 21.5, 70), { start: 0, end: 20 });
  assert.deepEqual(sectionRepeat(null, spans, 46.9, 70), { start: 20, end: 45 });
  assert.deepEqual(sectionRepeat(null, spans, 22.1, 70), { start: 20, end: 45 });
  assert.deepEqual(sectionRepeat(null, spans, 1, 70), { start: 0, end: 20 }); // the first section has nothing before it
  assert.deepEqual(sectionRepeat(null, [{ start: 0, end: 10 }, { start: 15, end: 30 }], 16, 70), { start: 15, end: 30 }); // not across a gap
  assert.deepEqual(sectionRepeat(null, spans, 21.5, 70, undefined, 0), { start: 20, end: 45 });
  // A named section (a tap on its name) never shifts.
  assert.deepEqual(sectionRepeat(null, spans, 21.5, 70, 1), { start: 20, end: 45 });
  assert.equal(sectionRepeat({ start: 45, end: 70 }, spans, 50, 70, 2), null);
  // Without naming a section, any loop (also a dragged one) turns off.
  assert.equal(sectionRepeat({ start: 3, end: 9 }, spans, 5, 70), null);
  // Nothing to repeat: past the last section, or a section beyond the media.
  assert.equal(sectionRepeat(null, spans, 90, 100), undefined);
  assert.equal(sectionRepeat(null, spans, 5, 44.8, 2), undefined);
  assert.equal(sectionRepeat(null, spans, 5, 70, 7), undefined);
  // An unknown duration (a clock still loading) keeps the section's end.
  assert.deepEqual(sectionRepeat(null, spans, 5, 0, 2), { start: 45, end: 80 });
});

test('slowerRate: one step down, back to normal from the slowest', () => {
  const rates = [0.5, 0.75, 0.9, 1, 1.25, 1.5];
  assert.equal(slowerRate(1, rates), 0.9);
  assert.equal(slowerRate(0.9, rates), 0.75);
  assert.equal(slowerRate(0.5, rates), 1);
  assert.equal(slowerRate(1.5, rates), 1.25);
  assert.equal(slowerRate(1, [0.25, 1]), 1); // never below half speed
  assert.equal(slowerRate(1, [1]), 1);
});
