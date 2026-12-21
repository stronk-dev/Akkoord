// An edge URL comes only from the configured resolver, never from a song,
// a public link or a viewer. The short-lived viewer grant stays in memory.
export function fwMediaURL(raw: string, token: string): string {
  if (!token || !raw || raw.includes('\\')) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return '';
    url.searchParams.set('fwjwt', token);
    return url.href;
  } catch { return '' }
}

export function nativeHLS(video: HTMLVideoElement): boolean {
  return ['application/vnd.apple.mpegurl', 'application/x-mpegURL'].some(type => !!video.canPlayType(type));
}
