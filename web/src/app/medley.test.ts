import test from 'node:test';
import assert from 'node:assert/strict';
import { places, ranges, runsOn, canJoin, tidy, setJoin, dissolve, rename, remove, insertAfterSlot, step, drop, toEnd, slotSeconds, nameOf, plain, type SlotItem } from './medley.ts';

const S = (song: number, o: Partial<SlotItem> & { transpose?: number; capo?: number } = {}) => ({ song, ...o });
const B = () => ({ break: true });
const songsOf = (xs: SlotItem[]) => xs.map(x => x.break ? 'P' : String(x.song) + (x.join ? '+' : ''));

test('a medley is one numbered slot; breaks are slots without a number', () => {
  const set = [S(1), S(2), S(3, { join: true }), S(4, { join: true }), B(), S(5)];
  assert.deepEqual(ranges(set), [[0, 1], [1, 4], [4, 5], [5, 6]]);
  const ps = places(set);
  assert.deepEqual(ps.map(p => p.n), [1, 2, 2, 2, 0, 3]);
  assert.deepEqual(ps.map(p => p.slot), [0, 1, 1, 1, 2, 3]);
  assert.deepEqual(ps.slice(1, 4).map(p => [p.pos, p.size]), [[0, 3], [1, 3], [2, 3]]);
  // Without medleys the slots are the items, so every counter reads as before.
  const flat = [S(1), B(), S(2)];
  assert.deepEqual(places(flat).map(p => [p.n, p.slot, p.size]), [[1, 0, 1], [0, 1, 1], [2, 2, 1]]);
});

test('a run-on mark at the top or after a break is ignored and dropped on tidy', () => {
  const set = [S(1, { join: true }), B(), S(2, { join: true }), S(3, { join: true })];
  assert.equal(runsOn(set, 0), false);
  assert.equal(runsOn(set, 2), false);
  assert.equal(runsOn(set, 3), true);
  assert.deepEqual(songsOf(tidy(set)), ['1', 'P', '2', '3+']);
  assert.equal(canJoin(set, 2), false);
  assert.equal(canJoin(set, 3), true);
});

test('each song keeps its own key, capo, version and tempo inside a medley', () => {
  const set = [S(1, { transpose: 2 } as any), S(2, { capo: 3, join: true } as any)];
  const out = setJoin(set, 1, true) as any[];
  assert.equal(out[0].transpose, 2);
  assert.equal(out[1].capo, 3);
});

test('setJoin marks and splits; joining two medleys keeps the first name', () => {
  let set: SlotItem[] = [S(1, { medley: 'Hollands' }), S(2, { join: true }), S(3, { medley: 'Kade' }), S(4, { join: true })];
  set = setJoin(set, 2, true);
  assert.deepEqual(songsOf(set), ['1', '2+', '3+', '4+']);
  assert.equal(nameOf(set, places(set)[3]), 'Hollands');
  assert.equal(set[2].medley, undefined);
  set = setJoin(set, 2, false);
  assert.deepEqual(songsOf(set), ['1', '2+', '3', '4+']);
  // A name on a song that no longer starts a medley goes.
  assert.deepEqual(tidy([S(1, { medley: 'x' }), S(2)]).map(x => x.medley), [undefined, undefined]);
  // Not after a break.
  assert.deepEqual(songsOf(setJoin([B(), S(2)], 1, true)), ['P', '2']);
});

test('rename and dissolve', () => {
  let set: SlotItem[] = [S(1), S(2, { join: true })];
  set = rename(set, 1, '  Hollandse medley  ');
  assert.equal(set[0].medley, 'Hollandse medley');
  assert.equal(rename(set, 0, '').at(0)!.medley, undefined);
  assert.deepEqual(songsOf(dissolve(set, 1)), ['1', '2']);
  assert.equal(dissolve(set, 1)[0].medley, undefined);
});

test('removing the first song passes the medley and its name on', () => {
  const set = [S(1, { medley: 'Hollands' }), S(2, { join: true }), S(3, { join: true })];
  const out = remove(set, 0);
  assert.deepEqual(songsOf(out), ['2', '3+']);
  assert.equal(out[0].medley, 'Hollands');
  // A two-song medley that loses one is a single song again, without a name.
  const two = remove([S(1, { medley: 'x' }), S(2, { join: true })], 0);
  assert.deepEqual(two, [{ song: 2 }]);
  assert.deepEqual(songsOf(remove(set, 1)), ['1', '3+']);
});

