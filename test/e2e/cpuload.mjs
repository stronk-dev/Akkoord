// CPU and memory pressure during a run (Q32): the runner samples its own
// cgroup (cgroup v2: cpu.stat, cpu.pressure, memory.pressure) and the host
// (/proc/loadavg, /proc/pressure/cpu) every few seconds, and names the load
// beside each failed script and in the summary. Read-only; on a host without
// these files it records nothing and prints nothing.
import { readFileSync } from 'node:fs';

const read = f => { try { return readFileSync(f, 'utf8') } catch { return '' } };

// "usage_usec 12\nnr_throttled 3" -> { usage_usec: 12, nr_throttled: 3 }
export function parseKV(text) {
  const o = {};
  for (const l of text.split('\n')) { const [k, v] = l.trim().split(/\s+/); if (k && v !== undefined && !isNaN(+v)) o[k] = +v }
  return o;
}

// "some avg10=1.00 avg60=0.50 avg300=0.10 total=123\nfull ..." -> { some: { avg10: 1, total: 123, ... }, full: ... }
export function parsePressure(text) {
  const o = {};
  for (const l of text.split('\n')) {
    const [kind, ...kv] = l.trim().split(/\s+/);
    if (!kind) continue;
    o[kind] = Object.fromEntries(kv.map(x => x.split('=')).filter(([, v]) => v !== undefined).map(([k, v]) => [k, +v]));
  }
  return o;
}

// The process's own cgroup v2 directory, or '' (cgroup v1, macOS, unreadable).
export function cgroupDir(proc = read('/proc/self/cgroup')) {
  const line = proc.split('\n').find(l => l.startsWith('0::'));
  if (!line) return '';
  const dir = '/sys/fs/cgroup' + line.slice(3).trim().replace(/\/$/, '');
  return read(dir + '/cpu.stat') ? dir : '';
}

// The CPUs the cgroup may use (cpu.max "quota period"), or 0 when unlimited or unknown.
export function cpuLimit(dir = cgroupDir()) {
  const [q, per] = (dir ? read(dir + '/cpu.max') : '').trim().split(/\s+/);
  return q && q !== 'max' && +per ? +q / +per : 0;
}

// One sample: times in microseconds, t in milliseconds.
export function sample(dir, t = Date.now()) {
  const cpu = parseKV(read(dir + '/cpu.stat'));
  const cp = parsePressure(read(dir + '/cpu.pressure')), mp = parsePressure(read(dir + '/memory.pressure'));
  const hp = parsePressure(read('/proc/pressure/cpu'));
  const load1 = +(read('/proc/loadavg').split(' ')[0] || 0);
  return { t, usage: cpu.usage_usec || 0, throttled: cpu.throttled_usec || 0, cpuSome: cp.some?.total || 0, memSome: mp.some?.total || 0, hostSome: hp.some?.total || 0, load1 };
}

// Load between two samples: cores busy, the share of time some task waited
// for CPU (own cgroup and host) or memory, seconds throttled by the quota.
export function between(a, b) {
  const us = Math.max(1, (b.t - a.t) * 1000);
  return {
    secs: (b.t - a.t) / 1000,
    cores: (b.usage - a.usage) / us,
    cpuStall: (b.cpuSome - a.cpuSome) / us,
    memStall: (b.memSome - a.memSome) / us,
    hostStall: (b.hostSome - a.hostSome) / us,
    throttledS: (b.throttled - a.throttled) / 1e6,
    load1: Math.max(a.load1, b.load1),
  };
}

const pct = x => `${Math.round(x * 100)}%`;
export const describe = w => `${w.cores.toFixed(1)} cores, cpu stall ${pct(w.cpuStall)}, host stall ${pct(w.hostStall)}, mem stall ${pct(w.memStall)}, throttled ${w.throttledS.toFixed(1)}s, host load ${w.load1.toFixed(0)}`;

// The window [t0, t1] of a list of samples (nearest samples outside it included).
export function window(samples, t0, t1) {
  if (samples.length < 2) return null;
  let i = samples.findLastIndex(s => s.t <= t0); if (i < 0) i = 0;
  let j = samples.findIndex(s => s.t >= t1); if (j < 0) j = samples.length - 1;
  return j > i ? between(samples[i], samples[j]) : null;
}

// The worst stretch of `span` ms (by cpu stall) and the whole run.
export function summary(samples, span = 30000) {
  if (samples.length < 2) return '';
  const all = between(samples[0], samples.at(-1));
  let worst = null;
  for (let i = 0, j = 0; i < samples.length; i++) {
    while (j < samples.length - 1 && samples[j].t - samples[i].t < span) j++;
    if (j <= i) break;
    const w = between(samples[i], samples[j]);
    if (!worst || w.cpuStall > worst.cpuStall) worst = w;
  }
  return `load over the run: ${describe(all)}; worst ${span / 1000}s: ${describe(worst)}`;
}

export function start(ms = 2000) {
  const dir = cgroupDir(), samples = [];
  if (!dir) return { samples, window: () => null, summary: () => '', stop() {} };
  samples.push(sample(dir));
  const timer = setInterval(() => samples.push(sample(dir)), ms);
  timer.unref();
  return {
    samples,
    window: (t0, t1) => window(samples, t0, t1),
    summary: () => summary(samples),
    stop() { clearInterval(timer); samples.push(sample(dir)) },
  };
}
