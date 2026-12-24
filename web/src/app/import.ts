import { MISMATCH, UNCHECKABLE } from '../song/plausible.ts';
import { t as uiText, tn, uiAttribute } from './i18n.ts';
import {t} from './i18n.ts';
import { localPreview, previewFrom, stopPreview } from './preview.ts';
import { $, esc, app, on, overlay } from './core.ts';
import { openBulkImport } from './bulkimport.ts';
import { collecties } from './grepen.ts';
import { instOf, instrument } from '../music/instrument.ts';
import { parseChord } from '../song/chord.ts';
import { renamedPicks, sectionChords, resolve, type Grip } from '../song/resolve.ts';
import {linkFields,progressionBody} from './songfind.ts';
import {keyCheck,matchText,partLabel,placeProgression} from '../song/progression.ts';
import {plausibility,songFlats,transposeChart} from '../song/plausible.ts';
import {silentCover} from '../song/cover.ts';
import {type Selection} from '../song/discovery.ts';
import {draftSources} from './bronnen.ts';
import {applySource,type Change} from '../song/slots.ts';
import { bindLookup, type ChartChoice } from './lookup.ts';
import { decodeInto, fileBytes } from './recdecode.ts';
import { ChordEstimator, type Hints } from '../music/estimate.ts';
import { SR } from '../music/segment.ts';
import { chartDraft, closestChart, loopDraft, type Chart } from '../song/schemes.ts';
import { recordingDraft } from '../song/recording.ts';
import { editDraft } from '../song/draft.ts';
import { coverSummary, reviewAudio, reviewPlacements } from './importreview.ts';
import { arrange } from './arrange.ts';
import { checkSize, UNTITLED_IMPORT, readImport, savedVocals, timingDraft, vocalNames } from '../song/import.ts';
import { arranged, fmtClock, parseClock, parseSong } from '../song/parse.ts';
import { respace } from '../song/respace.ts';
import { sectionsOf } from '../song/realign.ts';
import { drawImportSheet, textareaHost, IMPORT_SHEET_CSS } from './importsheet.ts';

interface Target {
  body: string;
  picks: Grip[];
  destination: string;
}
interface Options {
  title?:string;
  saveLabel?:string;
  attach?:(url:string)=>void;
  linksOnly?:boolean;
  karaoke?:string;
  current?: Target;
  search?: boolean;
  // A complete artist and title from the list's explicit search action.
  cover?: {artist:string;title:string};
  destination: string;
  apply: (body: string, merge: boolean, cover:boolean) => Promise<void>;
}