test('Dubbel and Pauze hierna go after the whole medley', () => {
  const set = [S(1), S(2, { join: true }), S(3)];
  const r = insertAfterSlot(set, 0, S(1, { join: true }));
  assert.equal(r.at, 2);
  assert.deepEqual(songsOf(r.items), ['1', '2+', '1', '3']);
  assert.deepEqual(songsOf(insertAfterSlot(set, 1, B()).items), ['1', '2+', 'P', '3']);
});

test('arrows: inside a medley songs swap and the marks stay; the medley line moves it whole', () => {
  const set = [S(9), S(1, { medley: 'M', transpose: 2 } as any), S(2, { join: true }), S(3, { join: true }), S(8)];
  const inside = step(set, 2, -1)!;
  assert.equal(inside.at, 1);
  assert.deepEqual(songsOf(inside.items), ['9', '2', '1+', '3+', '8']);
  assert.equal(inside.items[1].medley, 'M');
  assert.equal((inside.items[2] as any).transpose, 2);
  assert.equal(step(set, 1, -1), null, 'not out of the medley by the arrows');
  assert.equal(step(set, 3, 1), null);
  const down = step(set, 1, 1, true)!;
  assert.deepEqual(songsOf(down.items), ['9', '8', '1', '2+', '3+']);
  assert.equal(down.at, 2);
  const up = step(set, 1, -1, true)!;
  assert.deepEqual(songsOf(up.items), ['1', '2+', '3+', '9', '8']);
  // A single song moves past the whole medley.
  assert.deepEqual(songsOf(step(set, 4, -1)!.items), ['9', '8', '1', '2+', '3+']);
  assert.deepEqual(songsOf(step(set, 0, 1)!.items), ['1', '2+', '3+', '9', '8']);
});

test('drag: within a medley reorders it, elsewhere moves the whole slot', () => {
  const set = [S(9), S(1), S(2, { join: true }), S(3, { join: true }), S(8)];
  assert.deepEqual(songsOf(drop(set, 3, 1)), ['9', '3', '1+', '2+', '8']);
  assert.deepEqual(songsOf(drop(set, 2, 4)), ['9', '8', '1', '2+', '3+']);
  assert.deepEqual(songsOf(drop(set, 1, 0)), ['1', '2+', '3+', '9', '8']);
  assert.deepEqual(songsOf(drop(set, 4, 0)), ['8', '9', '1', '2+', '3+']);
  assert.deepEqual(songsOf(drop(set, 0, 2)), ['1', '2+', '3+', '9', '8']);
  assert.deepEqual(songsOf(toEnd(set, 3, true)), ['1', '2+', '3+', '9', '8']);
  assert.deepEqual(songsOf(toEnd(set, 1, false)), ['9', '8', '1', '2+', '3+']);
});

test("the slot's length is the sum of its songs and says how many are known", () => {
  const set = [S(1), S(2, { join: true }), S(3, { join: true })];
  const len: Record<number, number> = { 1: 200, 2: 0, 3: 180 };
  assert.deepEqual(slotSeconds(set, places(set)[0], it => len[it.song!]), { sec: 380, known: 2, songs: 3 });
});

test('older readers and exports see the same songs one after another', () => {
  const set = [S(1, { medley: 'Hollands', transpose: 2 } as any), S(2, { join: true, capo: 1 } as any), B(), S(3)];
  const old = plain(set);
  assert.deepEqual(old, [{ song: 1, transpose: 2 }, { song: 2, capo: 1 }, { break: true }, { song: 3 }]);
  // A reader that ignores unknown fields gets the same order and gig settings.
  const json = JSON.parse(JSON.stringify(set)).map(({ song, transpose, capo, break: b }: any) => ({ song, transpose, capo, break: b }));
  assert.deepEqual(json.map((x: any) => x.song ?? 'P'), [1, 2, 'P', 3]);
});
