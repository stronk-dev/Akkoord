import { t as uiText, uiAttribute } from './i18n.ts';
// One members-only question, even when opened from a message. The sender
// supplies the subject and proposed change, never the existing conversation.
import { api, app, esc, may, nav, overlay, owner } from './core.ts';
import { overlegCss } from './talkcss.ts';
import { isoLocal } from './quorum.ts';
import { transposeSource } from '../song/edit.ts';
import { parseSong } from '../song/parse.ts';
import { transposeKey, fmtSteps } from '../song/chord.ts';
import { transposeSheet, type Grip } from '../song/resolve.ts';
import type { Rec } from './recordings.ts';
import type { Thread } from './threads.ts';

interface Song { id:number; title:string; artist:string; status:string }
interface Chart extends Song { body:string; rev:number; sheet?:{id:number;rev:number;chords:Grip[]} }
interface Setlist { id:number; rev:number; name:string; items:{song?:number;break?:boolean}[] }
interface Ref {song:number; recording:number; chapter?:string; set_at:number}
const title=(s:Song)=>[s.title||uiText('firstday.untitled'),s.artist].filter(Boolean).join(' · ');
const option=(val:number|string,label:string)=>`<option value="${esc(val)}">${esc(label)}</option>`;
const nl=(n:number)=>String(n).padStart(2,'0');
export const canPropose=()=>may('beheer')&&app.me?.band_status?.state!=='readonly';
/** An invaller or coach offers a key change from the Proberen bar as a proposal (J11, S66); the members take it or not. */
export const canProposeKey=()=>canPropose()||(may('muziek')&&app.me?.band_status?.state!=='readonly');

