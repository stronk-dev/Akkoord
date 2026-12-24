// Drafts on this device (W54, design S99 §4): text typed in a composer and not
// yet sent stays in localStorage under a key that names its band and member, so
// a band switch (a fresh page) or a plain reload never loses it, and another
// band's page never reads it. Pure: keys, values and the sweep; drafts.ts reads
// and writes storage.
//
// Key: akkoord.draft.{owner}.{kind}.{id}, owner = {band id}.{member id} for a
// band composer, scene.{account} for one outside a band (Scene, a musician's
// own posts). Two older formats stay readable forever, unchanged:
// - Overleg: akkoord.draft.{owner}.{conversation id} (kind 'conv', plain text);
// - songs:   akkoord.songs.draft.{band slug}.{owner}.{song id} (kind 'song', songs.ts).

export const PREFIX = 'akkoord.draft.';
export const SONG_PREFIX = 'akkoord.songs.draft.';
/** Drafts older than this are dropped at start-up. */
export const MAX_AGE = 30 * 864e5;

export type Kind = 'conv' | 'song' | 'take' | 'post' | 'reply' | 'prikbord' | 'plein' | 'release' | 'livechat' | 'note';
export interface Draft { v: string; t: number; m?: Record<string, number | string | boolean> }

/** The storage key of a draft. band: the band's slug, only for kind 'song'. */
export function draftKey(owner: string, kind: Kind, id: string | number, band = ''): string {
  if (kind === 'conv') return `${PREFIX}${owner}.${id}`;
  if (kind === 'song') return `${SONG_PREFIX}${band}.${owner}.${id}`;
  return `${PREFIX}${owner}.${kind}.${id}`;
}

/** A stored value: the JSON of a new draft, or the plain text of an Overleg draft. */
export function readDraft(raw: string | null): Draft | null {
  if (raw == null || raw === '') return null;
  if (raw[0] === '{') {
    try {
      const d = JSON.parse(raw);
      if (d && typeof d.v === 'string') return { v: d.v, t: Number(d.t) || 0, ...(d.m && typeof d.m === 'object' ? { m: d.m } : {}) };
    } catch { /* plain text that starts with a brace */ }
  }
  return { v: raw, t: 0 };
}

export const writeDraft = (v: string, now: number, m?: Draft['m']): string => JSON.stringify(m ? { v, t: now, m } : { v, t: now });

/** The owners of one account on this device: each band membership and the account's own scope. */
export function ownersOf(me: { account?: number; bands?: { id: number; member: number }[]; workspace?: { id: number }; id?: number } | null): string[] {
  if (!me) return [];
  const out = new Set<string>();
  if (me.workspace && me.id) out.add(`${me.workspace.id}.${me.id}`);
  for (const b of me.bands ?? []) out.add(`${b.id}.${b.member}`);
  if (me.account) out.add(`scene.${me.account}`);
  return [...out];
}

/** Does this key hold a draft (any format) of one of these owners? */
export function ownedBy(key: string, owners: string[]): boolean {
  if (key.startsWith(PREFIX)) {
    const rest = key.slice(PREFIX.length);
    return owners.some(o => rest.startsWith(o + '.'));
  }
  if (key.startsWith(SONG_PREFIX)) {
    const rest = key.slice(SONG_PREFIX.length);
    return owners.some(o => rest.startsWith(o + '.') || rest.includes('.' + o + '.'));
  }
  return false;
}

/** The new-format drafts older than MAX_AGE (Overleg's plain drafts carry no time and stay). */
export function staleKeys(entries: [string, string | null][], now: number): string[] {
  return entries.filter(([k, raw]) => {
    if (!k.startsWith(PREFIX)) return false;
    const d = readDraft(raw);
    return !!d && d.t > 0 && now - d.t > MAX_AGE;
  }).map(([k]) => k);
}
