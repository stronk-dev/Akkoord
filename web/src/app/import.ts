import { $, esc, app, on } from './core.ts';
import { bindLookup } from './lookup.ts';
import { decodeInto, fileBytes } from './recdecode.ts';
import { ChordEstimator } from '../music/estimate.ts';
import { SR } from '../music/segment.ts';
import { recordingDraft } from '../song/recording.ts';
import { combine, checkSize, readImport } from '../song/import.ts';
import { parseSong } from '../song/parse.ts';

interface Target {
  body: string;
  destination: string;
}
interface Options {
  current?: Target;
  search?: boolean;
  destination: string;
  apply: (body: string, merge: boolean) => Promise<void>;
}

// Keep the entire preview outside the autosaving editor until confirmed.
export function importDialog(opts: Options, dropped?: File, pasted = '') {
  if (document.getElementById('songImport')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'songImport';
  dialog.setAttribute('aria-labelledby', 'imTitle');
  const who = app.me;
  const current = opts.current && parseSong(opts.current.body);
  dialog.innerHTML = `<div class="imWrap">
    <div class="row"><h2 id="imTitle">Liedje importeren</h2><span class="sp"></span><button id="imClose" aria-label="Sluiten">×</button></div>
    <div id="imStart">
      <div id="imTabs" role="group" aria-label="Bron">
        ${who ? '<button data-tab="Lookup">Zoeken</button>' : ''}
        <button data-tab="Text">Tekst</button>
        <button data-tab="Audio">Audio</button>
      </div>
      <form id="imLookup" hidden><fieldset>
        <div class="row">
          <label>Artiest<input name="artist" value="${esc(current?.meta.artist)}" required maxlength="160" autocomplete="off"></label>
          <label>Titel<input name="title" value="${esc(current?.meta.title)}" required maxlength="160" autocomplete="off"></label>
        </div>
        <span class="small">Zoeken deelt artiest en titel met LRCLIB. Kies een versie om de tekst op te halen.</span>
        <button class="pri" id="imFind">Zoeken op LRCLIB</button>
        <span role="status" class="small"></span>
        <div id="imHits"></div>
      </fieldset></form>
      <div id="imAudio" hidden>
        <b>Akkoorden uit een opname</b>
        <span class="small">Kies een lokaal audiobestand van maximaal 15 minuten en 100 MB. De audio blijft op je apparaat. Je krijgt een nieuw blad met geschatte majeur- en mineurakkoorden.</span>
        <input aria-label="Opname kiezen" type="file" id="imRecording" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg">
        <span class="small">Ook zangtekst nodig? Importeer eerst tekst met tijdcodes en kies in het voorbeeld dezelfde opname.</span>
      </div>
      <div id="imText">
      <label id="imDrop">Sleep een bestand hierheen of kies een bestand
        <input id="imFile" type="file" accept=".txt,.lrc,.json,.cho,.chopro,.chordpro,.crd,.pro">
        <span class="small">Tekst, LRC met tijdcodes, LRCLIB-JSON of ChordPro</span>
      </label>
      <label for="imRaw">Of plak de tekst</label>
      <textarea id="imRaw" spellcheck="false" placeholder="Plak hier je liedtekst of een compleet blad…" autofocus></textarea>
      <button id="imShow" class="pri">Voorbeeld bekijken</button>
      </div>
    </div>
    <div id="imReview" hidden>
      <div class="row"><b id="imStats"></b><span class="sp"></span><button class="sm" id="imBack">Andere bron</button></div>
      <label for="imMode">Opslaan als</label>
      <select id="imMode">${current ? `<option value="merge">Toevoegen aan ${esc(current.title)}</option>` : ''}
        <option value="new">Nieuw liedje</option></select>
      <span class="small" id="imHint"></span>
      <div id="imExtra" hidden>
        <label for="imMatch">Akkoorden schatten met dezelfde opname</label>
        <input id="imMatch" type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg">
        <span class="small">Optioneel · de audio blijft op dit apparaat. Maakt een apart voorstel op basis van de oorspronkelijke tekst.</span>
      </div>
      <label for="imBody">Voorbeeld · pas gerust aan</label>
      <textarea id="imBody" wrap="off" spellcheck="false"></textarea>
      <button id="imSave" class="pri">Bewaren</button>
    </div>
    <div id="imProgress" role="status" hidden></div>
    <div id="imError" role="alert"></div>
    <span class="small" id="imWhere">Het voorbeeld blijft op dit apparaat. Gebruik alleen tekst die je mag delen.</span>
  </div>`;
  document.body.append(dialog);
  const el = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#im'+key)!;
  const input = el<HTMLTextAreaElement>('Raw'), output = el<HTMLTextAreaElement>('Body');
  const mode = el<HTMLSelectElement>('Mode'), save = el<HTMLButtonElement>('Save');
  const message = (e: unknown) => { el('Error').textContent = e instanceof Error ? e.message : 'Importeren lukte niet.' };
  const cancel = () => { if (!save.disabled) dialog.close() };
  dialog.oncancel = e => { if (save.disabled) e.preventDefault() };
  const lookup = el<HTMLFormElement>('Lookup');
  const stop = who ? bindLookup(lookup,who,source=>preview(source)) : undefined;
  dialog.onclose = () => { stop?.(); dialog.remove() };
  const tab = (id: string) => {
    stop?.();
    el('Error').textContent='';
    for (const section of ['Text','Audio','Lookup']) el(section).hidden=id!==section;
    el('Tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===id)));
    if (id==='Lookup') lookup.querySelector<HTMLInputElement>(current?.meta.artist?'[name=title]':'[name=artist]')!.focus();
    if (id==='Text') input.focus();
  };
  el('Tabs').querySelectorAll('button').forEach(b=>b.onclick=()=>tab(b.dataset.tab!));
  el('Close').onclick = cancel;
  el('Back').onclick = () => {
    el('Start').hidden = false; el('Review').hidden = true; el('Error').textContent = '';
    el('Where').textContent = 'Het voorbeeld blijft op dit apparaat. Gebruik alleen tekst die je mag delen.';
  };
  function preview(source: string, name = '', audio = false) {
    el('Error').textContent = '';
    try {
      stop?.();
      const data = readImport(source,name);
      if (audio) data.format='Audio';
      mode.querySelector('[value=audio]')?.remove();
      let merged = '', why = '';
      if (opts.current && !audio) {
        try { merged = combine(opts.current.body, data) }
        catch (e) { why = (e as Error).message }
        mode.options[0].disabled = !merged;
      }
      if (opts.current && audio) mode.options[0].disabled=true;
      const drafts = { merge: merged, new: data.body, audio:'' };
      const differs = (a: string,b: string) => {
        const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
        const x = normalize(a), y = normalize(b);
        return !x.includes(y) && !y.includes(x);
      };
      if (current && merged && (differs(current.artist,data.artist) ||
          (data.title !== 'Nieuw liedje' && differs(current.title,data.title)))) {
        why = 'De titel of artiest wijkt af. Controleer het liedje voordat je samenvoegt.';
      }
      mode.value = merged && !why ? 'merge' : 'new';
      let previous = mode.value as keyof typeof drafts;
      const paint = () => {
        const merge = mode.value === 'merge';
        const destination = merge ? opts.current!.destination : opts.destination;
        output.value = drafts[mode.value as keyof typeof drafts];
        el('Stats').textContent = [data.format, data.title, data.artist, data.cues.length ? data.cues.length+' regels' : ''].filter(Boolean).join(' · ');
        el('Hint').textContent = merge ? why + ' Verdeling en akkoordposities zijn schattingen. Controleer herhalingen en de timing.' : why;
        const estimated = audio || mode.value==='audio';
        if (estimated) el('Hint').textContent='Geschatte majeur- en mineurakkoorden. Controleer de wissels en de timing op gehoor.';
        el('Extra').hidden=merge || estimated || !!drafts.audio || data.cues[0]?.at===undefined;
        el('Where').textContent = 'Bestemming · '+destination+'. Gebruik alleen tekst die je hiervoor mag gebruiken.';
        save.textContent = merge ? 'Nieuwe versie bewaren' : 'Nieuw liedje bewaren';
        output.scrollTop = 0;
      };
      mode.onchange = () => {
        drafts[previous] = output.value;
        previous = mode.value as keyof typeof drafts;
        paint();
      };
      el<HTMLInputElement>('Match').onchange = e=>analyze(e.target as HTMLInputElement,(changes,seconds,name)=>{
        drafts.audio=recordingDraft(changes,seconds,name,data);
        drafts[previous]=output.value;
        mode.add(new Option('Nieuw liedje met geschatte akkoorden','audio'));
        previous='audio'; mode.value='audio'; paint();
      });
      el('Start').hidden = true; el('Review').hidden = false; paint();
      dialog.scrollTop=0;
    } catch (e) { message(e) }
  }
  async function analyze(field: HTMLInputElement, done: (changes: ReturnType<ChordEstimator['finish']>, seconds: number, name: string)=>void) {
    const file=field.files?.[0];
    field.value='';
    if (!file) return;
    if (file.size>100*1024*1024) { message(new Error('Kies een opname van maximaal 100 MB.')); return }
    const progress=el('Progress');
    const estimator=new ChordEstimator();
    const cancelled=()=>!dialog.open;
    const tooLong=()=>estimator.samples>SR*900;
    const panel=el(el('Start').hidden?'Review':'Start');
    panel.hidden=true;
    progress.hidden=false;
    progress.textContent='Opname lezen…';
    el('Error').textContent='';
    try {
      await decodeInto(fileBytes(file),estimator,f=>progress.textContent='Akkoorden schatten · '+Math.round(100*f)+'%',()=>cancelled() || tooLong());
    } catch {
      if (!cancelled()) message(new Error(tooLong() ? 'Kies een opname van maximaal 15 minuten.' :
        'Kan deze opname niet lezen. Probeer WAV of MP3.'));
      return;
    } finally { progress.hidden=true; panel.hidden=false }
    if (!cancelled()) {
      try { done(estimator.finish(),estimator.samples/SR,file.name) }
      catch (e) { message(e) }
    }
  }
  el<HTMLInputElement>('Recording').onchange=e=>analyze(e.target as HTMLInputElement,(changes,seconds,name)=>{
    preview(recordingDraft(changes,seconds,name),'',true);
  });
  save.onclick = async () => {
    if (save.disabled) return;
    try {
      checkSize(output.value);
      save.disabled = true; mode.disabled = true; el<HTMLButtonElement>('Back').disabled = true;
      await opts.apply(output.value,mode.value==='merge');
      dialog.close();
    } catch (e) { message(e) }
    finally { save.disabled = false; mode.disabled = false; el<HTMLButtonElement>('Back').disabled = false }
  };
  const choose = async (file?: File) => {
    if (!file) return;
    tab('Text');
    if (file.size>1024*1024) { message(new Error('Bestand te groot (maximaal 1 MB).')); return }
    try { input.value = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); preview(input.value,file.name) }
    catch { message(new Error('Gebruik een UTF-8-tekstbestand.')) }
  };
  el<HTMLInputElement>('File').onchange = e => {
    const field = e.target as HTMLInputElement;
    choose(field.files?.[0]); field.value = '';
  };
  dialog.ondragover = e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() };
  dialog.ondrop = e => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    if (!el('Start').hidden) choose(e.dataTransfer.files[0]);
  };
  el('Show').onclick = () => preview(input.value);
  dialog.showModal();
  tab(opts.search && who ? 'Lookup' : 'Text');
  if (dropped) choose(dropped);
  if (pasted) { input.value = pasted; preview(pasted) }
}

export function bindImport(open: (existing: boolean, file?: File, pasted?: string, search?: boolean) => void) {
  const update=()=>{ $('sLookup').hidden=!app.me };
  update();
  on('me',()=>{ update(); document.querySelector<HTMLDialogElement>('#songImport')?.close() });
  $('sLookup').onclick = () => open(false,undefined,undefined,true);
  $('sImport').onclick = () => open(false);
  $('vSongs').addEventListener('dragover', e => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  $('vSongs').addEventListener('drop', e => {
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
