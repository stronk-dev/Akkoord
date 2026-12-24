import { t as uiText } from './i18n.ts';
// The Akkoord API wrapper is for same-origin catalogue requests only.
// Explicit browser requests to LRCLIB must never carry application headers.
import {t} from './i18n.ts';
import { api, app, type Me } from './core.ts';
import type { Chart } from '../song/schemes.ts';
import {bindLinks,discover,progressionBody,type FindContext} from './songfind.ts';
import {match,identify,trackURL,linksFor,type Hit,type Selection} from '../song/discovery.ts';
import {hitIDs} from '../song/slots.ts';
import {chartParts,estimateKey,matchText,partLabel} from '../song/progression.ts';
import { fmtClock, parseClock } from '../song/parse.ts';

interface Recording {
  hit?:Hit;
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
  if (wait>0) throw new Error(`${uiText('uiLiedjes.probeerHetOver')} ${wait} ${uiText('uiLiedjes.sOpnieuw')}`);
  // A cached offline profile is not proof of a live band session.
  const session = await fetch('/api/me',{cache:'no-store',signal});
  if (!session.ok || session.headers.has('X-Akkoord-Offline')) throw new Error(uiText('uiLiedjes.meldJeOnlineAanOm'));
  const me = await session.json();
  if (!valid() || me.id!==who.id || me.workspace?.id!==who.workspace.id) throw new Error(uiText('uiLiedjes.jeAanmeldingIsVeranderd'));
  const r = await fetch('https://lrclib.net/api/'+path,{
    signal, credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error',
    headers:{'X-User-Agent':'Akkoord/1.0 (browser song import)'}
  });
  if (r.status===429) {
    const after = r.headers.get('Retry-After') || '';
    const seconds = Number(after) || Math.ceil((Date.parse(after)-Date.now())/1000) || 60;
    retryAt = Date.now()+Math.max(1,seconds)*1000;
    throw new Error(`${uiText('uiLiedjes.teVeelAanvragenProbeerHet')} `+Math.max(1,seconds)+` ${uiText('uiLiedjes.sOpnieuw')}`);
  }
  if (!r.ok) throw new Error(r.status===404 ? uiText('uiLiedjes.dezeOpnameIsNietMeer') : uiText('uiLiedjes.lrclibReageertNietProbeerHet'));
  if (Number(r.headers.get('Content-Length'))>2**20) throw new Error(uiText('uiLiedjes.dezeOpnameIsTeGroot'));
  const result = await r.json();
  if (!valid()) throw new Error(uiText('uiLiedjes.jeAanmeldingIsVeranderd'));
  return result;
}

/**
 * LRCLIB for Aanvullen (Tekst erbij): the importer's own signed-in request,
 * the entered artist and title for the search, then the picked record's id.
 */
export interface LrcRecord { id:number; trackName:string; artistName:string; albumName:string; duration:number; instrumental:boolean; hasSyncedLyrics:boolean; hasPlainLyrics:boolean }
export async function lrclibSearch(artist:string,title:string,duration:number|null,signal:AbortSignal):Promise<LrcRecord[]> {
  if (!app.me) throw new Error(uiText('uiLiedjes.meldJeAanOmTe'));
  const rows=await request('v2/search?'+new URLSearchParams({track_name:title,artist_name:artist}),app.me,signal);
  if (!Array.isArray(rows)) throw new Error(uiText('uiLiedjes.onverwachtAntwoordVanLRCLIB'));
  return rows.filter((r:LrcRecord)=>r && Number.isSafeInteger(r.id) && r.id>0 && typeof r.trackName==='string' && typeof r.artistName==='string')
    .sort((a:LrcRecord,b:LrcRecord)=>rank(b,title,artist,duration)-rank(a,title,artist,duration));
}
/** One LRCLIB record by id, as the importer reads it (readImport takes this JSON). */
export async function lrclibGet(id:number,signal:AbortSignal):Promise<string> {
  if (!app.me) throw new Error(uiText('uiLiedjes.meldJeAanOmTe'));
  const record=await request('get/'+id,app.me,signal);
  if (record?.id!==id || typeof record.trackName!=='string' || typeof record.artistName!=='string') throw new Error(uiText('uiLiedjes.onverwachtAntwoordVanLRCLIB'));
  const {trackName,artistName,duration,syncedLyrics,plainLyrics,instrumental}=record;
  const timed=typeof syncedLyrics==='string' && syncedLyrics.trim();
  if (instrumental || (!timed && !(typeof plainLyrics==='string' && plainLyrics.trim()))) throw new Error(uiText('uiLiedjes.dezeOpnameHeeftGeenTekst'));
  return JSON.stringify({trackName,artistName,duration,...(timed?{syncedLyrics}:{plainLyrics})});
}

