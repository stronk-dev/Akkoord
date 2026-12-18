// Identify supported external music links. Pure parsing, no provider requests.

export type Media =
  | { kind: 'youtube'; id: string; start: number; url: string }
  | { kind: 'spotify'; type: 'track' | 'album' | 'playlist' | 'episode'; id: string; url: string };

/**
 * "Zoek karaoke op YouTube": a search for a karaoke version of the song, opened
 * in a new tab by the member (AGENTS rule 5: Akkoord fetches nothing; the
 * member pastes the chosen video as the song's link and it plays embedded).
 */
export function karaokeSearch(title: string, artist = ''): string {
  const q = [title, artist, 'karaoke'].map(s => s.trim()).filter(Boolean).join(' ');
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q).replace(/%20/g, '+');
}

/** YouTube (also music.youtube.com, youtu.be, shorts, embed) or Spotify link -> what to play; null otherwise. */
export function mediaOf(url: string): Media | null {
  let u: URL;
  try { u = new URL(url.trim()) } catch { return null }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const ID = /^[\w-]{11}$/;
  if (/^(youtube\.com|music\.youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(host)) {
    const path = u.pathname.split('/').filter(Boolean);
    let id = host === 'youtu.be' ? path[0] : u.searchParams.get('v') ?? (/^(shorts|embed|live|v)$/.test(path[0] ?? '') ? path[1] : undefined);
    if (!id || !ID.test(id)) return null;
    const t = u.searchParams.get('t') ?? u.searchParams.get('start') ?? '';
    return { kind: 'youtube', id, start: ytTime(t), url };
  }
  if (host === 'open.spotify.com') {
    const path = u.pathname.split('/').filter(Boolean).filter(p => !/^intl-/.test(p) && p !== 'embed');
    const type = path[0], id = path[1];
    if ((type === 'track' || type === 'album' || type === 'playlist' || type === 'episode') && id && /^[A-Za-z0-9]{10,40}$/.test(id))
      return { kind: 'spotify', type, id, url };
  }
  return null;
}

/** "90", "90s", "1m30s", "1h2m3s" -> seconds. */
function ytTime(t: string): number {
  if (/^\d+s?$/.test(t)) return parseInt(t, 10);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  return m && t ? (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + +(m[3] ?? 0) : 0;
}

/**
 * Where the YouTube player loads from, chosen per member in Ik → Instellingen:
 * the privacy-enhanced youtube-nocookie.com (default), or youtube.com, which
 * recognises the browser's YouTube sign-in (Premium: no ads).
 */
export type YoutubeHost = 'nocookie' | 'youtube';
export const YOUTUBE_HOSTS: Readonly<Record<YoutubeHost, string>> = { nocookie: 'www.youtube-nocookie.com', youtube: 'www.youtube.com' };

/** The embed URL with the JS API on; only the video id, start and page origin go along. */
export function youtubeEmbed(id: string, origin: string, start = 0, host: YoutubeHost = 'nocookie'): string {
  const q = new URLSearchParams({ enablejsapi: '1', playsinline: '1', rel: '0', origin });
  if (start) q.set('start', String(Math.floor(start)));
  return `https://${YOUTUBE_HOSTS[host] ?? YOUTUBE_HOSTS.nocookie}/embed/${id}?${q}`;
}

export const spotifyUri = (m: Extract<Media, { kind: 'spotify' }>) => `spotify:${m.type}:${m.id}`;
export const spotifyEmbed = (m: Extract<Media, { kind: 'spotify' }>) => `https://open.spotify.com/embed/${m.type}/${m.id}`;
