// The run's load sampler (cpuload.mjs): parsing cgroup v2 files and the
// windows the runner prints beside a failed script (Q32).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKV, parsePressure, cgroupDir, between, window, summary, describe } from './cpuload.mjs';

test('parses cpu.stat and pressure files', () => {
  assert.deepEqual(parseKV('usage_usec 2000000\nnr_throttled 4\nthrottled_usec 500000\n'), { usage_usec: 2000000, nr_throttled: 4, throttled_usec: 500000 });
  const p = parsePressure('some avg10=1.50 avg60=0.20 avg300=0.00 total=1234\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=10\n');
  assert.equal(p.some.total, 1234); assert.equal(p.some.avg10, 1.5); assert.equal(p.full.total, 10);
});

test('finds the cgroup v2 path only on a unified hierarchy', () => {
  assert.equal(cgroupDir('12:cpu:/x\n'), '');
  assert.equal(cgroupDir(''), '');
});

const s = (t, usage, cpuSome, throttled = 0, load1 = 1) => ({ t, usage, throttled, cpuSome, memSome: 0, hostSome: 0, load1 });

test('a window gives cores, stall share and throttled seconds', () => {
  const w = between(s(0, 0, 0), s(10000, 20e6, 5e6, 3e6, 40));
  assert.equal(w.cores, 2); assert.equal(w.cpuStall, 0.5); assert.equal(w.throttledS, 3); assert.equal(w.load1, 40);
  assert.match(describe(w), /^2\.0 cores, cpu stall 50%, .*throttled 3\.0s, host load 40$/);
  const all = [s(0, 0, 0), s(2000, 1e6, 0), s(4000, 2e6, 2e6), s(6000, 3e6, 2e6)];
  assert.equal(window(all, 2500, 3500).cpuStall, 1); // samples 2000..4000
  assert.equal(window([s(0, 0, 0)], 0, 1), null);
  assert.match(summary(all, 2000), /worst 2s: .*cpu stall 100%/);
});

test('reads the CPU limit of cpu.max', async () => {
  const { cpuLimit } = await import('./cpuload.mjs');
  assert.equal(cpuLimit(''), 0);
});
