// Local files and a manual clock for playback outside Akkoord.
export interface Source {
  kind: 'audio' | 'manual';
  label: string;
  /** False when the position is only our own guess (manual sync). */
  synced: boolean;
  time(): number;
  duration(): number | null;
  playing(): boolean;
  play(): void;
  pause(): void;
  seek(t: number): void;
  destroy(): void;
}

// ---------- local file ----------
export function audioSource(file: File | Blob, name: string, box: HTMLElement): Source {
  const url = URL.createObjectURL(file), el = document.createElement('audio');
  el.src = url; el.preload = 'auto'; el.id = 'plAudio';
  box.replaceChildren(el);
  return {
    kind: 'audio', label: name, synced: true,
    time: () => el.currentTime,
    duration: () => (Number.isFinite(el.duration) ? el.duration : null),
    playing: () => !el.paused && !el.ended,
    play() { el.play().catch(() => {}) },
    pause() { el.pause() },
    seek(t) { el.currentTime = Math.max(0, Math.min(t, Number.isFinite(el.duration) ? el.duration : t)) },
    destroy() { el.pause(); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); el.remove() },
  };
}

// ---------- a band recording (the song's reference take) ----------
/** A recording streamed from the server; start/end: only that span of it (a song inside a longer recording), with time counted from start. */
export function urlSource(url: string, name: string, box: HTMLElement, start = 0, end: number | null = null): Source {
  const el = document.createElement('audio');
  el.src = url; el.preload = 'auto'; el.id = 'plAudio';
  box.replaceChildren(el);
  let first = true;
  el.addEventListener('loadedmetadata', () => { if (first && start) el.currentTime = start; first = false });
  el.addEventListener('timeupdate', () => { if (end !== null && el.currentTime >= end) el.pause() });
  const dur = () => Number.isFinite(el.duration) ? (end ?? el.duration) - start : null;
  return {
    kind: 'audio', label: name, synced: true,
    time: () => Math.max(0, el.currentTime - start),
    duration: dur,
    playing: () => !el.paused && !el.ended,
    play() { el.play().catch(() => {}) },
    pause() { el.pause() },
    seek(t) { const d = dur(); el.currentTime = start + Math.max(0, d === null ? t : Math.min(t, d)) },
    destroy() { el.pause(); el.removeAttribute('src'); el.load(); el.remove() },
  };
}

// ---------- manual clock (when a player gives no position) ----------
export function manualClock(label: string): Source {
  let base = 0, since = 0, on = false;
  const now = () => performance.now() / 1000;
  return {
    kind: 'manual', label, synced: false,
    time: () => (on ? base + now() - since : base),
    duration: () => null,
    playing: () => on,
    play() { if (!on) { since = now(); on = true } },
    pause() { if (on) { base += now() - since; on = false } },
    seek(t) { base = Math.max(0, t); since = now() },
    destroy() { on = false },
  };
}
