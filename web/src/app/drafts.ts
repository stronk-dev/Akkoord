// Drafts on this device (W54, design S99 §4): the storage side of draftspure.ts.
// A composer keeps its text with keepDraft on every input, takes it back with
// takeDraft when it is drawn again and drops it once the text was sent. The key
// names the band and member (owner()), so a band switch, a fresh page by design,
// never loses a half-written comment and another band's page never reads it.
// Drafts never leave the device and are never shown outside their own field.
// Signing out warns about them (beforeSignOut), then clears this account's.

import { app, owner, esc } from './core.ts';
import { modal } from './core.ts';
import { t, tn } from './i18n.ts';
import { draftKey, readDraft, writeDraft, ownersOf, ownedBy, staleKeys, type Kind, type Draft } from './draftspure.ts';
import { RESUME_PREFIX } from './resumepure.ts';

export type { Kind, Draft };

/** The owner part outside a band: Scene composers and a musician's own posts. */
export const sceneOwner = () => app.me?.account ? `scene.${app.me.account}` : '';

const store = () => { try { return localStorage } catch { return null } };

/** Keep (or, empty, drop) a draft. who: the owner part, this band's member by default. */
export function keepDraft(kind: Kind, id: string | number, text: string, meta?: Draft['m'], who = owner()) {
  const s = store();
  if (!s || !who) return;
  const k = draftKey(who, kind, id);
  try { text.trim() ? s.setItem(k, writeDraft(text, Date.now(), meta)) : s.removeItem(k) } catch { /* storage full or blocked: the field still has it */ }
}

export function takeDraft(kind: Kind, id: string | number, who = owner()): Draft | null {
  const s = store();
  if (!s || !who) return null;
  try { return readDraft(s.getItem(draftKey(who, kind, id))) } catch { return null }
}

export function dropDraft(kind: Kind, id: string | number, who = owner()) {
  const s = store();
  if (!s || !who) return;
  try { s.removeItem(draftKey(who, kind, id)) } catch { /* ok */ }
}

/** Wire a composer's field: put back its draft when the field is empty, keep every change. */
export function bindDraft(ta: HTMLTextAreaElement | HTMLInputElement, kind: Kind, id: string | number, who = owner()) {
  if (!who) return;
  if (!ta.value) {
    const d = takeDraft(kind, id, who);
    if (d) ta.value = d.v;
  }
  ta.addEventListener('input', () => keepDraft(kind, id, ta.value, undefined, who));
}

const keys = (s: Storage) => { const out: string[] = []; for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k) out.push(k) } return out };

/** Once this band's member is known: its drafts (and the account's own) older than 30 days go;
 *  Overleg's untimed ones stay. Another band's drafts are never read here: they go when that band is opened. */
export function sweepDrafts() {
  const s = store(), owners = [owner(), sceneOwner()].filter(Boolean);
  if (!s || !owners.length) return;
  try {
    for (const k of staleKeys(keys(s).filter(k => k.startsWith('akkoord.draft.') && owners.some(o => k.startsWith(`akkoord.draft.${o}.`))).map(k => [k, s.getItem(k)]), Date.now())) s.removeItem(k);
  } catch { /* ok */ }
}

/** This account's drafts on this device, in every band and outside them. */
function mine(): string[] {
  const s = store(), owners = ownersOf(app.me);
  if (!s || !owners.length) return [];
  return keys(s).filter(k => ownedBy(k, owners));
}

/** Before signing out (account.ts): say how many drafts are left on this device.
 *  false: stay signed in. Once signed out, clearDrafts removes them. */
export async function draftsBeforeSignOut(): Promise<boolean> {
  const n = mine().length;
  if (n) {
    const ok = await modal({ title: t('drafts.signOutTitle'), icon: 'warn', note: esc(tn('drafts.signOutNote', n)), ok: t('pad.signOutAnyway'), cancel: t('common.cancel') });
    if (ok !== true) return false;
  }
  return true;
}

/** Remove this account's drafts and resume points from the device. */
export function clearDrafts() {
  const s = store(), owners = ownersOf(app.me);
  if (!s || !owners.length) return;
  for (const k of mine()) try { s.removeItem(k) } catch { /* ok */ }
  for (const o of owners) try { s.removeItem(RESUME_PREFIX + o) } catch { /* ok */ }
}
