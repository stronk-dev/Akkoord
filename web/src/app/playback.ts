// One transport owns sound, its controls and pending starts. Switching sources
// synchronously retires the previous one, even during count-in or loading.
// 'audition' is a page's own short listen that cannot run on the dock's element
// (Knip aanpassen's Overgang): it still yields to, and stops, the dock.
export type PlaybackOwner = 'recording' | 'follow' | 'preview' | 'video' | 'click' | 'audition';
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

/** Pause only the local transport the listener was asked about. An open
 * confirmation cannot stop a later song, another video or another account. */
export function capturePlayback(){
  const lease=current;
  if(!lease)return;
  return {owner:lease.owner, current:()=>current===lease,
    stop:()=>{if(current===lease)lease.release()}};
}
