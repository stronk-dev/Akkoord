// One key per meaning (M54, A2 COH-7). A `ui<Domain>.` key was written for
// one screen's words; used from a screen of another domain it carries a
// meaning there too, and a translator or a copy edit that fixes one breaks
// the other. Each file's home domain is the ui domain it uses most. A key
// used in a file of another home domain is a reuse. The reuses on master
// when this guard came are listed in keyreuse.known.json: a new one fails,
// and a listed one that no longer happens fails until it is removed from the
// list (KEYREUSE_SHRINK=1 rewrites the list without it). Give the second
// meaning its own key in the file's domain, or a neutral key outside ui*.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';

const dir = new URL('./', import.meta.url);
const knownUrl = new URL('keyreuse.known.json', dir);

function files(rel = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(new URL(rel, dir))) {
    const path = rel + name;
    if (statSync(new URL(path, dir)).isDirectory()) out.push(...files(path + '/'));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

/** "file → key" for every ui key used outside its domain's files. */
export function reuses(): string[] {
  const out = new Set<string>();
  for (const f of files()) {
    const keys = [...readFileSync(new URL(f, dir), 'utf8').matchAll(/['"`](ui[A-Z][A-Za-z]+)\.([A-Za-z0-9_]+)['"`]/g)].map(m => [m[1], m[1] + '.' + m[2]] as const);
    if (!keys.length) continue;
    const count = new Map<string, number>();
    for (const [d] of keys) count.set(d, (count.get(d) ?? 0) + 1);
    const home = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    for (const [d, k] of keys) if (d !== home) out.add(`${f} → ${k}`);
  }
  return [...out].sort();
}

test('one key per meaning: no new ui key reused outside its domain (M54, A2 COH-7)', () => {
  const now = reuses(), known: string[] = JSON.parse(readFileSync(knownUrl, 'utf8')).known;
  if (process.env.KEYREUSE_SEED === '1') { writeFileSync(knownUrl, JSON.stringify({ known: now }, null, 1) + '\n'); return }
  const fresh = now.filter(x => !known.includes(x));
  assert.deepEqual(fresh, [], 'a ui key reused in a file of another domain: give this meaning its own key');
  const gone = known.filter(x => !now.includes(x));
  if (process.env.KEYREUSE_SHRINK === '1' && gone.length) { writeFileSync(knownUrl, JSON.stringify({ known: known.filter(x => now.includes(x)) }, null, 1) + '\n'); return }
  assert.deepEqual(gone, [], 'fixed reuses: remove them from keyreuse.known.json (KEYREUSE_SHRINK=1)');
});