// Keep the entire preview outside the autosaving editor until confirmed.
export function importDialog(opts: Options, dropped?: File, pasted = '') {
  if (document.getElementById('songImport')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'songImport';
  dialog.setAttribute('aria-labelledby', 'imTitle');
  const who = app.me;
  const current = opts.current && parseSong(opts.current.body);
  const ctx={current,attach:opts.attach,linksOnly:opts.linksOnly,karaoke:opts.karaoke};
  const findTitle=opts.linksOnly?uiText('uiLiedjes.afspeellinkZoeken'):current?uiText('uiLiedjes.tekstOfAkkoordenZoeken2'):uiText('songs.lookup');
  dialog.innerHTML = `<div class="imHead"><button id="imBack" class="sm" hidden>${uiText('venue.back')}</button><h2 id="imTitle">${uiText('uiLiedjes.waarVandaan')}</h2><button id="imClose" aria-label="${uiAttribute('firstcard.close')}">×</button></div>
    <div class="imWrap ovBody">
    <div id="imStart"><b id="imTask"></b>
      <button id="imReflow" hidden>${uiText('uiLiedjes.bestaandeTekstOpnieuwIndelen')}</button>
      <div id="imTabs" role="group" aria-label="${uiAttribute('uiLiedjes.bron')}">
        ${who ? `<button data-tab="Lookup">${uiText('search.label')}</button>` : ''}
        <button data-tab="Text">${uiText('songs.textTab')}</button>
        <button data-tab="Audio">${uiText('uiLiedjes.audioAkkoorden')}</button>
      </div>
      <section id="imFindView" hidden>
      <form id="imLookup"><fieldset>
        <div class="row">
          <label>${uiText('firstbook.artist')}<input name="artist" value="${esc(current?.meta.artist??opts.cover?.artist)}" maxlength="160" autocomplete="off"></label>
          <label>${uiText('firstbook.title')}<input name="title" value="${esc(current?.meta.title??opts.cover?.title??opts.title)}" required maxlength="160" autocomplete="off"></label>
        </div>
        <div class="imActions"><button class="pri" id="imFind">${opts.linksOnly?uiText('uiLiedjes.linksZoeken'):current?uiText('uiLiedjes.opnamesZoeken'):t('cover.search')}</button>
          <button type="button" id="imChordFind" data-tip="${uiAttribute('uiLiedjes.zoekZonderExterneDiensten')}">${uiText('uiLiedjes.alleenLokaal')}</button></div>
        <span class="small">${navigator.onLine?
          (opts.linksOnly?uiText('importer.mbSearch'):t('cover.notice'))+' '+t('cover.local'):
          uiText('uiLiedjes.offlinePlakTekstOfKies')}</span>
        <div id="imNotice" class="small"></div>
        <span role="status" class="small"></span>
        <div id="imHits"></div>
        <div id="imChordHits" aria-live="polite"></div>
      </fieldset></form>
      ${who||ctx.attach?linkFields(ctx):''}
      <button type="button" id="imNoLyrics" class="sm">${uiText('uiLiedjes.zelfEenSchemaMaken')}</button>
      </section>
      <div id="imAudio" hidden>
        <b>${uiText('uiLiedjes.akkoordenUitEenOpname')}</b>
        <span class="small">${uiText('uiLiedjes.kiesEenLokaalAudiobestandVan')}</span>
        <input aria-label="${uiAttribute('uiLiedjes.opnameKiezen')}" type="file" id="imRecording" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg">
        <span class="small">${uiText('uiLiedjes.ookZangtekstNodigImporteerEerst')}</span>
      </div>
      <div id="imText">
      <label id="imDrop">Sleep een bestand hierheen of kies een bestand
        <input id="imFile" type="file" accept=".txt,.lrc,.json,.cho,.chopro,.chordpro,.crd,.pro">
        <span class="small">${uiText('uiLiedjes.tekstLRCMetTijdcodesLRCLIB')}</span>
      </label>
      <label for="imRaw">${uiText('copy.pasteText')}</label>
      <textarea id="imRaw" spellcheck="false" placeholder="${uiAttribute('uiLiedjes.plakHierJeLiedtekstOf')}" autofocus></textarea>
      <button id="imShow" class="pri">${uiText('uiLiedjes.voorbeeldBekijken')}</button>
      </div>
    </div>
    <div id="imReview" hidden>
      <b id="imStats"></b>
      <div class="imOptions">
      <div id="imParts" hidden>
        <label id="imVocals"><input type="checkbox" id="imWords" checked> <span id="imLyricSource"></span></label>
        <span id="imMissing" class="small"></span>
      </div>
      <label id="imModeLabel" for="imMode">${uiText('uiLiedjes.watWilJeOvernemen')}</label>
      <select id="imMode">${current ? `<option value="merge">${uiText('uiLiedjes.toevoegenAan')} ${esc(current.title)}</option>` : ''}
        <option value="new">${uiText('uiLiedjes.nieuwLiedje')}</option></select>
      <span class="small" id="imHint"></span>
      <section id="imChoices" hidden></section>
      <details id="imChanges" style="overflow-wrap:anywhere"><summary></summary><div class="small" style="white-space:pre-line"></div></details>
      <div id="imLayout" hidden></div>
      <div id="imScheme" hidden>
        <div id="imSource" hidden>
          <div class="small" id="imChartInfo"></div>
          <div class="row">
            <label id="imShiftLabel">${uiText('uiLiedjes.verschuivingS')} <input type="number" id="imShift" value="0" min="-60" max="60" step="0.25" style="width:82px"></label>
            <label><input id="imClean" type="checkbox" checked> ${uiText('uiLiedjes.korteWisselsWeglaten')}</label>
            <button id="imRecalc" class="sm">${uiText('uiLiedjes.opnieuwPlaatsen')}</button>
          </div>
          <span class="small">${uiText('uiLiedjes.bewerkteMIDISchatting')} <a href="https://huggingface.co/datasets/ohollo/lmd_chords" target="_blank" rel="noreferrer">${uiText('uiLiedjes.oliverHollowayLMD')}</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a></span>
        </div>
        <details id="imLoop">
          <summary>${uiText('uiLiedjes.loopSchemaZelfEenAkkoordschema')}</summary>
          <div class="small">${uiText('uiLiedjes.maakEenApartVoorstelHet')}</div>
          <div id="imCollections" hidden>
            <label>${uiText('uiLiedjes.uitCollectie2')} <select id="imCollection" style="max-width:100%"></select></label>
            <button type="button" class="sm" id="imUseVerse">${uiText('uiLiedjes.vulSchemaIn')}</button>
            <button type="button" class="sm" id="imUseHook">${uiText('uiLiedjes.vulRefreinIn')}</button>
          </div>
          <div class="row">
            <label>${uiText('uiLiedjes.schema')} <input id="imVerse" maxlength="160" placeholder="Am F C G" style="width:145px"></label>
            <label id="imHookLabel">${uiText('landing.chorus')} <input id="imHook" maxlength="160" placeholder="${uiAttribute('uiLiedjes.alsSchema')}" style="width:145px"></label>
            <label id="imCountLabel">${uiText('uiLiedjes.perRegel')} <select id="imCount"><option>1</option><option selected>2</option><option>4</option></select></label>
            <button id="imLoopApply" class="sm">${uiText('uiLiedjes.schemaPlaatsen')}</button>
          </div>
        </details>
      </div>
      <div id="imExtra" hidden>
        <details><summary>${uiText('uiLiedjes.audioAkkoordenSchatten')}</summary>
        <input id="imMatch" aria-label="${uiAttribute('uiLiedjes.opnameVoorAkkoordenschatting')}" type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg">
        <span class="small">${uiText('uiLiedjes.optioneelDeAudioBlijftOp')}</span></details>
      </div>
      <div id="imListen" hidden>
        <div id="imPlayer" data-lv-scope></div>
        <div class="row"><button id="imSeek" class="sm">${uiText('uiLiedjes.vanafDezeSectie')}</button></div><div id="imWeak" class="small"></div>
      </div>
      <details id="imCheck" hidden></details>
      <details id="imTools"><summary>${uiText('uiLiedjes.splitsenEnAkkoordenVerschuiven')}</summary>
        <span class="small">${uiText('uiLiedjes.zetDeCursorOpEen')}</span>
        <div class="row"><button class="sm" data-edit="left" aria-label="${uiAttribute('uiLiedjes.akkoordNaarLinks')}">←</button><button class="sm" data-edit="right" aria-label="${uiAttribute('uiLiedjes.akkoordNaarRechts')}">→</button>
        <label><input id="imRepeat" type="checkbox"> ${uiText('uiLiedjes.ookIdentiekeRegels')}</label></div>
        <div class="row"><button class="sm" data-edit="split">${uiText('uiLiedjes.hierSplitsen')}</button><button class="sm" data-edit="join">${uiText('uiLiedjes.bijVorigeVoegen')}</button>
        <button class="sm" id="imUndo" disabled>${uiText('uiAgenda.ongedaanMaken')}</button></div>
      </details>
      </div>
      <div class="imTextReview">
      <div id="imSheet" hidden></div>
      <label id="imBodyLabel" for="imBody">${uiText('uiLiedjes.voorbeeldPasGerustAan')}</label>
      <div id="imTimes" role="region" aria-label="${uiAttribute('uiLiedjes.nieuweRegeltijden')}" tabindex="0" hidden></div>
      <textarea id="imBody" wrap="off" spellcheck="false"></textarea>
      </div>
      <button id="imSave" class="pri">${uiText('firstcard.save')}</button>
    </div>
    <div id="imProgress" role="status" hidden></div>
    <div id="imError" role="alert"></div>
    <span class="small" id="imWhere">${uiText('uiLiedjes.hetVoorbeeldBlijftOpDit')}</span>
  </div>`;
  document.body.append(dialog);
  const el = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#im'+key)!;
  const input = el<HTMLTextAreaElement>('Raw'), output = el<HTMLTextAreaElement>('Body');
  const mode = el<HTMLSelectElement>('Mode'), save = el<HTMLButtonElement>('Save');
  const message = (e: unknown) => { el('Error').textContent = e instanceof Error ? e.message : uiText('uiLiedjes.importerenLukteNiet') };
  const undo=el<HTMLButtonElement>('Undo');
  const history:{body:string; caret:number; restore?:()=>void}[]=[];
  const clearUndo=()=>{ history.length=0; undo.disabled=true };
  let reviewTimer:number|undefined;
  // Chords over lyrics with guessed placements marked; a click opens Uitlijnen (importsheet.ts).
  if (!document.getElementById('imSheetCss')) document.head.insertAdjacentHTML('beforeend',`<style id="imSheetCss">${IMPORT_SHEET_CSS}</style>`);
  let guessed:string[]=[], untimedMerge=false;
  // A chart joined to words without word times: every chord on those words is spread (song/spread.ts), so every line is a guess.
  const sheetHost=textareaHost(output,()=>mode.value==='merge'&&untimedMerge?sectionsOf(output.value).flatMap(s=>s.pairs.map(p=>p.lyric)):guessed);
  const refreshReview=()=>{
    clearTimeout(reviewTimer);
    const linksOnly=mode.value==='supplement';
    el('Changes').hidden=linksOnly;
    if(linksOnly){el('Sheet').hidden=true;return}
    drawImportSheet(el('Sheet'),sheetHost);
    const next = parseSong(output.value);
    const order = arranged(next).map(s => s.name || uiText('uiLiedjes.zonderNaam'));
    const lines = next.sections.flatMap(s => s.lines);
    const timed = next.sections.filter(s => s.at !== undefined).length;
    const vocals = lines.filter(l => l.kind==='pair' || l.kind==='lyric').length;
    if(cover)el('Stats').textContent=coverSummary(next.title,next.artist,vocals,next.chords.length,extras());
    const notes = [
      `${uiText('uiLiedjes.volgorde2')} ` + (order.join(' → ') || uiText('uiLiedjes.geenSecties')),
      [tn('importer.timedSections',timed), next.meta['line times'] && uiText('importer.lineTimes'), next.meta['word times'] && uiText('importer.wordTimes')].filter(Boolean).join(' · ')
    ];
    const updating = updates();
    let loose: string[] = [];
    if (updating && current && opts.current) {
      const was = opts.current.picks;
      const picks = renamedPicks(current,next,was);
      const changes = new Set<string>(), inherited = new Set<string>();
      const active = picks.filter(g => instOf(g) === instrument().id);
      const used = new Set<Grip>();
      for (const section of next.sections) for (const sym of sectionChords(section)) {
        const g = resolve(sym,section.name,active,next).grip;
        if (!g || !active.includes(g)) continue;
        used.add(g);
        if (g.s && g.s !== section.name) inherited.add(uiText('importer.inheritedFrom',{chord:sym,section:section.name,from:g.s}));
      }
      picks.forEach((g,i) => { if (g.s !== was[i].s) changes.add(was[i].s+' → '+g.s) });
      loose = active.filter(g => !used.has(g)).map(g => g.s ? uiText('importer.chordIn',{chord:g.n,section:g.s}) : g.n);
      notes.unshift(`${uiText('uiLiedjes.bestaandBlad')} `+used.size+` ${uiText('uiLiedjes.gekozenGrepenInGebruikVoor')}`);
      if (changes.size) notes.push(`${uiText('uiLiedjes.grepenVerhuizenMee')} `+[...changes].join(', '));
      if (inherited.size) notes.push(uiText('importer.inherited',{list:[...inherited].join(', ')}));
      if (loose.length) notes.push(`${uiText('uiLiedjes.bewaardMaarNietGebruikt')} `+loose.join(', '));
      if (current.meta['word times'] && !next.meta['word times']) notes.push(uiText('importer.oldWordTimes'));
      if (current.meta['line times'] && !next.meta['line times']) notes.push(uiText('importer.oldLineTimes'));
    } else if (current) notes.push(uiText('uiLiedjes.nieuwBladHetVorigeBlad'));
    const details=el<HTMLDetailsElement>('Changes');
    const count=(n:number,single:string,multiple:string)=>n+' '+(n===1?single:multiple);
    details.querySelector('summary')!.textContent=[tn('importer.parts',order.length),tn('importer.vocalLines',vocals),
      tn('importer.chords',next.chords.length),loose.length?count(loose.length,uiText('uiLiedjes.ongebruikteGreep'),uiText('uiLiedjes.ongebruikteGrepen')):''].filter(Boolean).join(' · ');
    details.querySelector('div')!.textContent=notes.join('\n');
    const check=el<HTMLDetailsElement>('Check');
    if (mode.value!=='merge' && !mode.value.startsWith('chart') && mode.value!=='loop' && el('Listen').hidden) { check.hidden=true;return }
    reviewPlacements(check,output,el<HTMLDetailsElement>('Tools'),el('Listen').hidden?undefined:seek);
  };
  function setDraft(body:string,caret:number) {
    output.value=body; refreshReview(); output.focus(); output.setSelectionRange(caret,caret);
    el('Error').textContent='';
  }
  function edit(op:Parameters<typeof editDraft>[2]) {
    if (output.readOnly) return;
    try {
      const result=editDraft(output.value,output.selectionStart,op,el<HTMLInputElement>('Repeat').checked);
      history.push({body:output.value,caret:output.selectionStart});
      if (history.length>30) history.shift();
      undo.disabled=false;
      setDraft(result.body,result.caret);
      if (result.count>1) el('Error').textContent=tn('importer.linesChanged',result.count);
    } catch (e) { message(e) }
  }
  undo.onclick=()=>{
    const last=history.pop();
    if (last) { last.restore?.(); setDraft(last.body,last.caret) }
    undo.disabled=!history.length;
  };
  output.oninput=()=>{
    clearUndo();
    clearTimeout(reviewTimer);
    reviewTimer=window.setTimeout(refreshReview,220);
  };
  output.onkeydown=e=>{
    if (!output.readOnly && e.altKey && (e.key==='ArrowLeft'||e.key==='ArrowRight')) {
      e.preventDefault(); e.stopPropagation(); edit(e.key==='ArrowLeft'?'left':'right');
    }
  };
  el('Tools').querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(b=>b.onclick=()=>edit(b.dataset.edit as Parameters<typeof editDraft>[2]));
  // A generated suggestion alone isn't an edit. Once a musician types,
  // alignments and further mode changes must not discard that work silently.
  let previewEdited=false;
  output.addEventListener('input',()=>{previewEdited=true});
  const lookup = el<HTMLFormElement>('Lookup');
  const stop = who||ctx.attach ? bindLookup(lookup,who,(source,charts,chosen,selection)=>preview(source,'',false,false,charts,chosen,selection),current?.meta.duration,ctx) : undefined;
  let extras=():Change[]=>[];
  let cover=false;
  const updates=()=>['merge','timing','duration','supplement','extend'].includes(mode.value);
  const savedParts=current?vocalNames(current):[];
  if (current && arranged(current).some(s=>savedParts.includes(s.name) && s.lines.some(l=>l.kind==='pair'||l.kind==='lyric'))) {
    el('Reflow').hidden=false;
    el('Reflow').onclick=()=>preview('','',false,true);
  }
  const player=el('Player');
  let audioURL='';
  function release() {
    stopPreview(player);
    if (audioURL) URL.revokeObjectURL(audioURL);
    player.replaceChildren(); audioURL='';
    el('Listen').hidden=true;
  }
  dialog.onclose = () => { clearTimeout(reviewTimer); stop?.(); release(); dialog.remove() };
  const seek=(at:number)=>{
    previewFrom(player,at);
  };
  el('Seek').onclick=()=>{
    const times=[...output.value.slice(0,output.selectionStart).matchAll(/^\[[^\]\n]*?@(\d+:\d+(?:\.\d+)?)/gm)];
    seek(parseClock(times.at(-1)?.[1]||'0')||0);
  };
  const tab = (id: string) => {
    stop?.();
    el('Error').textContent='';
    for (const section of ['Text','Audio']) el(section).hidden=id!==section;
    el('FindView').hidden=id!=='Lookup';
    lookup.hidden=!who||id!=='Lookup';
    el('Task').textContent=id==='Lookup'?findTitle:uiText('uiLiedjes.liedjeImporteren');
    el('Tabs').hidden=!!opts.linksOnly;
    el('NoLyrics').hidden=!!opts.linksOnly;
    if(opts.linksOnly)el('Reflow').hidden=true;
    el('Tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===id)));
    if(opts.linksOnly&&!who)document.getElementById('lpUrl')?.focus();
    else if (id==='Lookup') lookup.querySelector<HTMLInputElement>(current?.meta.artist?'[name=title]':'[name=artist]')!.focus();
    if (id==='Text') input.focus();
  };
  el('Tabs').querySelectorAll('button').forEach(b=>b.onclick=()=>tab(b.dataset.tab!));

  let returnTo:HTMLElement|null=null;
  el('Back').onclick = () => void page.dismiss(()=>{
    release(); previewEdited=false; clearUndo();
    el('Back').hidden=true; el('Title').textContent=uiText('uiLiedjes.waarVandaan');
    el(uiText('learn.begin')).hidden = false; el('Review').hidden = true; el('Error').textContent = '';
    dialog.querySelector('.imWrap')!.scrollTop=0; returnTo?.focus();
    el('Where').textContent = uiText('uiLiedjes.hetVoorbeeldBlijftOpDit');
  });
  function preview(source: string, name = '', audio = false, local = false, charts:Chart[]=[], chosen?:ChartChoice, selection?:Selection) {
    el('Error').textContent = '';
    try {
      returnTo=document.activeElement instanceof HTMLElement ? document.activeElement : null;
      stop?.();
      extras=draftSources(el('Choices'),{current,hit:selection?.hit,found:selection?.found,artist:selection?.hit.artist||'',title:selection?.hit.title||''});
      const data = local ? savedVocals(opts.current!.body) : readImport(source,name);
      cover=!!selection&&!opts.current;
      el('Review').classList.toggle('imCover',cover);
      el('Parts').hidden=!cover;
      const words=el<HTMLInputElement>('Words');
      words.checked=true;
      el('Vocals').hidden=!data.cues.length;
      el('LyricSource').textContent=t(data.cues.some(c=>c.at!==undefined)?'cover.timed':'cover.lyrics');
      el('ModeLabel').textContent=cover?t('cover.chords'):uiText('uiLiedjes.watWilJeOvernemen');
      mode.querySelector('option[value=new]')!.textContent=cover?t('cover.silent'):uiText('uiLiedjes.nieuwLiedje');
      if (audio) data.format='Audio';
      guessed=data.format==='Akkoord' ? respace(source).doubt : [];
      untimedMerge=!data.cues.some(c=>(c.words?.length??0)>1);
      output.readOnly=false;
      el('Tools').hidden=false;
      el('Extra').querySelector('details')!.open=false;
      mode.querySelectorAll('[data-scheme]').forEach(o=>o.remove());
      mode.querySelector('[value=audio]')?.remove();
      mode.querySelector('[value=timing]')?.remove();
      const timing=opts.current && !local && !audio ? timingDraft(opts.current.body,data) : undefined;
      mode.querySelector('[value=duration]')?.remove();
      const addDuration = data.metadataOnly && data.duration && current && !('duration' in current.meta) &&
        current.title.trim().toLowerCase()===data.title.toLowerCase() &&
        (!data.artist || !current.artist || current.artist.trim().toLowerCase()===data.artist.toLowerCase());
      if (addDuration) mode.add(new Option(`${uiText('uiLiedjes.alleenDuurInvullenBij')} `+current!.title,'duration'));
      const hasWords=!!timing && /^Word times:/m.test(timing);
      if (timing) mode.add(new Option(hasWords?uiText('uiLiedjes.regelEnWoordtijdenOvernemen'):uiText('uiLiedjes.alleenRegeltijdenOvernemen'),'timing'));
      const drafts:Record<string,string> = { merge:'', new:data.body, audio:'', timing:timing||'',
        duration:addDuration ? 'Duration: '+data.duration+'\n'+opts.current!.body : '' };
      const schemeOption=(name:string,key:string)=>{
        const option=new Option(name,key);
        option.dataset.scheme='1';mode.add(option);
      };
      const supplement=!!opts.current && !!selection && !!el('Choices').querySelector('input');
      if(supplement){
        drafts.supplement=opts.current!.body;
        schemeOption(uiText('uiLiedjes.alleenDeGekozenLinksToevoegen'),'supplement');
      }
      const found=selection?.progressions.find(p=>progressionBody(p));
      // Checked against the open song's key and chords; a chart that fits after a shift comes transposed.
      const fit=found&&plausibility(found,opts.current?.body||'');
      const progression=found&&fit&&(fit.verdict==='getransponeerd'||(fit.verdict==='twijfelachtig'&&fit.lean))?transposeChart(found,fit.shift,songFlats(opts.current?.body||'')):found;
      const misfit=fit?.verdict===MISMATCH;
      let placement='';
      if(progression&&fit)try{
        // Chords over the matching sections' lines, never a block at the end (progression.ts).
        const place=(original:string)=>placeProgression(original,progression);
        const fresh=place(data.metadataOnly?data.body.replace(/\[Spel\]\s*$/,''):data.body);
        drafts.catalogue=fresh.body;
        schemeOption((misfit?`${uiText('uiLiedjes.pastNiet2')} `:`${uiText('uiLiedjes.nieuwMetAkkoorden')} `)+progression.source,'catalogue');
        const m=matchText(fit.match?{...progression,match:fit.match}:progression),k=keyCheck(progression,opts.current?.body||'',selection!.progressions);
        placement=[m.label+', '+m.how+'.',progression.source==='Chordonomicon'?uiText('uiLiedjes.doorGebruikersGemaaktNietOfficieel2'):'',
          fit.verdict===UNCHECKABLE?k.warn||(k.key?`${uiText('uiLiedjes.schemaIn')} `+k.key+' (geschat).':''):fit.text,fit.structure].filter(Boolean).join(' ');
        if(opts.current && current && !current.chords.length){
          const into=place(opts.current.body);
          drafts.extend=into.body;
          schemeOption((misfit?`${uiText('uiLiedjes.pastNiet2')} `:'')+uiText('importer.chordsInto',{title:current.title||uiText('uiLiedjes.ditLiedje'),source:progression.source}),'extend');
          placement+=' '+into.plan.map(r=>r.section+(r.part?' ← '+partLabel(r.part):'')+(r.action==='over'?' ('+tn('importer.lines',r.lines)+')':r.action==='none'?` ${uiText('uiLiedjes.geenDeel')}`:'')).join(', ')+'.';
        }
      }catch{ /* A bad catalogue chart must never block the import. */ }
      const proposals=new Map<string,{chart:Chart; mismatch:boolean; timed:boolean; shift:number; clean:boolean}>();
      const best=chosen?charts[0]:closestChart(charts,data.duration);
      for (const [i,chart] of charts.entries()) {
        try {
          const key='chart'+i, suggestion=chartDraft(data,chart);
          drafts[key]=suggestion.body;
          proposals.set(key,{chart,mismatch:suggestion.mismatch,timed:suggestion.timed,shift:0,clean:true});
          const label=chart.title+' · '+fmtClock(chart.centiseconds/100);
          schemeOption((suggestion.mismatch?`${uiText('uiLiedjes.afwijkendeDuur')} `:`${uiText('uiLiedjes.nieuwMetAkkoorden')} `)+label,key);
        } catch { /* A bad catalog entry must never block the lyric import. */ }
      }
      el<HTMLInputElement>('Verse').value=el<HTMLInputElement>('Hook').value='';
      const select = el<HTMLSelectElement>('Collection');
      select.replaceChildren();
      for (const c of collecties()) {
        const names = c.chords.filter(g => instOf(g) === instrument().id && parseChord(g.n || '')).map(g=>g.n);
        if (!names.length || names.length > 32 || names.join(' ').length > 160) continue;
        select.add(new Option((c.name || uiText('firstday.untitled'))+' · '+names.join(' '),names.join(' ')));
      }
      el('Collections').hidden = !select.options.length;
      el('UseHook').hidden = !data.cues.length;
      el('UseVerse').onclick = () => { el<HTMLInputElement>('Verse').value=select.value };
      el('UseHook').onclick = () => { el<HTMLInputElement>('Hook').value=select.value };
      el<HTMLDetailsElement>('Loop').open=false;
      el<HTMLDetailsElement>('Tools').open=false;
      el('HookLabel').hidden=el('CountLabel').hidden=!data.cues.length;
      const times=el('Times');
      times.replaceChildren();
      if (timing) {
        for (const cue of savedVocals(timing).cues) {
          const time=document.createElement('span'), words=document.createElement('span');
          time.className='small';
          time.textContent=fmtClock(cue.at!);
          words.textContent=cue.text;
          times.append(time,words);
        }
      }
      const canMerge=!!opts.current && !audio && data.cues.length>0;
      let why=opts.current && !canMerge?uiText('uiLiedjes.eenVolledigBladWordtAls'):'';
      el('Layout').replaceChildren();
      const planner=canMerge ? arrange(el('Layout'),opts.current!.body,data,output,body=>{
        clearUndo(); drafts.merge=body;
        if (mode.value==='merge') { output.value=body; save.disabled=!body; refreshReview() }
      },local) : undefined;
      if (opts.current) {
        mode.options[0].disabled=!canMerge;
        mode.options[0].textContent=(planner?.existing?`${uiText('uiLiedjes.zangtekstOpnieuwIndelenIn')} `:`${uiText('uiLiedjes.toevoegenAan')} `)+current!.title;
        if (planner?.existing) why=uiText('uiLiedjes.ditLiedjeBevatAlTekst');
      }
      const differs = (a: string,b: string) => {
        const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
        const x = normalize(a), y = normalize(b);
        return !x.includes(y) && !y.includes(x);
      };
      if (current && canMerge && (differs(current.artist,data.artist) ||
          (data.title !== UNTITLED_IMPORT && differs(current.title,data.title)))) {
        why = uiText('uiLiedjes.deTitelOfArtiestWijkt');
      }
      mode.value = canMerge && (!why || local) ? 'merge' : 'new';
      if (chosen || (!opts.current && mode.value==='new')) {
        for (const [key,p] of proposals) if (p.chart===best && !p.mismatch) mode.value=key;
      }
      if(supplement&&mode.value==='new')mode.value=timing&&!current?.meta['line times']?'timing':'supplement';
      if(drafts.catalogue&&!opts.current&&mode.value==='new'&&!misfit&&fit?.match!=='twijfel')mode.value='catalogue';
      // A chart picked for the open song goes into its own sections by default.
      if(drafts.extend&&data.metadataOnly&&mode.value==='new'&&!misfit)mode.value='extend';
      const hasChords=proposals.size||drafts.catalogue;
      el('Missing').textContent=data.cues.length?(hasChords?'':t('cover.missingChords')):t(hasChords?'cover.missingText':'cover.missingBoth');
      // A wordless chart is a separate draft, including its manual edits.
      // Switching the lyric choice must never alter another draft.
      const sheetKey=()=>!words.checked&&cover?'silent-'+mode.value:mode.value;
      let previous=sheetKey();
      const paint = () => {
        clearUndo();
        const merge = mode.value === 'merge';
        el('Layout').hidden=!merge;
        save.disabled=merge && !planner?.valid();
        const timingOnly=mode.value==='timing';
        const durationOnly=mode.value==='duration';
        const destination = updates() ? opts.current!.destination : opts.destination;
        const key=sheetKey();
        if(!(key in drafts))drafts[key]=silentCover(data,proposals.get(mode.value)?.chart,mode.value==='catalogue'?progression:undefined);
        output.value = drafts[key];
        words.disabled=['audio','loop'].includes(mode.value);
        if(cover){
          el('ModeLabel').hidden=mode.hidden=mode.options.length===1;
        }else el('ModeLabel').hidden=mode.hidden=false;
        el('Stats').textContent = [data.format, data.title, data.artist, data.cues.length ? tn('importer.lines',data.cues.length) : '',data.cues.some(c=>c.words?.length)?uiText('importer.wordTimesCap'):''].filter(Boolean).join(' · ');
        el('Hint').textContent = merge ? (planner?.existing?`${uiText('uiLiedjes.deGekozenZangregelsWordenVervangen')} `:'')+uiText('uiLiedjes.controleerDeGeschatteIndelingEn') : why;
        if (timingOnly) el('Hint').textContent=`${uiText('songs.all')} `+data.cues.length+` ${uiText('uiLiedjes.zangregelsKomenOvereenAlleenDe')}`;
        else if (timing && mode.value==='new') el('Hint').textContent+=` ${uiText('uiLiedjes.jeKuntOokAlleenDe')}`;
        if (timingOnly && current?.meta['word times'] && !hasWords)
          el('Hint').textContent+=` ${uiText('uiLiedjes.bijDeNieuweRegeltijdenVervallen')}`;
        times.hidden=!timingOnly;
        output.hidden=el('BodyLabel').hidden=timingOnly || mode.value==='supplement';
        output.readOnly=timingOnly || durationOnly;
        el('Tools').hidden=timingOnly || durationOnly;
        if (data.metadataOnly&&!cover) el('Hint').textContent=durationOnly
          ? uiText('uiLiedjes.jeBestaandeBladBlijftStaan')
          : uiText('uiLiedjes.geenZangtekstVulZelfHet');
        const p=proposals.get(mode.value);
        el('Scheme').hidden=!words.checked || audio || local || !((data.cues.length || data.metadataOnly) &&
          (mode.value==='new' || mode.value==='loop' || p));
        el('Source').hidden=!p;
        if (p) {
          el('ShiftLabel').hidden=!p.timed;
          el<HTMLInputElement>('Shift').value=String(p.shift);
          el<HTMLInputElement>('Clean').checked=p.clean;
          el('ChartInfo').textContent=uiText('importer.chartInfo',{artist:p.chart.artist,title:p.chart.title,time:fmtClock(p.chart.centiseconds/100),destination});
          el('Hint').textContent=chosen==='other' ? uiText('uiLiedjes.andereArtiestControleerDeUitvoering') :
            (p.mismatch?uiText('importer.durationOff')+' ':'')+
            (p.timed?uiText('uiLiedjes.akkoordenBijDeZangGeplaatst'):
              data.cues.length?uiText('uiLiedjes.geenTijdcodesDeWisselsZijn'):uiText('uiLiedjes.controleerDeGeschatteAkkoordenEn'));
        } else if (mode.value==='loop') el('Hint').textContent=uiText('uiLiedjes.eigenSchemaControleerDeWissels');
        else if(!cover && mode.value==='new' && proposals.size) el('Hint').textContent+=` ${uiText('uiLiedjes.kiesEenVoorstelMetAkkoorden')}`;
        if(mode.value==='supplement'){
          el('Stats').textContent=`${uiText('uiLiedjes.linksVoor')} `+current!.title;
          el('Hint').textContent=uiText('uiLiedjes.kiesHierbovenDeLinksDie');
          save.disabled=!el('Choices').querySelector(':checked');
          output.readOnly=true;el('Tools').hidden=true;
        }
        if(['catalogue','extend'].includes(mode.value))
          el('Hint').textContent=`${uiText('uiLiedjes.schemaZonderTijdcodes')} `+progression!.source+' · '+progression!.license+'. '+placement+` ${uiText('uiLiedjes.deAkkoordenStaanAanHet')}`;
        if(cover&&!words.checked){
          el('Hint').textContent=t('cover.noWords');
        }
        const estimated = audio || mode.value==='audio';
        el('Listen').hidden=!estimated || !audioURL;
        if (!estimated) stopPreview(player);
        if (estimated) el('Hint').textContent=uiText('uiLiedjes.akkoordenToonsoortEnTempoZijn');
        el('Extra').hidden=!words.checked||mode.value==='supplement' || merge || timingOnly || durationOnly || estimated || !!drafts.audio ||
          (!data.metadataOnly && !data.cues.length) || data.cues.some(c=>c.at===undefined);
        el('Where').textContent = 'Bestemming · '+destination+uiText('uiLiedjes.gebruikAlleenTekstDieJe');
        save.textContent = mode.value==='supplement' ? uiText('uiLiedjes.gekozenLinksBewaren') : updates() ? uiText('uiLiedjes.nieuweVersieBewaren') : opts.saveLabel??uiText('uiLiedjes.nieuwLiedjeBewaren');
        output.scrollTop = 0;
        refreshReview();
      };
      el('Choices').onchange=()=>{
        if(cover)refreshReview();
        if(mode.value==='supplement')save.disabled=!el('Choices').querySelector(':checked');
      };
      words.onchange = mode.onchange = () => {
        drafts[previous]=output.value;
        if(['audio','loop'].includes(mode.value))words.checked=true;
        const prior=previous;
        previous=sheetKey();
        try { paint() } catch(e) {
          previous=prior;
          words.checked=!prior.startsWith('silent-');
          mode.value=prior.replace(/^silent-/,'');
          paint(); message(e);
        }
      };
      const replaceProposal=(body:string,restore?:()=>void)=>{
        history.push({body:output.value,caret:output.selectionStart,restore});
        el<HTMLDetailsElement>('Tools').open=true;
        if (history.length>30) history.shift();
        undo.disabled=false;setDraft(body,0);
      };
      el('Recalc').onclick=()=>{
        const p=proposals.get(mode.value);
        if (!p) return;
        try {
          const shift=p.timed?el<HTMLInputElement>('Shift').valueAsNumber:0;
          if (!Number.isFinite(shift) || Math.abs(shift)>60) throw new Error(uiText('uiLiedjes.gebruikEenVerschuivingTussen60'));
          const clean=el<HTMLInputElement>('Clean').checked;
          const body=chartDraft(data,p.chart,shift,clean).body;
          const before={shift:p.shift,clean:p.clean};
          p.shift=shift;p.clean=clean;
          replaceProposal(body,()=>{
            Object.assign(p,before);
            el<HTMLInputElement>('Shift').value=String(p.shift);
            el<HTMLInputElement>('Clean').checked=p.clean;
          });
        } catch(e) {message(e)}
      };
      el('LoopApply').onclick=()=>{
        try {
          const body=loopDraft(data,el<HTMLInputElement>('Verse').value,el<HTMLInputElement>('Hook').value,+el<HTMLSelectElement>('Count').value);
          if (mode.value==='loop') { replaceProposal(body);return }
          if (!drafts.loop) schemeOption(uiText('uiLiedjes.nieuwMetEigenSchema'),'loop');
          drafts[previous]=output.value;drafts.loop=body;
          previous='loop';mode.value='loop';paint();el('Error').textContent='';
        } catch(e) {message(e)}
      };
      el<HTMLInputElement>('Match').onchange = e=>analyze(e.target as HTMLInputElement,(changes,seconds,name,hints)=>{
        drafts.audio=recordingDraft(changes,seconds,name,data,hints);
        drafts[previous]=output.value;
        mode.add(new Option(uiText('uiLiedjes.nieuwLiedjeMetGeschatteAkkoorden'),'audio'));
        previous='audio'; mode.value='audio'; paint();
      });
      el('Back').hidden=false; el('Title').textContent='Controleren';
      el(uiText('learn.begin')).hidden = true; el('Review').hidden = false; dialog.querySelector('.imWrap')!.scrollTop=0; paint();
      (mode.hidden?save:mode).focus({preventScroll:true});
      dialog.querySelector('.imWrap')!.scrollTop=0;
    } catch (e) { message(e) }
  }
  async function analyze(field: HTMLInputElement, done: (changes: ReturnType<ChordEstimator['finish']>, seconds: number, name: string, hints: Hints)=>void) {
    const file=field.files?.[0];
    field.value='';
    if (!file) return;
    if (file.size>100*1024*1024) { message(new Error(uiText('uiLiedjes.kiesEenOpnameVanMaximaal'))); return }
    const progress=el('Progress');
    const estimator=new ChordEstimator();
    const cancelled=()=>!dialog.open;
    const tooLong=()=>estimator.samples>SR*900;
    const panel=el(el(uiText('learn.begin')).hidden?'Review':uiText('learn.begin'));
    panel.hidden=true;
    progress.hidden=false;
    progress.textContent=uiText('uiLiedjes.opnameLezen');
    el('Error').textContent='';
    try {
      await decodeInto(fileBytes(file),estimator,f=>progress.textContent=`${uiText('uiLiedjes.akkoordenSchatten')} `+Math.round(100*f)+'%',()=>cancelled() || tooLong());
    } catch {
      if (!cancelled()) message(new Error(tooLong() ? uiText('uiLiedjes.kiesEenOpnameVanMaximaal2') :
        uiText('uiLiedjes.kanDezeOpnameNietLezen')));
      return;
    } finally { progress.hidden=true; panel.hidden=false }
    if (!cancelled()) {
      try {
        const changes=estimator.finish();
        release();
        audioURL=URL.createObjectURL(file);
        player.innerHTML=localPreview(audioURL,file.name,estimator.samples/SR);
        reviewAudio(el('Weak'),changes,estimator.hints,seek);
        done(changes,estimator.samples/SR,file.name,estimator.hints);
      } catch (e) { release(); message(e) }
    }
  }
  el<HTMLInputElement>('Recording').onchange=e=>analyze(e.target as HTMLInputElement,(changes,seconds,name,hints)=>{
    preview(recordingDraft(changes,seconds,name,undefined,hints),'',true);
  });
  save.onclick = async () => {
    if (save.disabled) return;
    try {
      checkSize(output.value);
      save.disabled = true; mode.disabled = true; el<HTMLButtonElement>('Back').disabled = true;
      // Only the ticked sources, each as one source line (song/slots.ts).
      const body=extras().reduce(applySource,output.value);
      checkSize(body);
      await opts.apply(body,updates(),cover);
      dialog.close();
    } catch (e) { message(e) }
    finally { save.disabled = false; mode.disabled = false; el<HTMLButtonElement>('Back').disabled = false }
  };
  const choose = async (file?: File) => {
    if (!file) return;
    tab('Text');
    if (file.size>1024*1024) { message(new Error(uiText('importer.tooBig'))); return }
    try { input.value = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); preview(input.value,file.name) }
    catch { message(new Error(uiText('uiLiedjes.gebruikEenUTF8Tekstbestand'))) }
  };
  el<HTMLInputElement>('File').onchange = e => {
    const field = e.target as HTMLInputElement;
    choose(field.files?.[0]); field.value = '';
  };
  dialog.ondragover = e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() };
  dialog.ondrop = e => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    if (!el(uiText('learn.begin')).hidden) choose(e.dataTransfer.files[0]);
  };
  el('Show').onclick = () => preview(input.value);
  const page=overlay({root:dialog,kind:'page',head:dialog.querySelector<HTMLElement>('.imHead')!,
    busy:()=>mode.disabled,dirty:()=>!el('Review').hidden&&(previewEdited||history.length>0)});
  tab(opts.linksOnly||opts.search && who ? 'Lookup' : 'Text');
  if(opts.cover && who)lookup.requestSubmit();
  if (dropped) choose(dropped);
  if (pasted) { input.value = pasted; preview(pasted) }
}

