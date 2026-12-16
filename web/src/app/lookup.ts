// Optional, foreground LRCLIB requests only. Never reuse the Akkoord API
// wrapper here: it adds application-specific headers and updates login state.
import { api, app, type Me } from './core.ts';
import type { Chart } from '../song/schemes.ts';
import { fmtClock, parseClock } from '../song/parse.ts';

interface Recording {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  hasSyncedLyrics: boolean;
  hasWordSync?: boolean;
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

const clean=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const match=(a:string,b:string)=>!!clean(b) && clean(a)===clean(b);
function rank(r:Recording,title:string,artist:string,duration:number|null) {
  return (match(r.trackName,title)?40:0)+(match(r.artistName,artist)?80:0)
    +(r.hasSyncedLyrics?15:0)+(r.hasWordSync?6:0)
    -(/\b(live|remix|karaoke|soundtrack|tribute|cover|demo|acoustic)\b/i.test([r.trackName,r.albumName].join(' ')) && !/\b(live|remix|acoustic)\b/i.test(title)?7:0)
    -(r.instrumental || !(r.hasSyncedLyrics||r.hasPlainLyrics)?5:0)
    -(duration && r.duration?Math.min(30,Math.abs(duration-r.duration)):0);
}

export type ChartChoice = 'chart' | 'other';
export function bindLookup(form: HTMLFormElement, who: Me, preview: (source: string, charts?:Chart[], chosen?:ChartChoice)=>void, length='') {
  const fields = form.querySelector('fieldset')!;
  const title = form.querySelector<HTMLInputElement>('[name=title]')!;
  const artist = form.querySelector<HTMLInputElement>('[name=artist]')!;
  const results = form.querySelector<HTMLElement>('#imHits')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  let active: AbortController | undefined;
  const panel=form.querySelector<HTMLElement>('#imChordHits')!;
  const manual=form.querySelector<HTMLButtonElement>('#imNoLyrics')!;
  const manualLabel=manual.textContent;
  let generation=0;
  let found:Promise<Chart[]> = Promise.resolve([]);
  const reset = () => {
    generation++; status.textContent=''; results.replaceChildren(); panel.replaceChildren();
    manual.textContent=manualLabel;
    found=Promise.resolve([]);
  };
  const lookup = async (artist:string,title:string) => {
    const result=await api<{available:boolean; charts:Chart[]|null}>('POST','/api/chord-search',{artist,title},true);
    return result.ok ? result.j : null;
  };
  async function searchCharts(only=false) {
    const token=generation;
    const requested=artist.value.trim();
    panel.textContent='Akkoorden zoeken…';
    const result=await lookup(requested,title.value.trim());
    if (token!==generation || !form.isConnected) return [];
    const list=result?.charts??[];
    const exact=list.filter(c=>c.match), others=list.filter(c=>!c.match);
    const label=document.createElement('span');
    label.className='small';
    label.textContent=!result ? 'Zoeken naar akkoorden mislukt. Controleer je verbinding en probeer opnieuw.' :
      !result.available ? 'Deze server heeft geen akkoordencatalogus. Je kunt ook tekst plakken of een bestand kiezen via Tekst.' :
      !list.length ? 'Geen schema gevonden voor deze titel. Probeer een kortere titel.' :
      exact.length ? 'Artiest en titel komen overeen. '+(only?'Controleer de uitvoering.':'Kies een tekst om de akkoorden te combineren.') :
      requested ? 'Geen schema van deze artiest. Controleer of dit hetzelfde liedje is.' :
      'Kies de juiste artiest en uitvoering.';
    panel.replaceChildren(label);
    if (!exact.length) manual.textContent='Zelf schema invullen';
    function group(charts:Chart[], heading:string, collapsed:boolean) {
      if (!charts.length) return;
      const rows=document.createElement('div');
      if (collapsed) {
        const details=document.createElement('details'), summary=document.createElement('summary');
        summary.textContent=heading+' ('+charts.length+')';
        details.append(summary,rows);
        panel.append(details);
      } else panel.append(rows);
      for (const chart of charts) {
        const button=document.createElement('button');
        button.type='button';
        const name=document.createElement('strong'), duration=document.createElement('span');
        name.textContent=chart.artist+' · '+chart.title;
        duration.textContent=fmtClock(chart.centiseconds/100);
        button.append(name,duration);
        button.onclick=()=>preview(JSON.stringify({trackName:chart.title,artistName:chart.artist,
          duration:chart.centiseconds/100,plainLyrics:null}),[chart],requested && !chart.match?'other':'chart');
        rows.append(button);
      }
    }
    group(exact,'Alleen akkoorden bekijken',!only);
    group(others,'Andere artiesten',!!exact.length);
    return exact;
  }
  form.querySelector<HTMLButtonElement>('#imChordFind')!.onclick=()=>{
    reset();
    if (!title.value.trim()) { status.textContent='Vul een titel in.'; title.focus(); return }
    found=searchCharts(true);
  };
  // Match the selected record, even when the provider returned a different
  // artist for the same title. Never let a late response replace a new draft.
  async function selected(record:Pick<Recording,'trackName'|'artistName'>,source:string) {
    const token=generation;
    const same=record.trackName.trim().toLowerCase()===title.value.trim().toLowerCase() &&
      record.artistName.trim().toLowerCase()===artist.value.trim().toLowerCase();
    const charts=same ? await found : (await lookup(record.artistName,record.trackName))?.charts?.filter(c=>c.match);
    if (token===generation && form.isConnected) preview(source,charts);
  }
  form.oninput = reset;
  // Metadata is already in the search result. Never fetch lyrics for an instrumental.
  const withoutText = (r: Pick<Recording,'trackName'|'artistName'> & Partial<Recording>,local=false) => {
    const src=JSON.stringify({trackName:r.trackName,artistName:r.artistName,duration:r.duration,
      instrumental:!!r.instrumental,plainLyrics:null});
    return local?preview(src):selected(r,src);
  };
  manual.onclick = () => {
    if (!title.value.trim()) { status.textContent='Vul een titel in.'; title.focus(); return }
    withoutText({trackName:title.value.trim(),artistName:artist.value.trim(),instrumental:true},true);
  };
  async function run(path: string, done: (value: any)=>void) {
    if (active) return;
    const controller = active = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),18000);
    fields.disabled = true;
    status.textContent = 'Bezig met ophalen…';
    try {
      const value = await request(path,who,controller.signal);
      if (active===controller) { status.textContent = ''; await done(value) }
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
    const score=(r:Recording)=>rank(r,title.value,artist.value,parseClock(length));
    const valid=rows.filter(r=>r && Number.isSafeInteger(r.id) && r.id>0 && typeof r.trackName==='string' && typeof r.artistName==='string');
    const seen=new Set<number>(), shown=new Set<string>();
    for (const r of valid.sort((a,b)=>score(b)-score(a))) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const item = document.createElement('button'), sub = document.createElement('span');
      item.type = 'button';
      const name=document.createElement('strong');
      name.textContent=r.trackName+' · '+r.artistName;
      item.append(name);
      const signature=JSON.stringify([r.trackName,r.artistName,r.albumName,Math.round(r.duration),!!r.instrumental,!!r.hasWordSync,!!r.hasSyncedLyrics,!!r.hasPlainLyrics]);
      item.hidden=shown.size>=3 || shown.has(signature);
      if (!item.hidden) shown.add(signature);
      const duration = Number.isFinite(r.duration) && r.duration>0 ? fmtClock(r.duration) : '';
      const kind = r.instrumental ? 'Instrumentaal' : r.hasWordSync ? 'Woordtijden' : r.hasSyncedLyrics ? 'Met tijdcodes' : r.hasPlainLyrics ? 'Zonder tijdcodes' : 'Geen tekst';
      sub.className = 'small';
      const sameTitle=match(r.trackName,title.value), sameArtist=match(r.artistName,artist.value);
      const expected=parseClock(length);
      const delta=expected && duration ? Math.round(Math.abs(expected-r.duration)) : null;
      const why = sameArtist && sameTitle ? 'Titel en artiest gelijk' : !sameArtist ? 'Andere artiest' : 'Titel wijkt af';
      sub.textContent = [why,duration,delta===null?'':delta+' s verschil',kind,r.albumName].filter(Boolean).join(' · ');
      const badge=document.createElement('span');
      badge.className='imBadge';
      badge.textContent=seen.size===1 && sameArtist && sameTitle && (delta===null || delta<=10) && (r.hasSyncedLyrics||r.hasPlainLyrics) && !r.instrumental ? 'Beste match' : '#'+r.id;
      item.append(badge);
      item.append(sub);
      const metadataOnly = r.instrumental || !(r.hasSyncedLyrics || r.hasPlainLyrics);
      if (metadataOnly) badge.textContent='Blad maken';
      item.onclick = metadataOnly ? () => withoutText(r) : () => run('get/'+r.id,record=>{
        if (record?.id!==r.id) throw new Error('Onverwacht antwoord van LRCLIB.');
        const {trackName,artistName,duration,syncedLyrics,plainLyrics,lyricsfile} = record;
        const timed = typeof syncedLyrics==='string' && syncedLyrics.trim();
        if (record.instrumental || (!timed && !(typeof plainLyrics==='string' && plainLyrics.trim())))
          return withoutText({...r,instrumental:!!record.instrumental});
        if (typeof trackName!=='string' || typeof artistName!=='string') throw new Error('Onverwacht antwoord van LRCLIB.');
        return selected({trackName,artistName},JSON.stringify({trackName,artistName,duration,lyricsfile,...(timed ? {syncedLyrics} : {plainLyrics})}));
      });
      results.append(item);
    }
    status.textContent = seen.size ? 'Kies een opname op basis van album en duur.' : 'Niets gevonden. Probeer een kortere titel of maak een blad zonder tekst.';
    if (seen.size>shown.size) {
      const more=document.createElement('button');
      more.type='button'; more.className='imMore';
      more.textContent='Alle '+seen.size+' versies tonen';
      more.onclick=()=>{ for (const hit of results.querySelectorAll('button')) hit.hidden=false; more.remove() };
      results.append(more);
    }
  }
  form.onsubmit = e => {
    e.preventDefault();
    if (active) return;
    reset();
    if (!title.value.trim() || !artist.value.trim()) { status.textContent='Vul artiest en titel in.'; return }
    found=searchCharts();
    run('v2/search?'+new URLSearchParams({track_name:title.value.trim(),artist_name:artist.value.trim()}),show);
  };
  return () => {
    generation++; active?.abort(); active=undefined; fields.disabled=false; status.textContent='';
  };
}
