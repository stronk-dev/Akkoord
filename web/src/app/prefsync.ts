// Settings follow the account (pure part, unit-tested in prefsync.test.ts).
//
// Three layers make the settings a page uses:
//   defaults (code) <- account document (server, cached in localStorage) <- device overrides (localStorage only)
// The account document is saved with a revision. A save on a stale revision
// gets the current document back (409); we then merge key by key against the
// last document both sides agreed on (base): a key this device changed since
// base keeps this device's value, every other key takes the server's.

export type Doc = Record<string, unknown>;

/** What this device knows about the account document. */
export interface SyncState {
  member: number; // whose document this is (another login starts over)
  rev: number; // server revision of base (0: none yet)
  base: Doc | null; // last document both sides agreed on; null: never synced
  dirty: boolean; // the cached account document has changes the server lacks
}

export const fresh = (member = 0): SyncState => ({ member, rev: 0, base: null, dirty: false });

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Three-way merge over the union of keys. Absent keys count as undefined (and stay absent). */
export function merge3(base: Doc | null, mine: Doc, theirs: Doc): Doc {
  const out: Doc = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = base && !same(mine[k], base[k]) ? mine[k] : k in theirs ? theirs[k] : base ? undefined : mine[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Settings for this page: known keys only, each with the type of its default. */
export function effective<T extends object>(defaults: T, account: Doc, device: Doc): T {
  const out = { ...defaults } as Record<string, unknown>;
  for (const layer of [account, device])
    for (const [k, v] of Object.entries(layer))
      if (k in out && typeof v === typeof out[k] && v !== null) out[k] = v;
  return out as T;
}

export interface Remote { rev: number; settings: Doc }
export interface Step { state: SyncState; account: Doc; push: boolean }

/** The server's document arrived (GET, or a 409 body). Decide what the account becomes and whether to save. */
export function receive(s: SyncState, account: Doc, theirs: Remote): Step {
  const t = theirs.settings ?? {};
  if (s.base === null) {
    // First contact for this login. An empty account is seeded with what this
    // device has (the migration from per-device settings); otherwise the
    // account wins and this device's old values are dropped.
    if (theirs.rev === 0) return { state: { ...s, dirty: Object.keys(account).length > 0 }, account, push: Object.keys(account).length > 0 };
    return { state: { ...s, rev: theirs.rev, base: t, dirty: false }, account: { ...t }, push: false };
  }
  if (theirs.rev < s.rev) return { state: s, account, push: s.dirty }; // an old (offline) copy
  if (!s.dirty) return { state: { ...s, rev: theirs.rev, base: t }, account: { ...t }, push: false };
  const merged = merge3(s.base, account, t);
  return { state: { ...s, rev: theirs.rev, base: t, dirty: !same(merged, t) }, account: merged, push: !same(merged, t) };
}

/** A save of `sent` was accepted as revision rev. Still dirty if the account changed meanwhile. */
export function saved(s: SyncState, account: Doc, sent: Doc, rev: number): SyncState {
  return { ...s, rev, base: sent, dirty: !same(account, sent) };
}
