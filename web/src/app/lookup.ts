// Optional, foreground LRCLIB requests only. Never reuse the Akkoord API
// wrapper here: it adds application-specific headers and updates login state.
import { app, type Me } from './core.ts';
import { fmtClock } from '../song/parse.ts';

interface Recording {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  hasSyncedLyrics: boolean;
  hasPlainLyrics: boolean;
}

let retryAt = 0;
async function request(path: string, who: Me, signal: AbortSignal) {
  const valid = () => app.me?.id===who.id && app.me.workspace.id===who.workspace.id;
  const wait = Math.ceil((retryAt-Date.now())/1000);
  if (wait>0) throw new Error(`Probeer het over ${wait} s opnieuw.`);
  // A cached offline profile is not proof of a live band session.
  const session = await fetch('/api/me',{cache:'no-store',signal});
  if (!session.ok || session.headers.has('X-Akkoord-Offline')) throw new Error('Meld je online aan om te zoeken.');
  const me = await session.json();
  if (!valid() || me.id!==who.id || me.workspace?.id!==who.workspace.id) throw new Error('Je aanmelding is veranderd.');
  const r = await fetch('https://lrclib.net/api/'+path,{
    signal, credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error',
    headers:{'X-User-Agent':'Akkoord/1.0 (browser song import)'}
  });
  if (r.status===429) {
    const after = r.headers.get('Retry-After') || '';
    const seconds = Number(after) || Math.ceil((Date.parse(after)-Date.now())/1000) || 60;
    retryAt = Date.now()+Math.max(1,seconds)*1000;
    throw new Error('Te veel aanvragen. Probeer het over '+Math.max(1,seconds)+' s opnieuw.');
  }
  if (!r.ok) throw new Error(r.status===404 ? 'Deze opname is niet meer beschikbaar.' : 'LRCLIB reageert niet. Probeer het later nog eens.');
  if (Number(r.headers.get('Content-Length'))>2**20) throw new Error('Deze opname is te groot.');
  const result = await r.json();
  if (!valid()) throw new Error('Je aanmelding is veranderd.');
  return result;
}

export function bindLookup(form: HTMLFormElement, who: Me, preview: (source: string)=>void) {
  const fields = form.querySelector('fieldset')!;
  const title = form.querySelector<HTMLInputElement>('[name=title]')!;
  const artist = form.querySelector<HTMLInputElement>('[name=artist]')!;
  const results = form.querySelector<HTMLElement>('#imHits')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  let active: AbortController | undefined;
  const reset = () => { status.textContent=''; results.replaceChildren() };
  form.oninput = reset;
  async function run(path: string, done: (value: any)=>void) {
    if (active) return;
    const controller = active = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),18000);
    fields.disabled = true;
    status.textContent = 'Bezig met ophalen…';
    try {
      const value = await request(path,who,controller.signal);
      if (active===controller) { status.textContent = ''; done(value) }
    } catch (e) {
      if (active===controller) status.textContent = e instanceof TypeError || e instanceof DOMException || e instanceof SyntaxError ?
        'Verbinding met LRCLIB mislukt. Probeer opnieuw of gebruik een bestand.' : (e as Error).message;
    } finally {
      clearTimeout(timeout);
      if (active===controller) { fields.disabled=false; active=undefined }
    }
  }
  function show(rows: Recording[]) {
    if (!Array.isArray(rows)) throw new Error('Onverwacht antwoord van LRCLIB.');
    for (const r of rows.slice(0,20)) {
      if (!r || !Number.isSafeInteger(r.id) || r.id<1 || typeof r.trackName!=='string' || typeof r.artistName!=='string') continue;
      const item = document.createElement('button'), sub = document.createElement('span');
      item.type = 'button';
      item.textContent = r.trackName+' · '+r.artistName;
      const duration = Number.isFinite(r.duration) && r.duration>0 ? fmtClock(r.duration) : '';
      const kind = r.instrumental ? 'Instrumentaal' : r.hasSyncedLyrics ? 'Met tijdcodes' : r.hasPlainLyrics ? 'Zonder tijdcodes' : 'Geen tekst';
      sub.className = 'small';
      sub.textContent = [duration,kind,r.albumName].filter(Boolean).join(' · ');
      item.append(sub);
      item.disabled = !!r.instrumental || !(r.hasSyncedLyrics || r.hasPlainLyrics);
      item.onclick = () => run('get/'+r.id,record=>{
        if (record?.id!==r.id || record.instrumental) throw new Error('Geen tekst voor deze opname.');
        const {trackName,artistName,duration,syncedLyrics,plainLyrics} = record;
        const timed = typeof syncedLyrics==='string' && syncedLyrics.trim();
        if (!timed && !(typeof plainLyrics==='string' && plainLyrics.trim())) throw new Error('Geen tekst voor deze opname.');
        preview(JSON.stringify({trackName,artistName,duration,...(timed ? {syncedLyrics} : {plainLyrics})}));
      });
      results.append(item);
    }
    status.textContent = results.children.length ? 'Kies de opname om de tekst op te halen.' : 'Niets gevonden. Probeer een kortere titel.';
  }
  form.onsubmit = e => {
    e.preventDefault();
    if (active) return;
    reset();
    if (!title.value.trim() || !artist.value.trim()) { status.textContent='Vul artiest en titel in.'; return }
    run('v2/search?'+new URLSearchParams({track_name:title.value.trim(),artist_name:artist.value.trim()}),show);
  };
  return () => {
    active?.abort(); active=undefined; fields.disabled=false; status.textContent='';
  };
}
