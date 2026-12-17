import { api, owner } from './core.ts';

export const CHUNK = 16 << 20;

// A lost response can leave the server ahead of this tab. The same check
// protects reselected files and recovered microphone captures.
export async function verifyPrefix(id: number, blob: Blob, received: number, capture?: string) {
  const who = owner(), hashes: string[] = [];
  if (received > blob.size) throw new Error('gap');
  for (let i = 0; i < received; i += CHUNK) {
    if (!who || who !== owner()) throw new Error('identity');
    const hash = await crypto.subtle.digest('SHA-256', await blob.slice(i, Math.min(i + CHUNK, received)).arrayBuffer());
    hashes.push([...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join(''));
  }
  if (!who || who !== owner()) throw new Error('identity');
  return api('POST', `/api/recordings/${id}/verify`, { received, hashes }, true, capture);
}
