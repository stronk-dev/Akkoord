// Private until Nu spelen. Search terms, the highlighted row, pending
// choice and the import preview never enter the shared session or history.
import { formDialog, api, esc, modal, owner, toast } from './core.ts';
import { importDialog } from './import.ts';
import { icon } from './icons.ts';

export interface RequestSong {id:number;title:string;artist:string;key?:string}
interface Actions {
  valid:()=>boolean;
  prepare:(song:RequestSong)=>void;
  call:(id:number)=>Promise<boolean>;
}
const normalize=(s:string)=>s.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim();

function importRequest(title:string,a:Actions){
  const who=owner();
  importDialog({
    title, search:true, destination:'De band · daarna op het podium',saveLabel:'Opslaan in band en spelen',
    async apply(body){
      if(!who||owner()!==who)throw new Error('Je aanmelding is veranderd.');
      const dialog=document.querySelector<HTMLDialogElement>('#songImport');
      const r=await api<{id:number;existing?:number}>('POST','/api/songs',{body,if_new:true});
      if(!dialog?.open||owner()!==who)return;
      const duplicate=r.status===409&&r.j?.existing;
      if(duplicate){
        const use=await modal({title:'Dit liedje staat al in Liedjes',note:'Titel en artiest komen overeen. Speel het bestaande blad of pas je voorbeeld aan.',ok:'Bestaand blad spelen',cancel:'Voorbeeld aanpassen'});
        if(!use)throw new Error('Je voorbeeld is bewaard. Controleer de titel en artiest.');
      }else if(!r.ok){
        throw new Error(r.status===400?'Geef het liedje een titel.':'Opslaan mislukt. Je voorbeeld blijft hier staan.');
      }else dispatchEvent(new Event('akkoord:songs'));
      if(!dialog.open||owner()!==who)return;
      dialog.close();
      if(!a.valid()||!await a.call(duplicate||r.j.id)){
        toast('Het liedje staat in Liedjes. De band is niet verplaatst.');
      }
    },
  });
}

export async function pickRequest(a:Actions,ready?:RequestSong){
  if(!a.valid()||document.getElementById('tussendoor'))return;
  const { dialog, show: showForm } = formDialog('panel');
  dialog.id='tussendoor';
  dialog.setAttribute('aria-labelledby','tdTitle');
  dialog.innerHTML=`<header><h2 id="tdTitle">Tussendoor</h2>
    <button data-close aria-label="Sluiten">${icon('x')}</button></header>
    <p class="small">Alleen jij ziet deze keuze. De band gaat mee bij Nu spelen.</p>
    <input autofocus type="search" maxlength="160" placeholder="Titel of artiest" aria-label="Zoek in Liedjes">
    <div class="td-list" aria-label="Liedjes"><p>Laden…</p></div>
    <button class="td-import">${icon('plus')} Liedje importeren</button>
    <footer><strong aria-live="polite"></strong><div><button data-ready>Zet klaar</button>
    <button class="pri" data-call>${icon('play')} Nu spelen</button></div></footer>`;
  document.body.append(dialog);
  const el=<T extends HTMLElement=HTMLButtonElement>(s:string)=>dialog.querySelector<T>(s)!;
  const list=el<HTMLElement>('.td-list'), search=el<HTMLInputElement>('input');
  let songs:RequestSong[]=[], choice:RequestSong|undefined, loaded=false;
  function select(song?:RequestSong){
    choice=song;
    for(const row of list.querySelectorAll('button'))row.setAttribute('aria-pressed',String(Number(row.dataset.id)===song?.id));
    el('strong').textContent=song?.title||'Kies een liedje';
    el('[data-ready]').disabled=el('[data-call]').disabled=!song;
  }
  function draw(){
    const words=normalize(search.value).split(/\s+/);
    const results=songs.filter(x=>{
      const key=normalize(x.title+' '+x.artist);
      return words.every(w=>key.includes(w));
    });
    list.innerHTML=results.map(x=>`<button data-id="${x.id}"><span>${esc(x.title||'Naamloos')}<small>${esc(x.artist)}</small></span>${x.key?`<small>${esc(x.key)}</small>`:''}</button>`).join('')||
      `<p>${loaded?'Geen liedje gevonden. Importeer een blad of maak een akkoordenschema.':'Liedjes laden lukt niet.'}</p>`;
    select(results.find(x=>x.id===choice?.id)??results[0]);
    list.scrollTop=0;
  }
  dialog.onclose=()=>dialog.remove();
  el('[data-close]').onclick=()=>dialog.close();
  list.onclick=e=>{
    const row=(e.target as Element).closest<HTMLElement>('[data-id]');
    if(row)select(songs.find(x=>x.id===Number(row.dataset.id)));
  };
  search.oninput=draw;
  search.onkeydown=e=>{
    if(e.key==='ArrowDown'){e.preventDefault();list.querySelector('button')?.focus()}
  };
  el('[data-ready]').onclick=()=>{
    if(!choice||!a.valid())return;
    dialog.close();a.prepare(choice);
  };
  el('[data-call]').onclick=()=>{
    if(!choice||!a.valid())return;
    dialog.close();void a.call(choice.id);
  };
  el('.td-import').onclick=()=>{
    if(!a.valid())return;
    dialog.close();importRequest(search.value.trim(),a);
  };
  select(ready);
  showForm({head:dialog.querySelector<HTMLElement>('header')!});
  const r=await api<RequestSong[]>('GET','/api/songs',undefined,true);
  if(!dialog.open)return;
  if(!a.valid()){dialog.close();return}
  loaded=r.ok;
  if(r.ok)songs=(r.j??[]).sort((a,b)=>a.title.localeCompare(b.title,'nl'));
  draw();
}
