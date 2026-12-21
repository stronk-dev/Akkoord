// Use the shared clock on join, and again after buffering or a switch
// between a regional edge and a local copy. Explicit seeking is personal.
// This also runs in the isolated public viewer: no app, session or chat.
export function premiereVideo(video: HTMLVideoElement, position: () => number | null) {
  let together = true;
  const align = () => {
    const at = position();
    if (together && at !== null && Math.abs(video.currentTime - at) > 0.6) video.currentTime = at;
  };
  const seek = () => {
    const at = position();
    if (video.readyState >= 2 && at !== null && Math.abs(video.currentTime - at) > 1.5) together = false;
  };
  video.addEventListener('playing', align);
  video.addEventListener('seeking', seek);
  return {
    async start(fromBeginning = false) {
      const at = position();
      if (at === null) return;
      together = !fromBeginning;
      video.currentTime = fromBeginning ? 0 : at;
      await video.play();
    },
    close() {
      video.removeEventListener('playing', align);
      video.removeEventListener('seeking', seek);
    }
  };
}
