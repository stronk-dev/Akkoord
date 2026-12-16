import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toSegments, fromSegments, segAt, split, merge, setSkip, link, toSong, remove, moveBoundary, boundaryNear, paint,
  suggestions, accept, adopt, renumber, findSeg, segName, reanchor, closeEdges, audible, endTol, type Doc, type TChapter,
} from './timeline.ts';

// 0-10 talk (skipped), 10-60 song A, 60-70 pause (skipped), 70-120 song B, 120-130 tail (played)
const base = (): Doc => ({
  chapters: [
    { start: 10, end: 60, title: 'Eerste', id: 'aaaa1111', song: 1, marks: [{ t: 20, label: 'solo' }, { t: 50, label: 'slot' }] },
    { start: 70, end: 120, title: 'Nummer 2', id: 'bbbb2222', gain: 3 },
  ],
  skips: [{ start: 0, end: 10 }, { start: 60, end: 70 }],
});
const D = 130;
const kinds = (d: Doc) => toSegments(d, D).map(s => `${s.kind[0]}${s.skip ? '-' : '+'}${s.start}-${s.end}`).join(' ');

test('toSegments: songs, pauses and the skip state cover the timeline without gaps', () => {
  const segs = toSegments(base(), D);
  assert.equal(kinds(base()), 'p-0-10 s+10-60 p-60-70 s+70-120 p+120-130');
  assert.equal(segs[1].ch, 0); assert.equal(segs[3].ch, 1); assert.equal(segs[4].ch, -1);
  // a skip inside a song cuts it into parts of the same chapter
  const d = { ...base(), skips: [...base().skips, { start: 30, end: 35 }].sort((a, b) => a.start - b.start) };
  assert.equal(kinds(d), 'p-0-10 s+10-30 s-30-35 s+35-60 p-60-70 s+70-120 p+120-130');
  assert.deepEqual(toSegments({ chapters: [], skips: [] }, 0), []);
  assert.equal(segAt(segs, 65), 2); assert.equal(segAt(segs, 130), 4); assert.equal(segAt(segs, 200), -1);
});

test('fromSegments(toSegments(doc)) gives the document back', () => {
  const d = base(), back = fromSegments(toSegments(d, D), d.chapters);
  assert.deepEqual(back.chapters, d.chapters);
  assert.deepEqual(back.skips, d.skips);
  assert.equal(back.bounds, undefined);
});

test('split: a song becomes two chapters, markers go with their half; the second is new', () => {
  const d = split(base(), D, 40)!;
  assert.equal(kinds(d), 'p-0-10 s+10-40 s+40-60 p-60-70 s+70-120 p+120-130');
  assert.deepEqual(d.chapters.map(c => [c.title, c.id, c.song, c.marks?.map(m => m.label)]), [
    ['Eerste', 'aaaa1111', 1, ['solo']], ['Nummer 2', undefined, undefined, ['slot']], ['Nummer 3', 'bbbb2222', undefined, undefined]]);
  assert.equal(d.chapters[2].gain, 3, 'other fields stay');
  assert.equal(split(base(), D, 10.1), null, 'too close to the edge');
});

test('split: a pause gets a session split point, its halves can then differ', () => {
  const d = split(base(), D, 125)!;
  assert.deepEqual(d.bounds, [125]);
  assert.equal(kinds(d), 'p-0-10 s+10-60 p-60-70 s+70-120 p+120-125 p+125-130');
  const s = setSkip(d, D, 5, true)!;
  assert.equal(kinds(s), 'p-0-10 s+10-60 p-60-70 s+70-120 p+120-125 p-125-130');
  assert.equal(s.bounds, undefined, 'the halves differ now: no session point needed');
  // a skipped pause split in two
  const k = split(base(), D, 5)!;
  assert.equal(kinds(k), 'p-0-5 p-5-10 s+10-60 p-60-70 s+70-120 p+120-130');
  assert.deepEqual(k.skips, base().skips, 'nothing stored changes');
});

