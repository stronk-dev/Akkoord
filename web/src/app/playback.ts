// One transport owns sound, its controls and pending starts. Switching sources
// synchronously retires the previous one, even during count-in or loading.
export type PlaybackOwner = 'recording' | 'follow' | 'preview' | 'video' | 'click';
type Lease = { owner: PlaybackOwner; release(): void };
let current: Lease | null = null;

export const playbackOwner = () => current?.owner;

/** Reclaiming the same transport updates its cleanup. A delayed cleanup from
 * a detached view can never relinquish the successor's ownership. */
export function claimPlayback(owner: PlaybackOwner, release: () => void): () => void {
  const previous = current;
  const lease = current = { owner, release };
  if (previous && previous.owner !== owner) previous.release();
  return () => { if (current === lease) current = null };
}