export function bindImport(open: (existing: boolean, file?: File, pasted?: string, search?: boolean) => void) {
  const update=()=>{ $('sLookup').hidden=!app.me; $('sBulk').hidden=!app.me };
  update();
  on('me',()=>{ update(); document.querySelector<HTMLDialogElement>('#songImport')?.close() });
  $('sLookup').onclick = () => open(false,undefined,undefined,true);
  $('sImport').onclick = () => open(false);
  $('vSongs').addEventListener('dragover', e => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  $('sBulk').onclick = () => openBulkImport();
  $('vSongs').addEventListener('drop', e => {
    // A folder, a zip, several files, a PDF or OnSong: Verhuizen naar Akkoord (bulkimport.ts).
    const dt = e.dataTransfer, items = dt ? [...dt.items] : [];
    if (dt && app.me && (dt.files.length > 1 || items.some(i => (i as any).webkitGetAsEntry?.()?.isDirectory) || [...dt.files].some(f => /\.(zip|pdf|onsong|backup|csv|tsv|setlist|plist)$/i.test(f.name)))) {
      e.preventDefault(); openBulkImport(dt); return;
    }
    const f = e.dataTransfer?.files[0];
    if (!f || !/\.(txt|lrc|json|cho|chopro|chordpro|crd|pro)$/i.test(f.name)) return;
    e.preventDefault();
    open(!!(e.target as HTMLElement).closest('.song'),f);
  });
  // A copied recording also works from the read-only song view.
  document.addEventListener('paste', e => {
    if (!$('vSongs').classList.contains('active') || document.querySelector('dialog[open]')) return;
    if (e.target instanceof HTMLElement && e.target !== $('src') &&
      (e.target.isContentEditable || e.target.closest('input,textarea,select'))) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!/^\s*\[\d+:\d+(?:\.\d+)?\]/m.test(text) && !(/^\s*\{/.test(text) && /"(syncedLyrics|plainLyrics)"\s*:/.test(text))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    open(true,undefined,text);
  }, true);
}
