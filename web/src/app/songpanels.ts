import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Forms around the plain-text song. Only the editor owns the actual edit.
import { esc, overlay } from './core.ts';
import { readMeta, writeMeta, metaKeys, type MetaKey, type SongMeta } from './songmeta.ts';
import { mergeRows, mergeText } from './songmerge.ts';

const labels: Record<MetaKey,string> = uiTable(() => ({
  title:uiText('firstbook.title'), artist:uiText('firstbook.artist'), key:uiText('chart.key'), capo:'Capo',
  tempo:'Tempo', time:uiText('uiLiedjes.maatsoort'), duration:uiText('setlist.duration'), tuning:uiText('uiLiedjes.tuning'),
}));
export function metadataPanel(text:string, parts: readonly string[], apply:(s:string)=>boolean) {
  const d=document.createElement('dialog'), original=readMeta(text,parts);
  d.id='edData';
  d.innerHTML=`<form>
    <div class="metaFields">${metaKeys.map(k=>`<label>${labels[k]}<input name="${k}" value="${esc(original[k])}"></label>`).join('')}</div>
    <p class="small">${uiText('uiLiedjes.toonsoortVerandertAlleenDeVermelding')}</p>
    <h3>${uiText('uiLiedjes.links')}</h3><div class="metaLinks"></div><button type="button" data-add>${uiText('uiLiedjes.link')}</button>
    <p role="alert"></p><div class="row"><button class="pri">${uiText('firstcard.save')}</button><button type="button" data-cancel>${uiText('firstsub.cancel')}</button></div>
  </form>`;
  const form=d.querySelector('form')!;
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
  const panel=overlay({root:d,kind:'panel',title: uiText('uiLiedjes.gegevens'),dirty:()=>next()!==text});
  d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>void panel.dismiss();
  d.onclose=()=>d.remove();
  form.onsubmit=e=>{
    e.preventDefault();
    const value=next();
    if(value===text||apply(value))d.close();
    else d.querySelector('[role=alert]')!.textContent=uiText('uiLiedjes.hetLiedjeIsIntussenVeranderd');
  };
}

export function songHelp() {
  const d=document.createElement('dialog');
  d.id='edGuide';
  d.innerHTML=`<div class="ovBody"><p>${uiText('uiLiedjes.beginMetGegevensOfTyp')} <code>${uiText('uiLiedjes.titel')}</code> ${uiText('uiOpnames.en')} <code>${uiText('uiLiedjes.artiest')}</code>.</p>
    <h3>${uiText('uiLiedjes.secties')}</h3><p>${uiText('uiLiedjes.zet')} <code>[Refrein]</code> ${uiText('uiLiedjes.opEenEigenRegelTik')}</p>
    <h3>${uiText('cover.chords')}</h3><p>${uiText('uiLiedjes.zetAkkoordenOpEenEigen')} <code>${uiText('uiLiedjes.f133211')}</code> ${uiText('uiLiedjes.bovenaanHetLiedje')}</p>
    <p>${uiText('uiLiedjes.schuifEenAkkoordMetAlt')}</p>
    <h3>${uiText('uiLiedjes.maten')}</h3><p>${uiText('uiLiedjes.typ')} <code>|</code>, <code>||</code>, <code>|:</code> of <code>:|</code>${uiText('uiLiedjes.versleepEenStreepOfGebruik')}</p>
    <p><code>| HIT . . STOP |</code> ${uiText('uiLiedjes.betekentSamenAanslaanOpTel')}</p>
    <h3>${uiText('uiAgenda.notities')}</h3><p>${uiText('uiLiedjes.typ')} <code>&gt; allemaal stil</code> ${uiText('uiLiedjes.opEenEigenRegelVoor')}</p>
    <h3>${uiText('uiLiedjes.kanttekeningen')}</h3><p>${uiText('uiLiedjes.typ')} <code>&gt;&gt; fuzz aan</code> ${uiText('uiLiedjes.directOnderEenSectiekopOf')}</p>
    <h3>${uiText('uiLiedjes.partijen2')}</h3><p>${uiText('uiLiedjes.kiesPartijenOfTyp')} <code>${uiText('uiLiedjes.bas')}</code> of <code>${uiText('uiLiedjes.drums')}</code> ${uiText('uiLiedjes.opEenEigenRegelBoven')} <code>e|--3--</code>.</p>
    <p>${uiText('uiLiedjes.geefDePartijEenNaam')} <code>${uiText('uiLiedjes.basRiffA')}</code>${uiText('uiLiedjes.zetDeMuziekEronderHergebruik')} <code>${uiText('uiLiedjes.basRiffAX2')}</code> ${uiText('uiLiedjes.voorTweeKeer')}</p>
    <p class="small">${uiText('uiLiedjes.gebruikTabOpEenAkkoord')}</p></div>`;
  overlay({kind:'panel',root:d,title:uiText('uiLiedjes.zoSchrijfJeEenLiedje'),focusHeading:true});
  d.onclose=()=>d.remove();
}

export function chooseLines(root:HTMLElement,mine:string,theirs:string,save:(body:string)=>void) {
  const rows=mergeRows(mine,theirs), picks=new Map<number,'mine'|'theirs'>();
  const option=(i:number,side:'mine'|'theirs',s?:string)=>`<label><input type="radio" name="row${i}" data-line="${i}" value="${side}">
    ${side==='mine'?uiText('rail.ik'):'Zij'} <code>${s===undefined?`<i>${uiText('uiLiedjes.regelWeglaten')}</i>`:s===''?`<i>${uiText('uiLiedjes.legeRegel')}</i>`:esc(s)}</code></label>`;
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
