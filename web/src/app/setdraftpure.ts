// A set's draft on this device (setlists.ts): every edit is kept in
// localStorage until its save comes back. When the page goes away while the
// save is on its way, the band may already hold it under a newer revision.
// Opening the set again must then drop the draft, not report a conflict with
// the device's own save, and not hold the set as unsaved. Pure.

/** What a save sends (setlists.ts save): the rest of the doc is the server's. */
const SENT = ['name', 'date', 'place', 'items', 'targets', 'reserve'] as const;

type Doc = Partial<Record<(typeof SENT)[number], unknown>>;

/** Empty values (undefined, null, '', [] and {}) read as absent; object keys in any order. */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) { const a = v.map(canon).filter(x => x !== undefined); return a.length ? a : undefined }
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) { const c = canon((v as Record<string, unknown>)[k]); if (c !== undefined) o[k] = c }
    return Object.keys(o).length ? o : undefined;
  }
  return v === null || v === '' ? undefined : v;
}

/** The draft holds nothing the band does not already have: its save reached the server. */
export function draftSaved(draft: Doc, server: Doc): boolean {
  return SENT.every(k => JSON.stringify(canon(draft[k]) ?? null) === JSON.stringify(canon(server[k]) ?? null));
}
