import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Forms around the plain-text song. Only the editor owns the actual edit.
import { esc, overlay } from './core.ts';
import { readMeta, writeMeta, metaKeys, type MetaKey, type SongMeta } from './songmeta.ts';
import { mergeRows, mergeText } from './songmerge.ts';

const labels: Record<MetaKey,string> = uiTable(() => ({
  title:uiText('firstbook.title'), artist:uiText('firstbook.artist'), key:uiText('chart.key'), capo:'Capo',
  tempo:'Tempo', time:uiText('uiLiedjes.maatsoort'), duration:uiText('setlist.duration'), tuning:uiText('uiLiedjes.tuning'),
}));
export interface Attribution { work:string; makers:string }
export function metadataPanel(text:string, parts: readonly string[], apply:(s:string,attribution?:Attribution)=>boolean|Promise<boolean>, song?:Attribution) {
  const d=document.createElement('dialog'), original=readMeta(text,parts);
  d.id='edData';
  d.innerHTML=`<form class="ovBody" id="edDataFields">
    <div class="metaFields">${metaKeys.map(k=>`<label>${labels[k]}<input name="${k}" value="${esc(original[k])}"></label>`).join('')}</div>
    <p class="small">${uiText('uiLiedjes.toonsoortVerandertAlleenDeVermelding')}</p>
    ${song?`<div class="metaFields"><label>${uiText('songWork.question')}<select name="work">
      <option value="">${uiText('songWork.unknown')}</option><option value="own">${uiText('uiOpnames.eigenWerk')}</option>
      <option value="cover">${uiText('publish.coverSong')}</option></select></label>
      <label data-makers><span></span><input name="makers" maxlength="200" value="${esc(song.makers)}"></label></div>`:''}
    <h3>${uiText('uiLiedjes.links')}</h3><div class="metaLinks"></div><button type="button" data-add>${uiText('uiLiedjes.link')}</button>
    <p role="alert"></p>
  </form>
  <div class="ovFoot row"><button class="pri" form="edDataFields">${uiText('firstcard.save')}</button><button type="button" data-cancel>${uiText('firstsub.cancel')}</button></div>`;
  const form=d.querySelector('form')!;
  const work=form.querySelector<HTMLSelectElement>('[name=work]'), makers=form.querySelector<HTMLInputElement>('[name=makers]');
  if(work&&makers&&song){
    const show=()=>{
      const label=form.querySelector<HTMLElement>('[data-makers]')!;
      label.hidden=!work.value;
      label.querySelector('span')!.textContent=work.value==='cover'?uiText('songWork.original'):uiText('songWork.writers');
    };
    work.value=song.work;
    work.onchange=show;
    show();
  }
  const attribution=()=>{
    if(!work||!makers||!song)return;
    const names=work.value?makers.value.trim():'';
    if(work.value!==song.work||names!==song.makers)return {work:work.value,makers:names};
  };
  const links=d.querySelector('.metaLinks')!;
  const add=({url='',label=''}={})=>{
    const row=document.createElement('div');
    row.innerHTML=`<label>${uiText('uiLiedjes.adres')}<input name="url" inputmode="url" placeholder="https://…" value="${esc(url)}"></label>
      <label>${uiText('uiOpnames.label')}<input name="label" maxlength="40" value="${esc(label)}"></label>
      <button type="button" aria-label="${uiAttribute('uiLiedjes.linkWeghalen')}">×</button>`;
    links.append(row);
    row.querySelector('button')!.onclick=()=>{row.remove(); d.querySelector<HTMLButtonElement>('[data-add]')!.focus()};
    return row.querySelector('input')!;
  };
  original.links.forEach(add);
  if(!original.links.length)add();
  d.querySelector<HTMLButtonElement>('[data-add]')!.onclick=()=>add().focus();
  const next=()=>{
    const fd=new FormData(form), labels=fd.getAll('label');
    const data={...original} as SongMeta;
    for(const k of metaKeys)data[k]=String(fd.get(k));
    data.links=fd.getAll('url').map((url,i)=>({url:String(url),label:String(labels[i])}));
    return writeMeta(text,data,parts);
  };
  const panel=overlay({root:d,kind:'panel',title: uiText('uiLiedjes.gegevens'),dirty:()=>next()!==text||!!attribution()});
  d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>void panel.dismiss();
  d.onclose=()=>d.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    const save=d.querySelector<HTMLButtonElement>('.pri')!;
    if(save.disabled)return;
    const value=next(), a=attribution();
    save.disabled=true;
    const result=value===text&&!a||apply(value,a);
    const ok=typeof result==='boolean'?result:await result;
    save.disabled=false;
    if(ok)d.close();
    else d.querySelector('[role=alert]')!.textContent=uiText('uiLiedjes.hetLiedjeIsIntussenVeranderd');
  };
}