function rank(r:Recording,title:string,artist:string,duration:number|null) {
  return (match(r.trackName,title)?40:0)+(match(r.artistName,artist)?80:0)
    +(r.hasSyncedLyrics?15:0)+(r.hasWordSync?6:0)
    -(/\b(live|remix|karaoke|soundtrack|tribute|cover|demo|acoustic)\b/i.test([r.trackName,r.albumName].join(' ')) && !/\b(live|remix|acoustic)\b/i.test(title)?7:0)
    -(r.instrumental || !(r.hasSyncedLyrics||r.hasPlainLyrics)?5:0)
    -(duration && r.duration?Math.min(30,Math.abs(duration-r.duration)):0);
}

export type ChartChoice = 'chart' | 'other';
export function bindLookup(form: HTMLFormElement, who: Me|null, preview: (source: string, charts?:Chart[], chosen?:ChartChoice, selection?:Selection)=>void, length='',ctx:FindContext={}) {
  const fields = form.querySelector('fieldset')!;
  const title = form.querySelector<HTMLInputElement>('[name=title]')!;
  const artist = form.querySelector<HTMLInputElement>('[name=artist]')!;
  const results = form.querySelector<HTMLElement>('#imHits')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  let active: AbortController | undefined;
  const panel=form.querySelector<HTMLElement>('#imChordHits')!;
  const manual=document.querySelector<HTMLButtonElement>('#imNoLyrics')!;
  const manualLabel=manual.textContent;
  let generation=0, selection=0;
  let found:Promise<Chart[]> = Promise.resolve([]);
  const notice=form.querySelector<HTMLElement>('#imNotice')!;
  const linkPanel=document.getElementById('imLinks')!;
  const offer=bindLinks(linkPanel,ctx,url=>void byURL(url));
  const existing=(ctx.current?.meta.link||'').split('\n').map(trackURL).find(l=>l.startsWith('https://open.spotify.com/track/'));
  const current=(token:number)=>token===generation&&form.isConnected&&!!who&&app.me?.id===who.id&&app.me?.workspace.id===who.workspace.id;
  // Keep a single in-flight local search for this explicit query. An
  // exact track discovered after the pick can refine it locally without
  // doing a second external title search.
  let localCharts:ReturnType<typeof discover>|undefined;
  const reset = () => {
    localCharts=undefined;
    active?.abort(); active=undefined;fields.disabled=false;
    notice.textContent='';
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
    panel.textContent=uiText('uiLiedjes.akkoordenZoeken');
    // The server's chord catalogue by every proven path, next to the timed charts.
    const song={artist:requested,title:title.value.trim()};
    const same=match(song.title,ctx.current?.title||'')&&match(song.artist,ctx.current?.artist||'');
    localCharts=discover({...song,...(same&&existing?{spotify:existing}:{}),...(!only?{wide:true}:{})},true);
    const [result,cat]=await Promise.all([lookup(requested,song.title),localCharts]);
    if (token!==generation || !form.isConnected) return [];
    const list=result?.charts??[];
    const catalogue=(cat.charts||[]).filter(c=>progressionBody(c));
    const exact=list.filter(c=>c.match), others=list.filter(c=>!c.match);
    const label=document.createElement('span');
    label.className='small';
    label.textContent=catalogue.length && !list.length ? uiText('uiLiedjes.gevondenInDeAkkoordencatalogusKies') :
      !result ? uiText('uiLiedjes.zoekenNaarAkkoordenMisluktControleer') :
      !list.length ? `${uiText('uiLiedjes.geenAkkoordenInDeOpen')} `+(cat.chart_note || (cat.warnings||[]).join(' ') ||
        (result.available ? uiText('uiLiedjes.probeerEenKortereTitel') : uiText('uiLiedjes.dezeServerHeeftGeenAkkoordencatalogus'))) :
      exact.length ? `${uiText('uiLiedjes.artiestEnTitelKomenOvereen')} `+(only?uiText('uiLiedjes.controleerDeUitvoering'):uiText('uiLiedjes.kiesEenTekstOmDe')) :
      requested ? uiText('uiLiedjes.geenSchemaVanDezeArtiest') :
      uiText('uiLiedjes.kiesDeJuisteArtiestEn');
    panel.replaceChildren(label);
    // Nothing found: the next step at once, a schema of your own (with the loop builder) or another version.
    if (!exact.length && !catalogue.length) { manual.textContent=uiText('uiLiedjes.zelfSchemaInvullen'); if(result) label.textContent+=` ${uiText('uiLiedjes.ofZoekEenAndereVersie')}` }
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
    group(exact,uiText('uiLiedjes.alleenAkkoordenBekijken'),!only);
    group(others,uiText('uiLiedjes.andereArtiesten'),!!exact.length);
    if(catalogue.length){
      const rows=document.createElement('div');
      rows.dataset.catalogue='';
      for(const chart of catalogue){
        const button=document.createElement('button');
        button.type='button';
        const name=document.createElement('strong'),sub=document.createElement('span');
        const m=matchText(chart),key=estimateKey(chart.chords);
        name.textContent=chart.source+' · '+chart.artist+' · '+chart.title;
        sub.className='small';
        sub.textContent=[m.label+', '+m.how,chartParts(chart).map(partLabel).join(', '),key?'in '+key+' (geschat)':'',chart.license].filter(Boolean).join(' · ');
        button.append(name,sub);
        button.onclick=()=>preview(JSON.stringify({trackName:chart.title,artistName:chart.artist,plainLyrics:null}),[],undefined,
          {hit:{source:chart.source,title:chart.title,artist:chart.artist},progressions:[chart,...catalogue.filter(c=>c!==chart)]});
        rows.append(button);
      }
      panel.append(rows);
    }
    return exact;
  }
  form.querySelector<HTMLButtonElement>('#imChordFind')!.onclick=()=>{
    reset();
    if (!title.value.trim()) { status.textContent=uiText('firstbook.titleNeed'); title.focus(); return }
    if([artist.value,title.value].some(v=>v.includes('://'))){status.textContent=uiText('uiLiedjes.zoekLokaalArtiestTitel');return}
    if(!ctx.linksOnly)found=searchCharts(true);
    void combined(true);
  };
  // Match the selected record, even when the provider returned a different
  // artist for the same title. Never let a late response replace a new draft.
  async function selected(record:Partial<Recording> & Pick<Recording,'trackName'|'artistName'>,source:string) {
    const token=generation, pick=++selection;
    const same=match(record.trackName,title.value)&&match(record.artistName,artist.value);
    const chosen=record.hit;
    if(ctx.linksOnly && chosen && linksFor(chosen,ctx.current?.meta.link).length){offer(chosen);return}
    const song={artist:record.artistName,title:record.trackName};
    // The other sources come from the picked recording's ids only: never a
    // second title search, never a YouTube search (P21 §2.4).
    const ids=chosen&&hitIDs(chosen);
    status.textContent=ids?uiText('uiLiedjes.andereBronnenOpzoekenMetDe'):'';
    const [charts,more]=await Promise.all([
      ctx.linksOnly?[]:same?found:lookup(song.artist,song.title).then(r=>r?.charts?.filter(c=>c.match)),
      ids&&navigator.onLine&&!localOnly ? discover({ids}):undefined
    ]);
    if(!current(token)||pick!==selection)return;
    // The release and cover of the recording itself, when the lookup found it.
    const release=more?.results.find(h=>h.source==='MusicBrainz'&&(!chosen?.mbid||h.mbid===chosen.mbid));
    const hit:Hit={source:'LRCLIB',...song,...chosen};
    for(const k of ['album','year','cover','art'] as const)if(!hit[k]&&release?.[k])(hit as any)[k]=release[k];
    status.textContent='';
    if(more?.warnings?.length)notice.textContent=more.warnings.join(' ');
    if(ctx.linksOnly){
      // Meespelen plays a link that is surely this recording.
      for(const r of more?.results||[])if(r.match==='zeker'){hit.spotify??=r.source==='Spotify'?r.spotify:undefined;hit.youtube??=r.source==='YouTube'?r.youtube:undefined}
      offer(hit);return;
    }
    const spotify=trackURL(hit.spotify||'')||trackURL(more?.results.find(r=>r.source==='Spotify'&&r.match==='zeker')?.spotify||'')||(same?existing:undefined);
    const original=match(song.title,ctx.current?.title||'')&&match(song.artist,ctx.current?.artist||'')?existing:undefined;
    const local=await (same&&localCharts&&spotify===original?localCharts:discover({...song,spotify},true));
    if(!current(token)||pick!==selection)return;
    preview(source,charts,undefined,{hit,progressions:local.charts||[],found:more});
  }
  async function byURL(url:string){
    reset();
    if(!who)return;
    const token=generation;
    pendingLink='';status.textContent='Link opzoeken…';
    const response=await discover({url});
    if(!current(token))return;
    status.textContent='';
    const hit=response.results[0];
    if(!hit?.title){
      pendingLink=url;notice.textContent=uiText('uiLiedjes.vulArtiestEnTitelIn');artist.focus();return;
    }
    pendingLink=url;localOnly=false;
    artist.value=hit.artist||'';title.value=hit.title;
    show([], [hit]);
    if(!ctx.linksOnly){
      found=searchCharts(true);
      notice.textContent=uiText('uiLiedjes.controleerArtiestEnTitelKies');
    }
  }
  let pendingLink='',localOnly=false;
  form.oninput = () => { if(results.childElementCount)pendingLink='';reset() };
  linkPanel.querySelector('input')!.addEventListener('input',()=>{pendingLink='';reset()});
  // Metadata is already in the search result. Never fetch lyrics for an instrumental.
  const withoutText = (r: Pick<Recording,'trackName'|'artistName'> & Partial<Recording>,local=false) => {
    const src=JSON.stringify({trackName:r.trackName,artistName:r.artistName,duration:r.duration,
      instrumental:!!r.instrumental,plainLyrics:null});
    if(!local)return selected(r,src);
    const hit:Hit={title:r.trackName,artist:r.artistName,source:uiText('uiLiedjes.eigenLink')};
    if(pendingLink)hit[pendingLink.includes('spotify.com')?'spotify':'youtube']=pendingLink;
    preview(src,[],undefined,pendingLink?{hit,progressions:[]}:undefined);
  };
  manual.onclick = () => {
    if (!title.value.trim()) { status.textContent=uiText('firstbook.titleNeed'); title.focus(); return }
    withoutText({trackName:title.value.trim(),artistName:artist.value.trim(),instrumental:true},true);
    // This action explicitly asks to enter chords. Other previews start folded.
    const loop = document.querySelector<HTMLDetailsElement>('#imLoop');
    if (loop) loop.open = true;
  };
  async function run(path: string, done: (value: any)=>void, skip?:()=>void) {
    if (active||!who) return;
    const controller = active = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),18000);
    fields.disabled = true;
    status.textContent = uiText('uiLiedjes.bezigMetOphalen');
    try {
      const value = await request(path,who!,controller.signal);
      if (active===controller) { status.textContent = ''; await done(value) }
    } catch (e) {
      if (active===controller) status.textContent = e instanceof TypeError || e instanceof DOMException || e instanceof SyntaxError ?
        uiText('uiLiedjes.verbindingMetLRCLIBMisluktProbeer2') : (e as Error).message;
      if(active===controller&&skip){
        const button=document.createElement('button');
        button.type='button';button.className='sm';button.textContent=t('cover.skipWords');
        button.onclick=skip;status.append(' ',button);
      }
    } finally {
      clearTimeout(timeout);
      if (active===controller) { fields.disabled=false; active=undefined }
    }
  }
  function show(rows: Recording[], hits: Hit[] = []) {
    if (!Array.isArray(rows)) throw new Error(uiText('uiLiedjes.onverwachtAntwoordVanLRCLIB'));
    const score=(r:Recording)=>rank(r,title.value,artist.value,parseClock(length));
    const valid=rows.filter(r=>r && Number.isSafeInteger(r.id) && r.id>0 && typeof r.trackName==='string' && typeof r.artistName==='string');
    const used=new Set<Hit>();
    for(const row of valid){
      row.hit=identify({title:row.trackName,artist:row.artistName,duration:row.duration,album:row.albumName,source:'LRCLIB'},hits);
      if(row.hit)used.add(row.hit);
    }
    for(const [i,h] of hits.entries()){
      if(used.has(h)||!h.title)continue;
      valid.push({hit:h,id:-i-1,trackName:h.title,artistName:h.artist||'',albumName:h.album||'',duration:h.duration||0,
        instrumental:false,hasPlainLyrics:false,hasSyncedLyrics:false});
    }
    const seen=new Set<number>(), shown=new Set<string>();
    for (const r of valid.sort((a,b)=>score(b)-score(a))) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const item = document.createElement('button'), sub = document.createElement('span');
      item.type = 'button';
      const name=document.createElement('strong');
      name.textContent=r.trackName+' · '+r.artistName;
      item.append(name);
      const signature=JSON.stringify([r.trackName,r.artistName,r.albumName,r.hit?.isrc,Math.round(r.duration),!!r.instrumental,!!r.hasWordSync,!!r.hasSyncedLyrics,!!r.hasPlainLyrics]);
      item.hidden=shown.size>=3 || shown.has(signature);
      if (!item.hidden) shown.add(signature);
      const duration = Number.isFinite(r.duration) && r.duration>0 ? fmtClock(r.duration) : '';
      const kind = r.instrumental ? 'Instrumentaal' : r.hasWordSync ? 'Woordtijden' : r.hasSyncedLyrics ? uiText('uiLiedjes.metTijdcodes') : r.hasPlainLyrics ? uiText('uiLiedjes.zonderTijdcodes') : uiText('uiLiedjes.geenTekst');
      sub.className = 'small';
      const sameTitle=match(r.trackName,title.value), sameArtist=match(r.artistName,artist.value);
      const expected=parseClock(length);
      const delta=expected && duration ? Math.round(Math.abs(expected-r.duration)) : null;
      const why = !artist.value.trim() ? (sameTitle?'Titel gelijk':uiText('uiLiedjes.titelWijktAf')) :
        sameArtist && sameTitle ? uiText('uiLiedjes.titelEnArtiestGelijk') : !sameArtist ? uiText('uiLiedjes.andereArtiest') : uiText('uiLiedjes.titelWijktAf');
      if(pendingLink&&match(r.trackName,title.value)&&(!artist.value||match(r.artistName,artist.value))){
        r.hit={title:r.trackName,artist:r.artistName,source:uiText('uiLiedjes.eigenLink'),...r.hit,
          [pendingLink.includes('spotify.com')?'spotify':'youtube']:pendingLink};
      }
      sub.textContent = [why,duration,delta===null?'':delta+' s verschil',r.id>0?kind:'',r.albumName,r.hit?.year].filter(Boolean).join(' · ');
      const badge=document.createElement('span');
      badge.className='imBadge';
      badge.textContent=seen.size===1 && sameArtist && sameTitle && (delta===null || delta<=10) && (r.hasSyncedLyrics||r.hasPlainLyrics) && !r.instrumental ? 'Beste match' : '#'+r.id;
      item.append(badge);
      item.append(sub);
      const metadataOnly = r.instrumental || !(r.hasSyncedLyrics || r.hasPlainLyrics);
      if (metadataOnly) badge.textContent=uiText('uiLiedjes.bladMaken');
      if(r.hit||!ctx.linksOnly){
        if(r.hit)badge.textContent=r.hit.source;
        const tags=document.createElement('span');
        tags.className='imTags';
        for(const text of [r.id<0||r.instrumental?'':r.hasSyncedLyrics?uiText('uiLiedjes.tekstMetTijdcodes'):r.hasPlainLyrics?uiText('uiLiedjes.tekstZonderTijdcodes'):uiText('uiLiedjes.geenTekst'),r.hit?.spotify?'Spotify':'',r.hit?.youtube?'YouTube':'']){
          if(!text)continue;
          const tag=document.createElement('span');tag.textContent=text;tags.append(tag);
        }
        if(!ctx.linksOnly&&sameTitle&&sameArtist){
          const token=generation;
          void Promise.all([found,localCharts]).then(([charts,local])=>{
            if(token!==generation||!item.isConnected)return;
            if(charts.length||local?.charts?.some(c=>progressionBody(c))){
              const tag=document.createElement('span');tag.textContent=t('cover.proposal');tags.append(tag);
              if(!tags.isConnected)item.append(tags);
            }
          });
        }
        if(tags.childElementCount)item.append(tags);
      }
      item.onclick = metadataOnly ? () => withoutText(r) : () => run('get/'+r.id,record=>{
        if (record?.id!==r.id) throw new Error(uiText('uiLiedjes.onverwachtAntwoordVanLRCLIB'));
        const {trackName,artistName,duration,syncedLyrics,plainLyrics,lyricsfile} = record;
        const timed = typeof syncedLyrics==='string' && syncedLyrics.trim();
        if (record.instrumental || (!timed && !(typeof plainLyrics==='string' && plainLyrics.trim())))
          return withoutText({...r,instrumental:!!record.instrumental});
        if (typeof trackName!=='string' || typeof artistName!=='string') throw new Error(uiText('uiLiedjes.onverwachtAntwoordVanLRCLIB'));
        return selected({...r,trackName,artistName},JSON.stringify({trackName,artistName,duration,lyricsfile,...(timed ? {syncedLyrics} : {plainLyrics})}));
      },()=>withoutText(r));
      results.append(item);
    }
    status.textContent = seen.size ? uiText('uiLiedjes.kiesEenOpnameOpBasis') : uiText('uiLiedjes.nietsGevondenProbeerEenKortere');
    if (seen.size>shown.size) {
      const more=document.createElement('button');
      more.type='button'; more.className='imMore';
      more.textContent=`${uiText('songs.all')} `+seen.size+' versies tonen';
      more.onclick=()=>{ for (const hit of results.querySelectorAll('button')) hit.hidden=false; more.remove() };
      results.append(more);
    }
  }
  async function combined(local:boolean){
    const token=generation;
    localOnly=local;
    const song={artist:artist.value.trim(),title:title.value.trim()};
    if([song.artist,song.title].some(t=>t.includes('://'))){
      status.textContent=uiText('uiLiedjes.plakDeLinkInHet');return;
    }
    const spotify=match(song.title,ctx.current?.title||'')&&match(song.artist,ctx.current?.artist||'')?existing:undefined;
    let rows:Recording[]=[];
    // One recording search: MusicBrainz (the local index first), next to
    // LRCLIB for the text. Each other service is searched in its own slot.
    const [data]=await Promise.all([
      local?(localCharts??discover({...song,spotify},true)):discover({...song,service:'musicbrainz'}),
      !ctx.linksOnly&&!local&&song.artist?run('v2/search?'+new URLSearchParams({track_name:song.title,artist_name:song.artist}),value=>{if(Array.isArray(value))rows=value}):undefined
    ]);
    if(!current(token))return;
    const error=status.textContent;
    if(rows.length||data.results.length||!local)show(rows,data.results);
    if(ctx.linksOnly&&!data.results.length)status.textContent=uiText('uiLiedjes.geenOpnameGevondenZoekZelf');
    if(error&&error!==uiText('uiLiedjes.opnamesZoeken2'))status.textContent=error;
    else if(local&&!data.results.length)status.textContent=ctx.linksOnly?uiText('uiLiedjes.geenLokaleAfspeellinkGevondenPlak'):'';
    notice.textContent=(data.warnings||[]).join(' ');
    if(local&&!ctx.linksOnly&&data.charts?.length&&!data.results.length){
      const h={...song,source:data.charts[0].source};
      show([],[h]);
    }
  }
  form.onsubmit = e => {
    e.preventDefault();
    if (active||!who) return;
    reset();
    if (!title.value.trim()) { status.textContent=uiText('firstbook.titleNeed');return }
    const url=trackURL(title.value.trim());
    if(url&&navigator.onLine){title.value='';void byURL(url);return}
    if([artist.value,title.value].some(v=>v.includes('://'))){status.textContent=uiText('uiLiedjes.plakDeLinkInHet');return}
    const local=!navigator.onLine;
    if(!ctx.linksOnly)found=searchCharts(local);
    status.textContent=uiText('uiLiedjes.opnamesZoeken2');
    void combined(local);
  };
  return () => {
    generation++; active?.abort(); active=undefined; fields.disabled=false; status.textContent='';
  };
}
