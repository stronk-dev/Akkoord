// A v1 chunk has no account or band identity, nor a reliable final size.
// Keep it untouched in its own store. Never infer ownership from a numeric ID.
import type { Draft, Piece } from './capture.ts';

let connection: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('akkoord-rec', 2);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('chunks')) r.result.createObjectStore('chunks', { keyPath: ['id','seq'] });
        r.result.createObjectStore('drafts', { keyPath: ['who','id'] });
        r.result.createObjectStore('pieces', { keyPath: ['who','id','off'] });
      };
      let blocked = false;
      r.onblocked = () => { blocked = true; reject(new Error('blocked')) };
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const d = r.result;
        if (blocked) { d.close(); return }
        d.onversionchange = () => { connection = undefined; d.close() };
        d.onclose = () => { connection = undefined };
        resolve(d);
      };
    }).catch(e => { connection = undefined; throw e });
  }
  return connection;
}

function read<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function drafts(who: string): Promise<Draft[]> {
  const d = await db();
  return read(d.transaction('drafts').objectStore('drafts').getAll(IDBKeyRange.bound([who, -Infinity], [who, Infinity])));
}

const range = (d: Draft, from = 0) => IDBKeyRange.bound([d.who, d.id, from], [d.who, d.id, Infinity]);

export async function pieces(d: Draft, from = 0): Promise<Piece[]> {
  const database = await db();
  return read(database.transaction('pieces').objectStore('pieces').getAll(range(d, from)));
}

// Request success precedes commit. Publish the new durable length only after
// the transaction containing both the piece and its receipt has committed.
async function write(fn: (drafts: IDBObjectStore, pieces: IDBObjectStore) => void) {
  const database = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(['drafts','pieces'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('aborted'));
    try { fn(tx.objectStore('drafts'), tx.objectStore('pieces')) }
    catch (e) { tx.abort(); reject(e) }
  });
}

export function createDraft(d: Draft) {
  return write(ds => ds.add(d));
}

export async function append(d: Draft, p?: Piece) {
  if (d.sealed || (p && p.off !== d.saved)) throw new Error('gap');
  const next = { ...d, saved: d.saved + (p?.blob.size ?? 0), sealed: !p };
  await write((ds, ps) => {
    const r = ds.get([d.who,d.id]);
    r.onsuccess = () => {
      if (!r.result || r.result.sealed || r.result.saved !== d.saved) { ds.transaction.abort(); return }
      if (p) ps.add({ ...p, who: d.who, id: d.id });
      ds.put(next);
    };
  });
  d.saved = next.saved;
  d.sealed = next.sealed;
}

// A registration receipt can race a chunk transaction. Patch only the
// metadata, preserving the actual durable length and never recreating a row.
export function receipt(d: Draft, patch: Partial<Pick<Draft,'remote'|'request'|'marks'>>) {
  return write(ds => {
    const r=ds.get([d.who,d.id]);
    r.onsuccess=()=>{
      if (!r.result || (r.result.remote && patch.remote && r.result.remote!==patch.remote)) {
        ds.transaction.abort(); return;
      }
      ds.put({...r.result,...patch});
    };
  });
}

export function removeDraft(d: Draft) {
  return write((ds, ps) => {
    ds.delete([d.who,d.id]);
    ps.delete(range(d));
  });
}