export function songHelp() {
  const d=document.createElement('dialog');
  d.id='edGuide';
  const desk = !!document.getElementById('edTab')?.offsetWidth;
  const insert = (label:string) => desk ? '+ ' + label : uiText('uiAgenda.invoegen') + ' → ' + label;
  const more = `… (${uiText('firstday.more')}) → `;
  const follow = desk ? uiText('editorBar.follow') + ' · ' : more;
  const data = desk ? uiText('editorBar.field') : more + uiText('uiLiedjes.gegevens');
  d.innerHTML=`<div class="ovBody">
    <pre data-writing-example><code>${esc(uiText('writing.example'))}</code></pre>
    <p>${esc(uiText('writing.read'))}</p>
    <p>${esc(uiText('writing.tab'))}</p>
    <p><strong>${esc(follow + uiText('uiLiedjes.volgen'))}</strong><br>${esc(uiText('writing.follow'))}</p>
    <p>${esc(uiText('writing.header',{data}))}</p>
    <h3>${uiText('uiLiedjes.secties')}</h3>
    <p>${esc(uiText('writing.sections',{section:insert(uiText('uiLiedjes.sectie'))}))}</p>
    <h3>${uiText('cover.chords')}</h3>
    <p>${esc(uiText('writing.chords'))}</p>
    <p>${esc(uiText('writing.grip'))} <code>F  133211</code></p>
    <h3>${uiText('uiLiedjes.maten')}</h3>
    <p><code>| &nbsp; || &nbsp; |: &nbsp; :|</code> ${esc(uiText('writing.bars'))}</p>
    <p><code>| HIT . . STOP |</code> ${esc(uiText('writing.hits'))}</p>
    <h3>${uiText('writing.notesH')}</h3>
    <p>${esc(uiText('writing.note',{note:insert(uiText('uiLiedjes.notitie'))}))}</p>
    <h3>${esc(uiText('writing.cuesH'))}</h3>
    <p>${esc(uiText('writing.cues',{note:insert(uiText('uiLiedjes.notitie'))}))}</p>
    <pre><code>${esc(uiText('writing.cuesExample'))}</code></pre>
    <p>${esc(uiText('writing.cuesRead'))}</p>
    <h3>${uiText('uiLiedjes.kanttekeningen')}</h3>
    <p>${esc(uiText('writing.margin'))}</p>
    <h3>${uiText('uiLiedjes.partijen2')}</h3>
    <p>${esc(uiText('writing.parts',{tab:insert(uiText('uiLiedjes.tab'))}))}</p>
    <p>${esc(uiText('writing.riff'))}</p>
    <p class="small">${esc(uiText('writing.keyboard'))}</p></div>`;
  overlay({kind:'panel',root:d,title:uiText('uiLiedjes.zoSchrijfJeEenLiedje'),focusHeading:true});
  d.onclose=()=>d.remove();
}

export function chooseLines(root:HTMLElement,mine:string,theirs:string,save:(body:string)=>void) {
  const rows=mergeRows(mine,theirs), picks=new Map<number,'mine'|'theirs'>();
  const option=(i:number,side:'mine'|'theirs',s?:string)=>`<label><input type="radio" name="row${i}" data-line="${i}" value="${side}">
    ${side==='mine'?uiText('rail.ik'):uiText('songs.they')} <code>${s===undefined?`<i>${uiText('uiLiedjes.regelWeglaten')}</i>`:s===''?`<i>${uiText('uiLiedjes.legeRegel')}</i>`:esc(s)}</code></label>`;
  root.innerHTML=rows.map(({same,mine,theirs},i)=>same?'':`<fieldset><legend>${uiText('align.line')} ${i+1}</legend>${option(i,'mine',mine)}${option(i,'theirs',theirs)}</fieldset>`).join('')+
    `<button class="pri" data-save-lines disabled>${uiText('uiLiedjes.samengevoegdeVersieBewaren')}</button>`;
  const button=root.querySelector('button')!;
  root.onchange=e=>{
    const input=e.target as HTMLInputElement;
    picks.set(Number(input.dataset.line),input.value==='mine'?'mine':'theirs');
    button.disabled=mergeText(rows,picks)===null;
  };
  button.onclick=()=>{const result=mergeText(rows,picks);if(result!==null)save(result)};
  root.querySelector('input')?.focus();
}
