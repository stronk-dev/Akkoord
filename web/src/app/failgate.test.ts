import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failGate, FAIL_BACKOFF } from './failgate.ts';

test('a key that never failed may be tried', () => {
  const g = failGate(1000, () => 0);
  assert.ok(g.mayTry('song:1'));
});
test('a failed key waits for the backoff, then may be tried once more', () => {
  let now = 0;
  const g = failGate(1000, () => now);
  g.fail('song:1');
  assert.ok(!g.mayTry('song:1'));
  assert.ok(g.mayTry('song:2'));
  now = 999; assert.ok(!g.mayTry('song:1'));
  now = 1000; assert.ok(g.mayTry('song:1'));
});
test('success forgets the failure; clear forgets all', () => {
  const g = failGate(1000, () => 0);
  g.fail('a'); g.fail('b');
  g.ok('a');
  assert.ok(g.mayTry('a'));
  assert.ok(!g.mayTry('b'));
  g.clear();
  assert.ok(g.mayTry('b'));
});
test('the default backoff is long enough to break a draw loop and short enough to recover', () => {
  assert.ok(FAIL_BACKOFF >= 10_000 && FAIL_BACKOFF <= 120_000);
});

// The ROB-0 guard: a view that loads on demand inside its draw, with every request failing
// (offline, a 404, a 5xx), may ask at most once per backoff, however often it is redrawn.
// This is the shape of live.ts (presence titles) and remarkmarks.ts (the Tekst tab), reduced
// to the gate, the cache and the redraw-on-settle that made them loop.
async function drive(view: (draw: () => void, now: () => number) => () => void, ms: number) {
  let now = 0, draws = 0;
  const draw = view(() => { draws++; if (draws < 10_000) queueMicrotask(draw) }, () => now);
  draw();
  for (; now < ms; now += 100) await new Promise(r => setTimeout(r, 0));
  return draws;
}
test('a draw that loads with every request failing asks once per backoff, not in a loop', async () => {
  let asked = 0;
  const failing = async () => { asked++; return undefined };
  const view = (redraw: () => void, now: () => number) => {
    const gate = failGate(FAIL_BACKOFF, now);
    let cache: string | undefined, busy = false;
    return function draw() {
      if (cache !== undefined || busy || !gate.mayTry('k')) return;
      busy = true;
      void failing().then(v => { if (v === undefined) gate.fail('k'); else { cache = v; gate.ok('k') } busy = false; if (v !== undefined) redraw() });
    };
  };
  await drive(view, 5000);
  assert.ok(asked <= 1, `asked ${asked} times in 5 s`);
});
test('the unguarded shape (redraw in finally, failure not remembered) is caught by the same harness', async () => {
  let asked = 0;
  const failing = async () => { asked++; return undefined };
  const view = (redraw: () => void) => {
    let cache: string | undefined, busy = false;
    return function draw() {
      if (cache !== undefined || busy) return;
      busy = true;
      void failing().then(v => { if (v !== undefined) cache = v }).finally(() => { busy = false; redraw() });
    };
  };
  await drive(view, 500);
  assert.ok(asked > 50, `the loop asked only ${asked} times: the harness would not see it`);
});
