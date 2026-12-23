// Meenemen, the new server's half (product V09 design §6.2): the old
// server's Verhuisd page opened /verhuisd/{move}/song/{id}?concept=1 here,
// which redirected to the song. This page says it is ready to its opener,
// takes one draft only from the move's old server and only for a member of
// the band that moved here, maps the base revision through the move, and
// keeps it as an ordinary local draft: the editor then saves it normally
// when nobody saved since, or opens the line comparison. Never a silent
// overwrite.
import { locale, t as uiText } from './i18n.ts';
import { api, app, owner, toast } from './core.ts';

interface Carried { type: 'akkoord-concept'; move: string; song: number; base: number; body: string; t: number; from: string }

export async function takeConcept() {
  const u = new URL(location.href);
  if (u.searchParams.get('concept') !== '1' || !window.opener || !app.me) return;
  u.searchParams.delete('concept');
  history.replaceState(null, '', u);
  const r = await api<{ move?: { move: string; role: string; peer_origin: string } }>('GET', '/api/band/verhuizen', undefined, true);
  const mv = r.ok ? r.j.move : undefined;
  if (!mv || mv.role !== 'target' || !mv.peer_origin) return;
  let peer = '';
  try { peer = new URL(mv.peer_origin).origin } catch { return }
  const opener = window.opener as Window;
  const onMsg = async (e: MessageEvent) => {
    const d = e.data as Carried;
    if (e.origin !== peer || e.source !== opener || d?.type !== 'akkoord-concept' || d.move !== mv.move || typeof d.body !== 'string' || !(d.song > 0)) return;
    removeEventListener('message', onMsg);
    const q = await api<{ slug: string; id: number; base?: number; head?: number; stale?: boolean }>('GET', `/api/verhuisd/${encodeURIComponent(d.move)}/song/${d.song}${d.base > 0 ? `?base=${d.base}` : ''}`, undefined, true);
    if (!q.ok) { opener.postMessage({ type: 'akkoord-concept-missing', song: d.song }, peer); return }
    // A base that is gone or stale never matches the head: the editor compares line by line.
    const base = q.j.base && !q.j.stale ? q.j.base : -1;
    const key = `akkoord.songs.draft.${q.j.slug}.${owner()}.${q.j.id}`;
    try {
      localStorage.setItem(key, JSON.stringify({ client: 'moved', body: d.body.slice(0, 1 << 20), base, t: Date.now(), from: String(d.from).slice(0, 120), fromT: d.t || 0 }));
    } catch { opener.postMessage({ type: 'akkoord-concept-missing', song: d.song }, peer); return }
    opener.postMessage({ type: 'akkoord-concept-taken', song: d.song }, peer);
    toast(uiText('mvp.carried', { host: d.from, date: d.t ? new Date(d.t).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : '' }), 6000, 'nod');
    setTimeout(() => location.reload(), 400); // the editor opens with the draft
  };
  addEventListener('message', onMsg);
  opener.postMessage({ type: 'akkoord-concept-ready', move: mv.move }, peer);
  setTimeout(() => removeEventListener('message', onMsg), 60000);
}