test('merge: the song wins over a pause; two songs become the first with both markers', () => {
  // song A + the skipped pause after it: A runs on to 70, played
  const a = merge(base(), D, 1)!;
  assert.equal(kinds(a), 'p-0-10 s+10-70 s+70-120 p+120-130');
  assert.equal(a.chapters[0].end, 70);
  // pause before song B: B starts at 60
  const b = merge(base(), D, 2)!;
  assert.equal(kinds(b), 'p-0-10 s+10-60 s+60-120 p+120-130');
  assert.equal(b.chapters[1].start, 60); assert.equal(b.chapters[1].id, 'bbbb2222');
  // two songs
  const two = merge(merge(base(), D, 1)!, D, 1)!;
  assert.equal(kinds(two), 'p-0-10 s+10-120 p+120-130');
  assert.equal(two.chapters.length, 1);
  assert.equal(two.chapters[0].id, 'aaaa1111');
  assert.deepEqual(two.chapters[0].marks?.map(m => m.label), ['solo', 'slot']);
  // two pauses: the first's setting
  const p = merge(split(base(), D, 125)!, D, 4)!;
  assert.equal(kinds(p), 'p-0-10 s+10-60 p-60-70 s+70-120 p+120-130');
  assert.equal(merge(base(), D, 4), null, 'nothing after the last');
});

test('setSkip: on and off for one segment, also a part of a song', () => {
  const d = setSkip(base(), D, 0, false)!;
  assert.deepEqual(d.skips, [{ start: 60, end: 70 }]);
  const s = setSkip(base(), D, 1, true)!;
  assert.deepEqual(s.skips, [{ start: 0, end: 70 }], 'touching skips are one span');
  assert.equal(kinds(s), 'p-0-10 s-10-60 p-60-70 s+70-120 p+120-130', 'but still three segments');
  assert.equal(setSkip(base(), D, 1, false), null, 'no change');
});

test('link: a song gets a band song (and its name unless named by hand); a pause becomes a song', () => {
  const titleOf = (id: number) => ({ 1: 'Eerste', 7: 'Zevende' } as Record<number, string>)[id] ?? '';
  const a = link(base(), D, 3, 7, titleOf)!;
  assert.equal(a.chapters[1].song, 7); assert.equal(a.chapters[1].title, '', 'named by the song: no subtitle');
  const b = link(base(), D, 1, 7, titleOf)!;
  assert.equal(b.chapters[0].title, '', 'the old song\'s title was not given by hand');
  assert.equal(segName(b, toSegments(b, D)[1], titleOf), 'Zevende');
  const same = { ...base(), chapters: [{ ...base().chapters[0], title: 'zevende' }, base().chapters[1]] };
  const ln = link(same, D, 1, 7, titleOf)!;
  assert.equal(ln.chapters[0].title, 'zevende', 'a title equal to the new song is kept…');
  assert.equal(segName(ln, toSegments(ln, D)[1], titleOf), 'Zevende', '…and shows no subtitle');
  const sub = { ...base(), chapters: [{ ...base().chapters[0], title: 'warmup' }, base().chapters[1]] };
  const ls = link(sub, D, 1, 7, titleOf)!;
  assert.equal(ls.chapters[0].title, 'warmup'); assert.equal(segName(ls, toSegments(ls, D)[1], titleOf), 'Zevende · warmup');
  const named = { ...base(), chapters: [{ ...base().chapters[0], title: 'Lange versie' }, base().chapters[1]] };
  assert.equal(link(named, D, 1, 7, titleOf)!.chapters[0].title, 'Lange versie');
  const p = link(base(), D, 4, 7, titleOf)!;
  assert.equal(kinds(p), 'p-0-10 s+10-60 p-60-70 s+70-120 s+120-130');
  assert.equal(p.chapters[2].song, 7);
  const none = link(base(), D, 1, 0, titleOf)!;
  assert.equal(none.chapters[0].song, undefined); assert.equal(none.chapters[0].title, 'Nummer 1');
});

test('toSong and remove: a pause becomes a song and back; the audio and skips stay', () => {
  const s = toSong(base(), D, 4)!;
  assert.equal(s.chapters[2].title, 'Nummer 3');
  assert.equal(toSong(base(), D, 1), null, 'already a song');
  const r = remove(base(), D, 1)!;
  assert.equal(kinds(r), 'p-0-10 p+10-60 p-60-70 s+70-120 p+120-130');
  assert.equal(r.chapters.length, 1);
  assert.equal(r.chapters[0].title, 'Nummer 1', 'renumbered');
  assert.equal(remove(base(), D, 0), null, 'a pause cannot be removed');
});

