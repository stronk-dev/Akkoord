// Forms around the plain-text song. Only the editor owns the actual edit.
import { esc, overlay } from './core.ts';
import { readMeta, writeMeta, metaKeys, type MetaKey, type SongMeta } from './songmeta.ts';
import { mergeRows, mergeText } from './songmerge.ts';

const labels: Record<MetaKey,string> = {
  title:'Titel', artist:'Artiest', key:'Toonsoort', capo:'Capo',
  tempo:'Tempo', time:'Maat', duration:'Duur', tuning:'Stemming',
};
export function metadataPanel(text:string, parts: readonly string[], apply:(s:string)=>boolean) {
  const d=document.createElement('dialog'), original=readMeta(text,parts);
  d.id='edData';
  d.innerHTML=`<form>
    <div class="metaFields">${metaKeys.map(k=>`<label>${labels[k]}<input name="${k}" value="${esc(original[k])}"></label>`).join('')}</div>
    <p class="small">Toonsoort verandert alleen de vermelding bovenaan. Gebruik −½ of +½ op het blad om de akkoorden te veranderen.</p>
    <h3>Links</h3><div class="metaLinks"></div><button type="button" data-add>+ Link</button>
    <p role="alert"></p><div class="row"><button class="pri">Bewaren</button><button type="button" data-cancel>Annuleren</button></div>
  </form>`;
  const form=d.querySelector('form')!;
  const links=d.querySelector('.metaLinks')!;
  const add=({url='',label=''}={})=>{
    const row=document.createElement('div');
    row.innerHTML=`<label>Adres<input name="url" inputmode="url" placeholder="https://…" value="${esc(url)}"></label>
      <label>Label<input name="label" maxlength="40" value="${esc(label)}"></label>
      <button type="button" aria-label="Link weghalen">×</button>`;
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
  const panel=overlay({root:d,kind:'panel',title:'Gegevens',dirty:()=>next()!==text});
  d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>void panel.dismiss();
  d.onclose=()=>d.remove();
  form.onsubmit=e=>{
    e.preventDefault();
    const value=next();
    if(value===text||apply(value))d.close();
    else d.querySelector('[role=alert]')!.textContent='Het liedje is intussen veranderd. Open Gegevens opnieuw om de nieuwste tekst te bewerken.';
  };
}

export function songHelp() {
  const d=document.createElement('dialog');
  d.id='edGuide';
  d.innerHTML=`<div class="ovBody"><p>Begin met Gegevens of typ zelf <code>Titel: …</code> en <code>Artiest: …</code>.</p>
    <h3>Secties</h3><p>Zet <code>[Refrein]</code> op een eigen regel. Tik op de kop om een sectie te verplaatsen of te dupliceren. Versleep de kop of gebruik Alt+↑/↓ om de sectie eerder of later te laten beginnen.</p>
    <h3>Akkoorden</h3><p>Zet akkoorden op een eigen regel, precies boven de lettergreep. Het streepje eronder wijst die aan. Typ een akkoord en kies met Tab. Tik erop voor de greep of zet <code>F  133211</code> bovenaan het liedje.</p>
    <p>Schuif een akkoord met Alt+←/→ of sleep het op het blad. Met Volgen aan schuiven akkoorden mee als je de tekst eronder aanpast.</p>
    <h3>Maten</h3><p>Typ <code>|</code>, <code>||</code>, <code>|:</code> of <code>:|</code>. Versleep een streep of gebruik Alt+←/→ voor een hele tel en Alt+Shift+←/→ voor één letter. De akkoorden blijven staan.</p>
    <p><code>| HIT . . STOP |</code> betekent samen aanslaan op tel één en stoppen op tel vier. PUSH valt net vóór de tel. N.C. betekent geen akkoord, TACET is stil en FERMATE is aanhouden.</p>
    <h3>Notities</h3><p>Typ <code>&gt; allemaal stil</code> op een eigen regel voor de hele band.</p>
    <h3>Kanttekeningen</h3><p>Typ <code>&gt;&gt; fuzz aan</code> direct onder een sectiekop of regel voor een aanwijzing in de kantlijn.</p>
    <h3>Partijen</h3><p>Kies Partijen of typ <code>Bas:</code> of <code>Drums:</code> op een eigen regel boven een partij. Sluit af met een lege regel. Je kunt ook tabregels gebruiken, zoals <code>e|--3--</code>.</p>
    <p>Geef de partij een naam met <code>Bas: Riff A</code>. Zet de muziek eronder. Hergebruik de riff later met <code>Bas: Riff A x2</code> voor twee keer.</p>
    <p class="small">Gebruik Tab op een akkoord, sectie of veld voor meer opties en Esc om te sluiten. Ctrl+Z maakt een bewerking ongedaan.</p></div>`;
  overlay({kind:'panel',root:d,title:'Zo schrijf je een liedje',focusHeading:true});
  d.onclose=()=>d.remove();
}

export function chooseLines(root:HTMLElement,mine:string,theirs:string,save:(body:string)=>void) {
  const rows=mergeRows(mine,theirs), picks=new Map<number,'mine'|'theirs'>();
  const option=(i:number,side:'mine'|'theirs',s?:string)=>`<label><input type="radio" name="row${i}" data-line="${i}" value="${side}">
    ${side==='mine'?'Ik':'Zij'} <code>${s===undefined?'<i>Regel weglaten</i>':s===''?'<i>Lege regel</i>':esc(s)}</code></label>`;
  root.innerHTML=rows.map(({same,mine,theirs},i)=>same?'':`<fieldset><legend>Regel ${i+1}</legend>${option(i,'mine',mine)}${option(i,'theirs',theirs)}</fieldset>`).join('')+
    '<button class="pri" data-save-lines disabled>Samengevoegde versie bewaren</button>';
  const button=root.querySelector('button')!;
  root.onchange=e=>{
    const input=e.target as HTMLInputElement;
    picks.set(Number(input.dataset.line),input.value==='mine'?'mine':'theirs');
    button.disabled=mergeText(rows,picks)===null;
  };
  button.onclick=()=>{const result=mergeText(rows,picks);if(result!==null)save(result)};
  root.querySelector('input')?.focus();
}