/** steps: a band transpose tried in the song (J11 Als voorstel aan de band), already chosen in the form. */
export async function proposeChange(target:{song?:number;setlist?:number;steps?:number}={}){
  // A guest (invaller or coach) proposes only a key change of the song they tried (S66).
  const guest=!canPropose();
  if(guest&&(!canProposeKey()||!target.song||!target.steps))return;
  if(document.querySelector('.tkChange[open]'))return;
  const identity=owner();
  overlegCss();
  const d=document.createElement('dialog');
  d.className='tkChange';
  const date=new Date(Date.now()+86400000);
  d.innerHTML=`<form>
    <div data-target></div><div data-kind></div>
    <div data-fields aria-live="polite">${uiText('firstguide.loading')}</div>
    <label>${uiText('uiLiedjes.reagerenTot')}<input type="datetime-local" name="due" required value="${isoLocal(date)}T${nl(date.getHours())}:${nl(date.getMinutes())}"></label>
    <p class="small" data-audience>${uiText(guest?'guestProposal.audience':'uiLiedjes.alleenLedenZienDitVoorstel')}</p>
    <p role="alert"></p>
    <div class="dlga"><button type="button" data-cancel>${uiText('firstsub.cancel')}</button><button type="submit" class="pri" disabled>${uiText('uiLiedjes.voorstelDoen')}</button></div>
  </form>`;
  const form=d.querySelector('form')!, submit=form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const dest=form.querySelector<HTMLElement>('[data-target]')!, kinds=form.querySelector<HTMLElement>('[data-kind]')!;
  const fields=form.querySelector<HTMLElement>('[data-fields]')!, error=form.querySelector<HTMLElement>('[role=alert]')!;
  const field=(name:string)=>form.querySelector<HTMLInputElement|HTMLSelectElement>(`[name="${name}"]`)!;
  const val=(name:string)=>field(name)?.value??'';
  let busy=false,dirty=false,seq=0;
  let request=():Record<string,unknown>=>({});
  const active=()=>d.open&&identity===owner();
  const panel=overlay({kind:'panel',root:d,title:uiText('setlist.proposal'),busy:()=>busy,dirty:()=>dirty});
  d.onclose=()=>d.remove();
  form.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>void panel.dismiss();
  form.oninput=()=>{dirty=true;error.textContent=''};
  const songs=target.song?null:await api<Song[]>('GET','/api/songs');
  const sets=target.song||target.setlist?null:await api<Setlist[]>('GET','/api/setlists');
  if(!active())return;
  const list=songs?.ok?songs.j:[];
  if(!target.song&&!target.setlist){
    dest.innerHTML=`<label>${uiText('uiLiedjes.waarover')}<select name="target" required>${option('',uiText('uiLiedjes.kiesEenLiedjeOfSetlijst'))}
      <optgroup label="${uiAttribute('rail.liedjes')}">${list.map(s=>option('s'+s.id,title(s))).join('')}</optgroup>
      <optgroup label="${uiAttribute('rail.setlijsten')}">${sets?.ok?sets.j.map(s=>option('l'+s.id,s.name)).join(''):''}</optgroup></select></label>`;
    if(!songs?.ok||!sets?.ok)error.textContent=uiText('uiLiedjes.nietAllesKonWordenOpgehaald');
  }
  async function load(){
    const token=++seq, choice=val('target');
    const song=target.song||(choice.startsWith('s')?+choice.slice(1):0);
    const set=target.setlist||(choice.startsWith('l')?+choice.slice(1):0);
    const current=()=>active()&&seq===token;
    kinds.innerHTML='';
    submit.disabled=true;
    fields.textContent=song||set?uiText('firstguide.loading'):'';
    if(set){
      const r=await api<Setlist>('GET','/api/setlists/'+set,undefined,true);
      if(!current())return;
      if(!r.ok){fields.textContent=uiText('uiLiedjes.dezeSetlijstKonNietWorden');return}
      const sl=r.j;
      if(target.setlist)dest.innerHTML=`<b>${esc(sl.name)}</b>`;
      const itemName=(i:number)=>sl.items[i].break?uiText('uiLiedjes.pauze'):list.find(s=>s.id===sl.items[i].song)?.title||uiText('uiLiedjes.liedje');
      kinds.innerHTML=`<label>${uiText('uiLiedjes.watWilJeVeranderen')}<select name="from">${sl.items.map((_,i)=>option(i+1,`${i+1}. ${itemName(i)}`)).join('')}${option(0,uiText('songs.addLabel'))}</select></label>`;
      const positions=()=>{
        const from=+val('from');
        fields.innerHTML=`${from?'':`<label>${uiText('uiLiedjes.liedje')}<select name="add" required>${option('',uiText('uiLiedjes.kiesEenLiedje'))}${list.map(s=>option(s.id,title(s))).join('')}</select></label>`}
          <label>${uiText('uiLiedjes.verplaatsNaar')}<select name="to" required>${option('',uiText('uiLiedjes.kiesEenPlek'))}
            ${sl.items.map((_,i)=>i+1===from?'':option(i+1,uiText('musicMsg.position',{n:i+1,name:itemName(i)}))).join('')}
            ${from?option(0,uiText('uiLiedjes.uitDeSetlijst')):option(sl.items.length+1,uiText('changeProposal.atEnd'))}</select></label>`;
      };
      field('from').onchange=positions;
      positions();
      request=()=>({kind:'setlist',setlist:set,base:sl.rev,from:+val('from'),to:+val('to'),add:+val('add')});
      submit.disabled=false;
      return;
    }
    if(!song)return;
    const r=await api<Chart>('GET','/api/songs/'+song,undefined,true);
    if(!current())return;
    if(!r.ok||r.j.status==='nietmeer'){fields.textContent=uiText('uiLiedjes.kiesEenLiedjeDatDe');return}
    const doc=r.j, parsed=parseSong(doc.body), key=parsed.meta.key;
    if(target.song)dest.innerHTML=`<b>${esc(title(doc))}</b>`;
    kinds.innerHTML=`<label>${uiText('uiLiedjes.watStelJeVoor')}<select name="kind">
      ${option('key',uiText('chart.key'))+(guest?'':option('tempo',uiText('songfilter.tempo'))+option('ending',uiText('firstday.end'))+option('reference',uiText('uiLiedjes.referentietake'))+option('stop',uiText('uiLiedjes.nietMeerSpelen')))}
    </select></label>`;
    if(!key&&!guest)field('kind').value='tempo';
    const details=async()=>{
      const kind=val('kind'), base={song,kind,base:doc.rev};
      submit.disabled=true;
      switch(kind){
      case 'tempo':
        fields.innerHTML=`<label>${uiText('uiLiedjes.tempoVanDeBandversieBpm')}<input type="number" name="bpm" min="30" max="300" required placeholder="${esc(parsed.meta.tempo||uiText('uiLiedjes.bijvoorbeeld110'))}"></label>`;
        request=()=>({...base,bpm:+val('bpm')});
        break;
      case 'ending': {
        const old=/^(?:notes?|notities?|opmerking(?:en)?|let op)\s*:\s*einde\s*:(.*)$/im.exec(doc.body)?.[1].trim();
        fields.innerHTML=`<label>${uiText('uiLiedjes.eindeOpHetBlad')}<input name="ending" maxlength="180" required value="${esc(old||'')}" placeholder="${uiAttribute('uiLiedjes.samenStoppenOpVier')}"></label>
          <p class="small">${uiText('uiLiedjes.komtBijDeNotitiesVan')}</p>`;
        request=()=>({...base,ending:val('ending')});
        break;
      }
      case 'stop':
        fields.textContent=uiText('uiLiedjes.hetLiedjeVerhuistNaarNiet');
        request=()=>({...base,status:doc.status});
        break;
      case 'reference': {
        fields.textContent='Gedeelde takes ophalen…';
        const [recs,refs]=await Promise.all([api<Rec[]>('GET','/api/recordings'),api<Ref[]>('GET','/api/recordings/refs?song='+song)]);
        if(!current()||kind!==val('kind'))return;
        if(!recs.ok||!refs.ok){fields.textContent=uiText('uiLiedjes.deOpnamesKondenNietWorden');return}
        const ref=refs.j.find(x=>x.song===song);
        const picks=recs.j.filter(x=>x.visibility==='band'&&x.state!=='uploading'&&(!x.kind||['home','session'].includes(x.kind)))
          .flatMap(x=>(x.chapters??[]).map((ch,i)=>({x,ch,i}))).filter(({x,ch})=>ch.id&&ch.song===song&&!(x.id===ref?.recording&&ch.id===ref.chapter));
        if(!picks.length){fields.textContent=uiText('uiLiedjes.erZijnGeenAndereMet');return}
        fields.innerHTML=`<label>${uiText('uiLiedjes.referentietake')}<select name="take" required>${option('',uiText('uiLiedjes.kiesEenGedeeldeTake'))}
          ${picks.map(({x,i},n)=>option(n,`${x.day} · ${x.name} · take ${i+1}`)).join('')}</select></label>`;
        request=()=>{
          const {x,ch}=picks[+val('take')];
          return {...base,recording:x.id,chapter:ch.id,recording_rev:x.rev,reference_at:ref?.set_at??0};
        };
        break;
      }
      default: {
        if(!key||transposeKey(key,1)===key){fields.textContent=uiText('uiLiedjes.vulEerstDeToonsoortOp');return}
        fields.innerHTML=`<label>${uiText('uiLiedjes.bandversieVan')} ${esc(key)} ${uiText('uiLiedjes.naar2')}<select name="steps" required>${option('',uiText('uiLiedjes.kiesEenToonsoort'))}
          ${Array.from({length:23},(_,i)=>i-11).filter(Boolean).map(n=>option(n,`${transposeKey(key,n)} (${fmtSteps(n)} toon)`)).join('')}</select></label><p class="small"></p>`;
        field('steps').onchange=()=>{
          const steps=+val('steps'), warnings:string[]=[];
          const body=transposeSource(doc.body.replace(/^(?:toon|toonsoort)\s*:/im,'Key:'),steps,warnings);
          const sh=doc.sheet;
          const sheet=sh?{id:sh.id,rev:sh.rev,chords:transposeSheet(sh.chords,parsed.chords,parseSong(body).chords,steps)}:undefined;
          const lost=(sh?.chords.length??0)-(sheet?.chords.length??0);
          fields.querySelector('p')!.textContent=uiText('uiLiedjes.deAkkoordenTabsEnGrepen')+(warnings.length?` ${uiText('uiLiedjes.eenDeelVanDeTab')}`:'')+(lost?` ${uiText('copy.for')} `+lost+` ${uiText('uiLiedjes.grepenIsEenNieuweKeuze')}`:'');
          request=()=>({...base,steps,body,sheet});
        };
        break;
      }
      }
      submit.disabled=false;
    };
    field('kind').onchange=()=>void details();
    await details();
    const steps=field('steps') as HTMLSelectElement|null;
    if(target.steps&&steps&&val('kind')==='key'&&[...steps.options].some(o=>o.value===String(target.steps))){steps.value=String(target.steps);steps.dispatchEvent(new Event('change'))}
  }
  if(field('target'))field('target').onchange=()=>void load();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!active()||busy||submit.disabled)return;
    const deadline=new Date(val('due')).getTime();
    if(!(deadline>Date.now())){error.textContent=uiText('uiLiedjes.kiesEenDeadlineInDe');field('due').focus();return}
    busy=true; submit.disabled=true;
    const r=await api<Thread&{error?:string}>('POST','/api/threads/change',{...request(),deadline});
    busy=false;
    if(!active())return;
    if(!r.ok){
      error.textContent=r.j?.error==='stale'?uiText('uiLiedjes.deBasisIsGewijzigdOpen'):
        r.status===409?uiText('uiLiedjes.hierLooptAlEenVoorstel'):
        r.status===400?uiText('uiLiedjes.kiesEenAndereWaardeEn'):r.status===429?uiText('uiLiedjes.evenWachtenProbeerHetZo'):uiText('uiLiedjes.voorstellenLukteNietControleerJe');
      submit.disabled=false;return;
    }
    d.close();
    nav('/overleg/onderwerpen?onderwerp='+r.j.id);
  };
  await load();
}