test('moveBoundary: both sides follow, clamped; boundaryNear finds it', () => {
  const segs = toSegments(base(), D);
  assert.equal(boundaryNear(segs, 59.3, 1), 1);
  assert.equal(boundaryNear(segs, 64, 1), -1);
  const d = moveBoundary(base(), D, 1, 57)!;
  assert.equal(d.chapters[0].end, 57); assert.deepEqual(d.skips[1], { start: 57, end: 70 });
  const far = moveBoundary(base(), D, 1, 500)!;
  assert.equal(far.chapters[0].end, 69.5, 'the next segment keeps half a second');
  assert.equal(moveBoundary(base(), D, 1, 60), null, 'no change');
  // markers that end up outside go
  const m = moveBoundary(base(), D, 1, 45)!;
  assert.deepEqual(m.chapters[0].marks?.map(x => x.label), ['solo']);
});

test('paint and suggestions: accept one, or adopt all keeping names', () => {
  // the detector hears song A from 12 to 58, a third song at 120-130, and B as it is
  const prop: Doc = { chapters: [{ start: 12, end: 58, title: 'Nummer 1' }, { start: 70, end: 120, title: 'Nummer 2' }, { start: 121, end: 130, title: 'Nummer 3' }],
    skips: [{ start: 0, end: 12 }, { start: 58, end: 70 }, { start: 120, end: 121 }] };
  const sg = suggestions(base(), prop, D);
  assert.ok(sg.some(s => s.kind === 'song' && s.start === 121 && s.ch === -1), 'a new song');
  assert.ok(!sg.some(s => s.kind === 'song' && s.start === 70), 'B is already right');
  const songA = sg.find(s => s.kind === 'song' && s.start === 12)!;
  assert.equal(songA.ch, 0, 'A moved 2 s: suggested, reusing the chapter');
  assert.ok(!suggestions(base(), prop, D, 2.5).some(s => s.start === 12), 'within a wider tolerance it is the same');
  const moved = accept(base(), D, songA)!;
  assert.equal(moved.chapters[0].id, 'aaaa1111'); assert.equal(moved.chapters[0].start, 12); assert.equal(moved.chapters[0].end, 58);
  const one = accept(base(), D, sg.find(s => s.start === 121)!)!;
  assert.equal(kinds(one), 'p-0-10 s+10-60 p-60-70 s+70-120 p+120-121 s+121-130');
  assert.equal(one.chapters[2].title, 'Nummer 3');
  const all = adopt(base(), prop, D);
  assert.equal(all.chapters[0].id, 'aaaa1111'); assert.equal(all.chapters[0].start, 12); assert.equal(all.chapters[0].title, 'Eerste');
  assert.equal(all.chapters[1].gain, 3);
  assert.equal(all.chapters.length, 3);
  assert.deepEqual(all.skips, prop.skips);
  // painting a pause into a song cuts it
  const p = paint(base(), D, { start: 30, end: 35 }, 'pause', true)!;
  assert.equal(kinds(p), 'p-0-10 s+10-30 p-30-35 s+35-60 p-60-70 s+70-120 p+120-130');
  assert.equal(p.chapters[1].id, undefined, 'the part after the cut cannot share the id');
});

test('renumber and findSeg', () => {
  const chs: TChapter[] = [{ start: 0, end: 1, title: 'Nummer 4' }, { start: 2, end: 3, title: 'Mijn lied' }, { start: 4, end: 5, title: 'Nummer' }];
  assert.deepEqual(renumber(chs).map(c => c.title), ['Nummer 1', 'Mijn lied', 'Nummer 3']);
  assert.equal(findSeg(toSegments(base(), D), { start: 60, end: 70 }), 2);
  assert.equal(findSeg([], null), -1);
});

