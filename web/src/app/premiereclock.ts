// Calibrate once per authenticated reply, on a monotonic timeline. Neither
// a bad device clock nor a timezone change should move the shared playhead.
export function serverOffset(sent: number, received: number, now: number) {
  return now - (sent + received) / 2;
}

export function premiereAt(start: number, until: number, now: number) {
  if (now < start) return { phase: 'early', seconds: Math.ceil((start - now) / 1000) } as const;
  // Only the publisher can see the plan. Wait for the server to promote it
  // before offering chat or playback, even when the local countdown ran out.
  if (!until) return { phase: 'waiting', seconds: 0 } as const;
  if (now >= until) return { phase: 'ended', seconds: 0 } as const;
  return { phase: 'live', seconds: (now - start) / 1000 } as const;
}
