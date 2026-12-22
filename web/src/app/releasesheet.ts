import { api, app, arm, bp, esc, formDialog, nav, owner, toast } from './core.ts';
import { t, locale } from './i18n.ts';
import { icon } from './icons.ts';
import { type Release, type TakeRef, releaseKinds } from './releases.ts';
import { bindDetails, readDetails, restoreDetails, suggestions } from './releaseinfo.ts';
import { localDateTime, localDraftKey } from './releasestart.ts';
import { uploadPicture } from './profile.ts';
import { uploadDemo } from './ikopnames.ts';
import { uploadMaster } from './releasemaster.ts';
import { coarse } from './recpeaks.ts';
import { embeddedArt } from '../music/releaseart.ts';
import { matchReleaseSong } from '../music/releasetitle.ts';
import { cardLine, saveCardLine } from './demo.ts';
import { claimPlayback } from './playback.ts';
import { releaseDone } from './releasedone.ts';

interface Song { id:number; title:string; rev:number; work?:string; makers?:string }
interface Page { url:string; on:boolean; reason?:string; days?:number; previous_audience?:string; photo_url?:string; logo_url?:string }
const checked=(v:unknown)=>v?' checked':'';
function friday() {
  const d=new Date();
  d.setHours(20,0,0,0);
  d.setDate(d.getDate()+(12-d.getDay())%7);
  if (+d<=Date.now()) d.setDate(d.getDate()+7);
  return +d;
}
const format=(ms:number)=>new Date(ms).toLocaleString(locale(),{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

export async function openSheet(take:TakeRef, rel:Release|undefined, covers:boolean, publicPage:string, person:boolean):Promise<Release|null> {
  const who=owner(), path=person?'/api/me/releases':'/api/band/releases', url=location.href;
  const current=()=>owner()===who && location.href===url;
  const video=!!(take.video||rel?.media_id), draft=take.draft, from=draft?.fields;
  const file=take.file, master=!!file||draft?.source_kind==='file';
  const [policy,catalogue]=await Promise.all([
    api<Page>('GET',path+'/public-page'+(person&&!rel?'?with_card=1':''),undefined,true),
    person?null:api<Song[]>('GET','/api/songs',undefined,true)
  ]);
  if (!current()) return null;
  if (catalogue && !catalogue.ok) { toast(t('firstmovie.load'));return null }
  const page:Page=policy.ok?policy.j:{url:publicPage,on:!!publicPage,reason:'disabled'};
  const songs=catalogue?.j??[];
  const fixed=rel?.song_id||take.song;
  const match=from?from.song_id:fixed??(!person && !rel?matchReleaseSong(take.name,songs):undefined);
  let song=songs.find(s=>s.id===match);
  const title=from?.title??rel?.title??take.reissue?.title??song?.title??take.name;
  const kind=from?.kind??rel?.kind??take.kind??(person?'demo':'');
  const at=from?.release_at||rel?.release_at;
  const premiere=from?.premiere??rel?.premiere;
  const defaultAudience=()=>person?'scene':master && song?.work==='own' && page.previous_audience!=='aanhang'?'scene':'aanhang';
  const audience=from?.audience||rel?.chosen||take.reissue?.chosen||defaultAudience();
  const work=song?.work||from?.work||rel?.work||(rel?.own_work||take.own_work||person&&!video&&!rel?'own':'');
  const selectedCover=from?.cover||rel?.cover;
  const cover=(selectedCover==='logo'&&!page.logo_url?'none':selectedCover)||(!person && page.photo_url?'photo':!person && page.logo_url?'logo':'none');
  const coverURL=(value:string)=>value==='photo'?page.photo_url:value==='logo'?page.logo_url:value==='image'?rel?.cover_url:undefined;
  const personalCard=person&&!rel?await cardLine():'';
  const options=await suggestions(take.id,person,rel?.id,video,song?.id);
  if (!current()) return null;
  const {dialog:d,show}=formDialog('ask');
  d.className='dlg';d.id='relDlg';d.setAttribute('aria-labelledby','relDlgT');
  const choice=(value:string,label:string)=>`<label><input type="radio" name="aud" value="${value}"${checked(audience===value)}><span>${label}</span></label>`;
  const when=(key:string,label:string,on:boolean)=>`<label data-when="${key}"><input type="radio" name="when" value="${key}"${checked(on)}><span>${label}</span></label>`;
  const radio=(value:string,label:string)=>`<label><input type="radio" name="cover" value="${value}"${checked(cover===value)}>${label}</label>`;
  d.innerHTML=`<form novalidate>
    <header><h2 id="relDlgT">${rel?t('publish.edit'):t('publish.action')}</h2><button type="button" class="ovClose" data-rel="no">${t('firstcard.close')}</button></header>
    <div class="rsBody">
    <div class="rsTop">
      <button type="button" id="rsArt" data-rel="pick" aria-label="${esc(t('uiOpnames.afbeeldingKiezen'))}"></button>
      <div><input name="title" maxlength="80" aria-label="${esc(t('firstbook.title'))}" required value="${esc(title)}">
      ${person?'':`<select name="song_id" aria-label="${esc(t('rs.song'))}"${fixed?' disabled':''}>
      <option value="-1"${!song && (from?from.new_song:master)?' selected':''}>${t('rs.newSong')}</option>
      <option value="0"${!song && !(from?from.new_song:master)?' selected':''}>${t('rs.noSong')}</option>
      ${songs.map(x=>`<option value="${x.id}"${x===song?' selected':''}>${esc(x.title)}</option>`).join('')}</select>`}
      <div id="rsWork" class="small"><span></span> <button type="button" class="sm" data-work-change>${t('set.change')}</button></div></div>
    </div>
    <div id="rsAsk"><p class="small" id="rsScope" hidden>${t('rs.changeScope')}</p><span class="small"></span><div class="rsChoices">
      <label><input type="radio" name="own" value="own"${checked(work==='own')}><span>${t('rs.original')}</span></label>
      <label><input type="radio" name="own" value="cover"${checked(work==='cover')}><span>${t('rs.cover')}</span></label></div>
      <input name="makers" maxlength="200" placeholder="${esc(t('rs.makers'))}" aria-label="${esc(t('rs.makers'))}" value="${esc(song?.makers||from?.makers||'')}"></div>
    ${personalCard}
    <div class="rsPreview" data-source-preview>
      <button type="button" data-preview aria-label="${t('rs.play')}">${icon('play')}</button>
      <div><strong>${esc(file?.name||take.name)}</strong><small id="rsProgress" role="status"></small></div>
      <canvas width="76" height="32" aria-hidden="true"></canvas><span id="rsLength"></span><button type="button" data-retry hidden>${t('rs.retry')}</button>
    </div>
    <fieldset><legend>${t('uiOpnames.wieHoortHem')}</legend><div class="rsChoices">
      ${person?'':choice('aanhang',rel&&!rel.include_followers?t('talk.audAanhang'):t('rs.circle'))}
      ${choice('scene',t('rs.everyone'))}${choice('public',t('firstchannel.web'))}</div>
      <div class="small" id="rsCount" aria-live="polite"></div><div class="small" id="relCoverNote"></div>
      <div id="relRights" hidden><label class="check"><input type="checkbox" name="rights">${video?t('relfilm.rights'):t('rs.rights')}</label>
      <div id="relPublicWarn" hidden></div></div>
    </fieldset>
    ${!rel||at?`<fieldset><legend>${t('uiOpnames.wanneerUitbrengen')}</legend><div class="rsChoices">
      ${rel?'':when('now',t('rs.now'),!at)}${when('schedule',t('rs.later'),!!at&&!premiere)}${when('premiere',t('uiOpnames.alsPremiere'),!!premiere)}</div>
      <div id="relPlan" hidden><input name="release_at" type="datetime-local" value="${localDateTime(at||friday())}" aria-label="${esc(t('uiOpnames.wanneerUitbrengen'))}">
      <div class="small">${t(person?'publish.beforeOwn':'publish.beforeBand')} ${video?'':t('publish.beforeSecret')}</div>
      <div class="small" id="rsPremiere">${t(video?'premfilm.about':'publish.premiere')}</div></div></fieldset>`:''}
    ${rel?.released_at?`<p class="small">${t('released.since',{when:format(rel.released_at)})}</p>`:''}
    <details id="relMore"><summary>${t('rs.more')} <small></small></summary>
      <label class="dlgf">${t('firstday.type')}<select name="kind"><option value="">${t('uiOpnames.geenSoort')}</option>${Object.entries(releaseKinds).map(([v,label])=>`<option value="${v}"${v===kind?' selected':''}>${label}</option>`).join('')}</select></label>
      <div id="rsDetails">${options}</div>
      <label class="dlgf">${t('uiOpnames.toelichtingNietVerplicht')}<textarea name="note" maxlength="1000" rows="3">${esc(from?.note??rel?.note??take.reissue?.note??'')}</textarea><span class="small">${t('uiOpnames.geenSongtekstEenRegelUit')}</span></label>
      <label class="check"><input type="checkbox" name="down"${checked(from?.download??rel?.allow_download)}>${video?t('relfilm.download'):t('uiOpnames.downloadenToestaan')}</label>
      <label class="dlgf">${t('uiOpnames.reactiesOpDeOpname')}<select name="replies">${[['on',t('publish.listeners')],...(person?[]:[['aanhang',t('talk.audAanhang')]]),['off',t('firstday.off')]].map(([v,label])=>`<option value="${v}"${(from?.replies??rel?.replies??take.reissue?.replies??'on')===v?' selected':''}>${label}</option>`).join('')}</select></label>
      <label class="dlgf">${t('publish.date')}<input type="date" name="day" value="${esc(from?.day??rel?.day??take.day)}"></label>
      <label class="check" id="rsSecret"><input type="checkbox" name="secret"${checked((from?.announce??rel?.announce)===false)}>${t('rs.secret')}</label>
      ${rel?'':`<label class="check"><input type="checkbox" name="announce" checked>${t('publish.announce')}</label>`}
      <fieldset><legend>${t('uiOpnames.hoes')}</legend>${radio('none',t(person?'uiOpnames.mijnInitialen':'uiOpnames.initialenVanDeBand'))}
      ${!person&&page.photo_url?radio('photo',t('uiBand.bandfoto')):''}
      ${!person&&page.logo_url?radio('logo',t('uiOpnames.logoVanDeBand')):''}${radio('image',t('uiOpnames.eigenAfbeelding'))}
      <input type="file" name="file" accept="image/png,image/jpeg,image/webp" hidden><span id="relFileName"></span></fieldset>
    </details>
    ${rel?`<button type="button" class="danger" data-withdraw-release>${icon('x')} ${t('firstchannel.withdraw')}</button>`:''}
    ${take.newCard?`<p>${t('publish.newCard',{name:esc(take.newCard)})}</p>`:''}
    </div>
    <footer><div role="alert" class="small"></div><button class="pri" id="relSave">${t('publish.action')}</button></footer>
  </form>`;
  document.body.append(d);
  return new Promise(resolve=>{
    const f=d.querySelector('form')!;
    const q=<T extends HTMLElement=HTMLElement>(s:string)=>d.querySelector<T>(s)!;
    const field=(n:string)=>q<HTMLInputElement>('[name="'+n+'"]');
    const chosen=(n:string)=>q<HTMLInputElement>('[name="'+n+'"]:checked')?.value??'';
    const save=q<HTMLButtonElement>('#relSave'), error=q('[role=alert]'), later=()=>['schedule','premiere'].includes(chosen('when'));
    const scheduled=()=>later()?new Date(field('release_at').value).getTime():0;
    const selection=()=>person?0:Number(field('song_id').value);
    const abort=new AbortController(), urls:string[]=[];
    const objectURL=(b:Blob)=>{const src=URL.createObjectURL(b);urls.push(src);return src};
    let changeWork=false;
    let artwork:File|undefined, busy=false, dirty=!!file, finished=false, picked=!!draft||!!rel;
    let uploadId=draft?.upload_id, uploading=false, failed=false, task:Promise<void>|undefined;
    const preview=new Audio(), play=q<HTMLButtonElement>('[data-preview]');
    preview.preload='metadata';
    const source=file?objectURL(file):take.preview?bp(take.preview):video?rel?.video:person?'/api/me/opnames/'+take.id+'/audio':bp('/api/recordings/'+take.id+'/audio');
    if (source) preview.src=source;else play.hidden=true;
    const duration=(n:number)=>{if(Number.isFinite(n)) q('#rsLength').textContent=Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0')};
    if (take.duration) duration(take.duration);
    preview.onloadedmetadata=()=>duration(preview.duration);
    let release:(()=>void)|undefined;
    play.onclick=()=>{ if (preview.paused) void preview.play().catch(()=>{error.textContent=t('rs.badFile')});else preview.pause() };
    const canvas=q<HTMLCanvasElement>('canvas'), ctx=canvas.getContext('2d')!;
    canvas.hidden=true;
    let measured=false;
    const wave=(peaks:number[],live=false)=>{
      if(!peaks.length||finished||!current())return;
      // The server provides signed int8 min/max pairs. Keep the highest
      // peak per column. A playback analyser only fills in until then.
      if(!live)measured=true;
      canvas.hidden=false;ctx.fillStyle=getComputedStyle(play).color;
      ctx.clearRect(0,0,76,32);
      for(let x=0;x<38;x++){
        const start=Math.floor(x*peaks.length/38),end=Math.ceil((x+1)*peaks.length/38);
        let height=0;
        for(let i=start;i<end;i++)height=Math.max(height,Math.abs(peaks[i]));
        const h=Math.max(1,Math.min(16,Math.round(height/8)));
        ctx.fillRect(x*2,16-h,1,2*h);
      }
    };
    const loadWave=async()=>{
      if(video||!take.id||finished||measured||!current())return;
      if(person){
        const r=await api<{recordings:{id:number;peaks?:number[]}[]}>('GET','/api/me/opnames',undefined,true);
        if(r.ok)wave(r.j.recordings.find(x=>x.id===take.id)?.peaks??[]);
      }else{
        // A client-made overview travels with the recording. A server
        // derived waveform is stored as levels; draw the coarsest one.
        const id=take.id, r=await api<{peaks?:number[]}>('GET','/api/recordings/'+id,undefined,true);
        if(r.ok&&r.j.peaks?.length)return wave(r.j.peaks);
        const levels=await coarse(id);
        if(levels&&take.id===id)wave(Array.from(levels.amp,a=>a*127));
      }
    };
    if(!file)void loadWave();
    if(!person&&!video)window.addEventListener('takepeaks',e=>{
      if((e as CustomEvent<number>).detail===take.id)void loadWave();
    },{signal:abort.signal});
    let context:AudioContext|undefined;
    preview.onplay=()=>{
      release=claimPlayback('preview',()=>preview.pause());
      play.innerHTML=icon('pause');play.setAttribute('aria-label',t('rs.pause'));
      if (canvas.hidden && !context && file && window.AudioContext) {
        context=new AudioContext();
        const analyser=context.createAnalyser();
        context.createMediaElementSource(preview).connect(analyser).connect(context.destination);
        const bins=new Uint8Array(analyser.frequencyBinCount);
        const draw=()=>{
          if (finished||measured||preview.paused) return;
          analyser.getByteTimeDomainData(bins);
          wave(Array.from(bins,b=>b-128),true);requestAnimationFrame(draw);
        };
        requestAnimationFrame(draw);
      }
    };
    preview.onpause=()=>{release?.();release=undefined;play.innerHTML=icon('play');play.setAttribute('aria-label',t('rs.play'))};
    const end=(result:Release|null)=>{
      if(finished)return;
      finished=true;abort.abort();preview.pause();release?.();void context?.close();preview.removeAttribute('src');preview.load();
      urls.forEach(u=>URL.revokeObjectURL(u));if(d.open)d.close();d.remove();resolve(result);
    };
    const withdraw=q<HTMLButtonElement>('[data-withdraw-release]');
    if (rel && withdraw) withdraw.onclick=()=>arm(withdraw,t('uiAgenda.echtIntrekken'),async()=>{
      if (!current()||busy||finished) return;
      busy=true;sync();f.inert=true;
      const result=await api('PUT',path+'/'+rel.id,{state:'withdrawn'},true);
      if(!current())return end(null);
      if(result.ok)return end({...rel,state:'withdrawn'});
      busy=false;f.inert=false;sync();error.textContent=t('uiAgenda.intrekkenLukteNiet');
    });
    const artButton=q<HTMLButtonElement>('#rsArt');
    const renderArt=(src?:string)=>{
      artButton.innerHTML=src?`<img alt="" src="${esc(src)}">`:`<b>${esc(field('title').value.slice(0,24))}</b><small>${esc(person?take.newCard??'':app.me?.workspace.name??'')}</small>`;
    };
    const displayCover=(value:string)=>{
      const url=coverURL(value);
      renderArt(value==='image'&&artwork?objectURL(artwork):url?bp(url):undefined);
    };
    displayCover(cover);
    const showNewSong=()=>{
      if(person)return;
      const title=field('title').value.trim();
      q('option[value="-1"]').textContent=[t('rs.newSong'),title].filter(Boolean).join(' · ');
    };
    showNewSong();
    field('title').oninput=()=>{showNewSong();if(!artButton.querySelector('img'))renderArt()};
    const useArt=(pic:File)=>{
      artwork=pic;dirty=true;renderArt(objectURL(pic));q<HTMLInputElement>('[name=cover][value=image]').checked=true;
      q('#relFileName').textContent=pic.name;
    };
    artButton.onclick=()=>field('file').click();
    artButton.ondragover=e=>e.preventDefault();
    artButton.ondrop=e=>{e.preventDefault();e.stopPropagation();const a=e.dataTransfer?.files[0];if(a?.type.startsWith('image/'))useArt(a)};
    field('file').onchange=()=>{const a=field('file').files?.[0];if(a)useArt(a)};
    let pickedCover=false;
    const embedded=file?embeddedArt(file).then(a=>{if(a&&!finished&&!artwork&&!pickedCover)useArt(a)}).catch(()=>{}):undefined;
    bindDetails(f);
    if (take.reissue) restoreDetails(f,{credits:take.reissue.credits,links:take.reissue.links?.map(l=>l.url)});
    if(from)restoreDetails(f,from);
    const own=()=>chosen('own')==='own';
    const include=!person && (rel?!!rel.include_followers:take.reissue?!!take.reissue.include_followers:true);
    let countKey='';
    const counts=async()=>{
      const aud=chosen('aud'), key=aud+Number(own());
      if (countKey===key) return;
      countKey=key;
      const out=q('#rsCount'); out.textContent='';
      const r=await api<{aanhang:number;followers:number}>('GET',path+'/audience?audience='+aud+'&include_followers='+Number(include)+'&own_work='+Number(own()),undefined,true);
      if(finished||key!==countKey||!r.ok)return;
      out.textContent=t(person?'rs.personalCount':'rs.count',{a:r.j.aanhang,f:r.j.followers})+(aud==='scene'?' '+t('rs.scene'):'');
    };
    const sync=()=>{
      const original=own(), pub=q<HTMLInputElement>('[name=aud][value=public]'), scene=q<HTMLInputElement>('[name=aud][value=scene]');
      pub.disabled=!original||!!page.reason;
      scene.disabled=!covers&&!original;
      if (pub.disabled&&pub.checked) scene.checked=true;
      if (scene.disabled&&scene.checked&&!person) field('aud').checked=true;
      const publicly=pub.checked && !(rel?.chosen==='public'&&page.on);
      q('#relRights').hidden=!publicly;
      q('#relPublicWarn').hidden=page.on||!publicly;
      q('#relPublicWarn').textContent=t(person?'rs.enablePerson':'rs.enableBand',{url:page.url||''});
      if(!publicly)field('rights').checked=false;
      field('down').disabled=!original;
      if (!original) field('down').checked=false;
      const known=!!song?.work&&!changeWork;
      q('#rsWork').hidden=!known;
      q('#rsWork span').textContent=known?[t(original?'rs.original':'rs.cover'),song?.makers].filter(Boolean).join(' · '):'';
      q('#rsScope').hidden=!changeWork;
      field('makers').placeholder=t(original?'songWork.writers':'songWork.original');
      field('makers').setAttribute('aria-label',field('makers').placeholder);
      q('#rsAsk').hidden=known;
      q('#rsAsk>span').textContent=t('rs.isOwn',{title:field('title').value});
      field('makers').hidden=!chosen('own')||!selection();
      q('#relCoverNote').textContent=chosen('own')==='cover'?t('rs.coverNote'):page.reason==='probation'?t('rs.probation',{n:page.days??0}):page.reason?t('rs.disabled'):'';
      const plan=later(), time=scheduled(), valid=!plan||Number.isFinite(time)&&time>Date.now()&&localDateTime(time)===field('release_at').value;
      if(q('#relPlan')) {q('#relPlan').hidden=!plan;q('#rsPremiere').hidden=chosen('when')!=='premiere'}
      q('#rsSecret').hidden=!plan;
      const details=readDetails(f);
      q('#relMore summary small').textContent=[field('kind').value && releaseKinds[field('kind').value as keyof typeof releaseKinds],
        t('rs.details',{n:details.credits?.length??0,l:details.links?.length??0}),field('replies').value==='off'?t('rs.off'):t('rs.on')].filter(Boolean).join(' · ');
      const reason=!chosen('own')?t('rs.chooseWork'):!field('title').value.trim()?t('firstbook.title'):person&&scene.disabled?t('uiOpnames.jeKuntAlleenEigenWerk'):
        field('showCard')&&!field('showCard').checked?t(video?'relfilm.card':'firstscene.enable'):publicly&&!field('rights').checked?t('rs.agree'):!valid?t('uiOpnames.kiesEenGeldigeDatumEn'):failed?t('rs.failed'):'';
      error.textContent=reason;
      save.disabled=!!reason||busy;
      save.textContent=busy&&uploading?t('rs.wait'):rel?t('firstcard.save'):plan&&valid?t(chosen('when')==='premiere'?'rs.planPremiere':'rs.plan',{at:format(time)}):(take.newCard||field('showCard'))?t('uiOpnames.kaartAanzettenEnUitbrengen'):t('publish.action');
      void counts();
    };
    const progress=q('#rsProgress'), retry=q<HTMLButtonElement>('[data-retry]');
    const upload=async()=>{
      if (!file)return;
      failed=false;uploading=true;retry.hidden=true;progress.textContent=t('rs.upload',{n:0});sync();
      try {
        const id=person?await uploadDemo(file,x=>progress.textContent=x,app.me?.account,abort.signal,wave):await uploadMaster(file,{
          day:take.day,name:take.name,resume:uploadId,signal:abort.signal,preview,
          onProgress:(id,n,total)=>{uploadId=id;progress.textContent=t('rs.upload',{n:Math.round(n*100/total)})}
        });
        if(!id)throw Error('upload');
        take.id=id;uploadId=undefined;progress.textContent=t('rs.ready');
        if(!person)void loadWave();
      } catch(e) {
        const issue=e as {status?:number;j?:{quota?:number;used?:number;max?:number}};
        const free=issue.j?.quota?issue.j.quota-(issue.j.used||0):issue.j?.max;
        failed=true;retry.hidden=false;
        progress.textContent=free?t('rs.large',{n:(free/1e9).toLocaleString(locale(),{maximumFractionDigits:2})}):issue.status===415?t('rs.badFile'):t('rs.failed');
      } finally { uploading=false;if(!finished)sync() }
    };
    retry.onclick=()=>{task=upload()};
    let seq=0;
    q('[data-work-change]').onclick=()=>{changeWork=true;sync();q<HTMLInputElement>('[name=own]:checked')?.focus()};
    const changeSong=async()=>{
      changeWork=false;
      song=songs.find(s=>s.id===selection());
      if(song){
        field('title').value=song.title;
        showNewSong();
        if(!artButton.querySelector('img'))renderArt();
      }
      for(const radio of f.querySelectorAll<HTMLInputElement>('[name=own]'))radio.checked=song?.work===radio.value;
      field('makers').value=song?.makers||'';
      if(!picked) q<HTMLInputElement>('[name=aud][value="'+defaultAudience()+'"]').checked=true;
      sync();
      const n=++seq, html=await suggestions(take.id,person,rel?.id,video,song?.id);
      if(n===seq&&!finished){q('#rsDetails').innerHTML=html;bindDetails(f);sync()}
    };
    f.oninput=()=>{dirty=true;sync()};
    f.onchange=e=>{
      dirty=true;
      const el=e.target as HTMLInputElement;
      if(el.name==='song_id'){void changeSong();return}
      if(el.name==='aud')picked=true;
      if(el.name==='own'&&!picked&&master&&!person){
        const next=own()&&page.previous_audience!=='aanhang'?'scene':'aanhang';
        q<HTMLInputElement>('[name=aud][value="'+next+'"]').checked=true;
      }
      if(el.name==='cover'){
        if(el.value==='image'&&!artwork&&!rel?.cover_url)field('file').click();
        pickedCover=true;displayCover(el.value);
      }
      sync();
    };
    const fields=()=>({
      ...readDetails(f),title:field('title').value.trim(),kind:field('kind').value,
      note:field('note').value,day:field('day').value,replies:field('replies').value,
      song_id:song?.id,own_work:own(),download:field('down').checked,
      audience:chosen('aud'),include_followers:include,
      release_at:scheduled()||undefined,premiere:chosen('when')==='premiere',
      announce:!later()||!field('secret').checked,
    });
    const data=()=>({
      updated_at:draft?.updated_at,source_kind:draft?.source_kind??(file?'file':video?'video':person?'recording':'take'),
      source_id:take.id,upload_id:uploadId,
      fields:{...fields(),source_name:file?.name||take.name,work:chosen('own'),makers:field('makers').value.trim(),
        new_song:selection()===-1,cover:chosen('cover')==='photo'?undefined:chosen('cover')==='image'?'none':chosen('cover')}
    });
    const key=localDraftKey(person);
    const keepLocal=()=>{
      if (!current()||!dirty||rel||finished) return false;
      try{localStorage.setItem(key,JSON.stringify({...data(),id:draft?.id??0,updated_at:draft?.updated_at??Date.now()}));return true}catch{return false}
    };
    const close=async()=>{
      if(busy||finished)return;
      if(!current()||rel||!dirty){end(null);return}
      busy=true;sync();
      const r=await api(draft?.id?'PUT':'POST',path+'/drafts'+(draft?.id?'/'+draft.id+'/edit':''),data(),true);
      if(!current())return end(null);
      if(!r.ok && (r.status>0||!keepLocal())){
        busy=false;sync();error.textContent=t(r.status===409?'rs.stale':'rs.saveError');return;
      }
      if(r.ok){try{localStorage.removeItem(key)}catch{}}
      toast(t(r.ok?'rs.draft':'rs.offline'));end(null);
    };
    addEventListener('pagehide',keepLocal,{signal:abort.signal});
    d.onclose=()=>{if(!finished)void close()};

    const publish=async()=>{
      const fail=(reason:string)=>{busy=false;f.inert=false;sync();error.textContent=reason};
      if (busy||finished||!current())return;
      sync(); if(save.disabled)return;
      if(chosen('cover')==='image'&&!artwork&&rel?.cover!=='image') {error.textContent=t('uiOpnames.kiesEerstEenAfbeeldingVoor');return}
      busy=true;sync();f.inert=true;
      await Promise.all([task,embedded]);
      if(chosen('cover')==='photo'&&page.photo_url&&current()){
        // Freeze the displayed photo, so later band edits cannot replace the sleeve.
        const image=await fetch(bp(page.photo_url),{signal:abort.signal,credentials:'same-origin'});
        if(!image.ok)return fail(t('uiOpnames.kiesEerstEenAfbeeldingVoor'));
        const blob=await image.blob();
        artwork=new File([blob],'cover',{type:blob.type});
      }
      if (!current()||finished) return end(null);
      if(failed||!take.id)return fail(t('rs.failed'));
      if(person&&!rel&&!await saveCardLine(f,take.newCard))return fail(t('uiOpnames.controleerJeMuzikantkaartVoordatJe'));
      if(!person&&selection()===-1&&!song){
        const created=await api<Song>('POST','/api/songs',{body:'Title: '+field('title').value.trim()+'\n\n',if_new:true},true);
        if(!created.ok)return fail(t(created.status===409?'rs.stale':'rs.saveError'));
        song=created.j;
      }
      if(song&&(!song.work||changeWork&&(chosen('own')!==song.work||field('makers').value.trim()!==(song.makers??'')))){
        const patch={base:song.rev,work:chosen('own'),makers:field('makers').value.trim()};
        const r=await api('PATCH','/api/songs/'+song.id,patch,true);
        if(!r.ok)return fail(t(r.status===409?'rs.stale':'rs.saveError'));
        song={...song,...patch};changeWork=false;
      }
      if(!current())return end(null);
      const enable=chosen('aud')==='public'&&!page.on&&field('rights').checked;
      const body:Record<string,unknown>={...fields(),rights:field('rights').checked,enable_page:enable,
        page_url:enable?page.url:undefined,draft_id:draft?.id,draft_updated_at:draft?.id?draft.updated_at:undefined};
      if(person){delete body.include_followers;delete body.song_id}
      if(['none','logo'].includes(chosen('cover')))body.cover=chosen('cover');
      if(!rel){body[video?'media_id':'recording']=take.id;if(field('announce').checked)body.post=''}
      const result=await api<Release & {lyrics?:boolean;max?:number;no_duration?:boolean;video_audio?:boolean;rights?:boolean;details?:boolean;release?:number}>(rel?'PUT':'POST',rel?path+'/'+rel.id:path,body,true);
      if(!current())return end(null);
      if(!result.ok){
        const j=result.j;
        if(j?.lyrics||j?.details)q<HTMLDetailsElement>('#relMore').open=true;
        fail(j?.lyrics?t('uiOpnames.geenSongtekstInDeToelichting'):j?.details?t('rs.checkDetails'):j?.rights?t('rs.agree'):j?.video_audio?t('relfilm.failed'):
          j?.no_duration?t('uiOpnames.voorEenPremiereMoetDe'):j?.max?t('publish.limit',{n:j.max}):result.status===409?t(j?.release?'publish.conflict':'rs.stale'):t('rs.saveError'));
        if(result.status===409 && j?.release && !person) {
          const path='/scene/bands/'+app.me?.workspace.id+'/r/'+j.release;
          const link=document.createElement('button');
          link.type='button';link.textContent=t('firstcard.goRelease');
          link.onclick=()=>{end(null);nav(path)};
          error.append(' ',link);
        }
        if(j?.lyrics)field('note').focus();
        return;
      }
      let saved=result.j;
      if(artwork&&['photo','image'].includes(chosen('cover'))){
        if(await uploadPicture(artwork,path+'/'+saved.id+'/cover')){
          const again=await api<Release>('GET','/api/releases/'+saved.id,undefined,true);
          if(again.ok)saved={...saved,...again.j};
        }
      }
      if(!current())return end(null);
      try{localStorage.removeItem(key)}catch{}
      end(saved);
      if(rel)toast(t('publish.saved'));else releaseDone(saved);
    };
    f.onsubmit=e=>{e.preventDefault();void publish().catch(()=>{busy=false;f.inert=false;sync();error.textContent=t('rs.saveError')})};
    sync();show({dirty:()=>false,busy:()=>busy,onDismiss:()=>void close(),head:q('header')});
    if(file)task=upload();
  });
}