// A session as the analysis proposes it on 144 s: lead-in, two songs, trailing silence skipped.
const session = (): Doc => ({
  chapters: [{ start: 1.5, end: 62.5, title: 'Nummer 1', id: 'aaaa1111' }, { start: 71.5, end: 132.5, title: 'Nummer 2', id: 'bbbb2222' }],
  skips: [{ start: 0, end: 1.5 }, { start: 62.5, end: 71.5 }, { start: 132.5, end: 144 }],
});
const tail = (d: Doc, D: number) => { const s = toSegments(d, D); return s[s.length - 1] };

test('reanchor: the server measured a longer recording; the trailing skip still reaches the end', () => {
  // without it the last 0.6 s would be a played pause
  const bad = tail(session(), 144.6);
  assert.ok(bad.kind === 'pause' && !bad.skip && bad.start === 144);
  const d = reanchor(session(), 144, 144.6)!;
  assert.deepEqual(d.skips[2], { start: 132.5, end: 144.6 });
  assert.deepEqual(d.chapters, session().chapters); // chapters that did not reach the end are untouched
  const t = tail(d, 144.6);
  assert.ok(t.kind === 'pause' && t.skip && t.start === 132.5 && t.end === 144.6);
  // shorter: clipped, still to the end
  assert.deepEqual(reanchor(session(), 144, 143.95)!.skips[2], { start: 132.5, end: 143.95 });
  // a song played to the very end stays whole (and keeps its markers)
  const end: Doc = { chapters: [{ start: 70, end: 130, title: 'Slot', marks: [{ t: 129, label: 'x' }] }], skips: [{ start: 0, end: 70 }] };
  assert.equal(reanchor(end, 130, 130.08)!.chapters[0].end, 130.08);
  // far off (another file?): only clipped, never stretched over unheard audio
  assert.equal(reanchor(session(), 144, 200), null);
  assert.equal(reanchor(session(), 144, 144), null);
  assert.ok(endTol(10800) > 30 && endTol(60) === 2);
});

test('closeEdges: a played sliver at either end becomes skipped; chapters never change', () => {
  // the tail a longer measured duration uncovered, next to the trailing skip
  const d = closeEdges(session(), 144.6)!;
  assert.deepEqual(d.skips[2], { start: 132.5, end: 144.6 });
  assert.deepEqual(d.chapters, session().chapters);
  // the old analysis left 0.5 s before the first song and 1 s after the last played (shorter than its shortest skip)
  const old: Doc = { chapters: session().chapters, skips: [{ start: 62.5, end: 71.5 }] };
  const fixed = closeEdges(old, 133.5)!;
  assert.deepEqual(fixed.skips, [{ start: 0, end: 1.5 }, { start: 62.5, end: 71.5 }, { start: 132.5, end: 133.5 }]);
  // not when it is loud (the caller looks at the waveform), or long, or already fine
  assert.equal(closeEdges(old, 133.5, () => false), null);
  assert.equal(closeEdges({ chapters: old.chapters, skips: [{ start: 0, end: 1.5 }, ...old.skips] }, 150), null);
  assert.equal(closeEdges(session(), 144), null);
  assert.equal(closeEdges({ chapters: [], skips: [] }, 10), null);
});

test('audible: what each chapter adds, from the segments; a real song is never 0', () => {
  const d = closeEdges(session(), 144.6)!;
  assert.deepEqual(audible(d, 144.6), [61, 61]);
  // a skip inside a song counts out; a chapter wholly skipped is 0
  assert.deepEqual(audible({ chapters: session().chapters, skips: [{ start: 10, end: 20 }, { start: 71.5, end: 132.5 }] }, 144), [51, 0]);
  // a stored duration that came out short (or is unknown) does not hide the last song
  assert.deepEqual(audible(session(), 70), [61, 61]);
  assert.deepEqual(audible(session(), 0), [61, 61]);
});

test('chapter version belongs to its song and stays on the original half only', () => {
  const d: Doc = { chapters: [{ start: 0, end: 70, song: 7, version: 42, title: '' }], skips: [] };
  const again = (song: number) => link(d, 70, 0, song, () => '')!.chapters[0].version;
  assert.equal(again(7), 42);
  assert.equal(again(0), undefined);
  assert.equal(again(3), undefined);
  assert.deepEqual(split(d, 70, 20)!.chapters.map(c => c.version), [42, undefined]);
});
