// Plan against the same catalogue as the browser. IDs and budgets must never
// depend on fixture values, only the paths and goals do.
import { JOURNEYS } from './reach-journeys.mjs';

export const catalogue = () => JOURNEYS({ day: () => '2026-01-03', demo: {}, ids: {}, veraDay: '2026-01-05' });

export function selection(all, names) {
  for (const n of names) if (!all.some(j => n === j.id || n === j.persona)) throw Error('Unknown reach journey or persona: ' + n);
  return names.length ? all.filter(j => names.includes(j.id) || names.includes(j.persona)) : all;
}

// Split the large member and leader groups across independent fixtures.
// Keep short selections on one lane and each person's journeys in order.
export function partition(list) {
  if (list.length < 24) return [list];
  const lanes = [[], []], loads = [0, 0];
  for (const group of Map.groupBy(list, j => j.persona).values()) {
    const local = [0, 0];
    for (const j of group) {
      const i = local[0] === local[1] ? +(loads[0] > loads[1]) : +(local[0] > local[1]);
      const cost = j.noPath ? 0.1 : 1 + (j.alts?.length || 0) + (j.trigger?.path ? 1 : 0);
      lanes[i].push(j);
      local[i] += cost;
      loads[i] += cost;
    }
  }
  return lanes;
}

export function combine(expected, parts) {
  const rows = new Map(parts.flatMap(p => p.journeys.map(r => [r.id, r])));
  if (rows.size !== expected.length || parts.reduce((n, p) => n + p.journeys.length, 0) !== rows.size ||
      expected.some(j => !rows.has(j.id))) throw Error('Missing or duplicate reach results');
  // Check every requested start, even in a filtered run. An attempted
  // route can fail, but dropping one of its widths must also fail the run.
  for (const j of expected) {
    const row = rows.get(j.id);
    if (row.noPath !== j.noPath || row.none !== row.noPath)
      throw Error(`${j.id}: runtime exclusion differs from the catalogue`);
    const paths = j.noPath ? [] : ['start-390','start-1440'];
    if (j.trigger?.path) paths.push('trigger-390','trigger-1440');
    if (!row.results || paths.length !== Object.keys(row.results).length ||
        paths.some(path => typeof row.results[path]?.ok !== 'boolean'))
      throw Error(`${j.id}: missing or unexpected reach measurements`);
  }
  return { ...parts[0], exclusions: expected.filter(j=>j.noPath).length, gaps: parts.flatMap(p => p.gaps || []), journeys: expected.map(j => rows.get(j.id)), pageErrors: parts.flatMap(p => p.pageErrors),
    shards: parts.map(p => ({ name: p.shard, peakMiB: p.peakMiB, journeys: p.journeys.length })) };
}

// Narrow only when every changed screen has a rule. The general script
// selector still owns the file globs, shared-file narrowing and exclusions.
export function changedJourneys(all, why, text) {
  const rules = [...text.matchAll(/^# reach-screen (.+?) => (.+)$/gm)]
    .map(([, scripts, pattern]) => [scripts.split(' '), new RegExp(pattern, 'i')]);
  const keep = new Set();
  for (const [, scripts] of why) {
    if (scripts.every(n => n === 'none' || n.startsWith('('))) continue;
    if (scripts.includes('ALL')) return all;
    const patterns = rules.filter(([names]) => names.some(n => scripts.includes(n)));
    if (!patterns.length) return all;
    const hits = all.filter(j => patterns.some(([, re]) =>
      re.test(j.id + ' ' + JSON.stringify([j.home, j.trigger, j.steps, j.alts, j.goal]))));
    if (!hits.length) return all;
    for (const j of hits) keep.add(j.id);
  }
  return all.filter(j => keep.has(j.id));
}
