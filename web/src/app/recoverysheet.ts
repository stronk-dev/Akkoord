import { t as uiText, fmtDate, lang } from './i18n.ts';
// Beheer → Bewaken → Back-up, the recovery sheet (E20, recovery.go, DESIGN §9
// "The recovery sheet"). The key files outside the database come as one
// bundle; the admin prints the sheet (A4) or saves the file, then types the
// sheet's check code back. Until then the backup does not count in Basis;
// after it the server never shows that key's sheet again. States: not yet
// kept, backup.key changed since the last sheet, kept (with when and who),
// the sheet refused once confirmed elsewhere, a mistyped check code.
import { icon } from './icons.ts';

export interface RecoveryStatus { key_id?:string; served_at?:number; confirmed_at?:number; by?:string; changed?:boolean; files:string[] }
export interface Sheet { key_id:string; created:number; files:string[]; code:string; check:string; armor:string; public_url?:string }
// Pure: no page state, so the unit test renders it in every language.
const esc=(v:string)=>v.replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);

const day=(s:number)=>fmtDate(s,{day:'numeric',month:'long',year:'numeric'});
// What each key file does, in the admin's words.
const fileLine=(n:string)=>n==='backup.key'?uiText('recsheet.fileBackup'):n==='provider.key'?uiText('recsheet.fileProvider')
  :n==='media/.urlkey'?uiText('recsheet.fileMedia'):n.startsWith('storage/s3/')?uiText(n.endsWith('config.json')?'recsheet.fileS3Config':'recsheet.fileS3Key')
  :n==='storage/config.json'?uiText('recsheet.fileStorageConfig'):uiText('recsheet.fileStorageKey');
// The printed sheet names each storage folder once (settings and keys), so
// two stores (the machine's and S3's, DESIGN §9) still fit one A4 page; the
// file lists every name.
const sheetFiles=(files:string[])=>{
  const out:string[]=[], seen=new Set<string>();
  for(const n of files){
    const dir=n.startsWith('storage/s3/')?'storage/s3/':n.startsWith('storage/')?'storage/':'';
    if(!dir){ out.push(`<li><code>${esc(n)}</code> · ${fileLine(n)}</li>`); continue }
    if(seen.has(dir)) continue;
    seen.add(dir);
    out.push(`<li><code>${dir}</code> · ${uiText(dir==='storage/s3/'?'recsheet.dirS3':'recsheet.dirStorage')}</li>`);
  }
  return out.join('');
};

const strip=(ok:boolean, word:string, last:string)=>
  `<div class="admstrip" data-state="${ok?'ok':'warn'}" data-recovery-strip><span class="admstripword">${ok?icon('check'):icon('warn')} ${word}</span><span class="admstriplast">${last}</span></div>`;

/** The recovery part of the Back-up card. */
export function recoveryPart(r:RecoveryStatus):string {
  if(r.confirmed_at)return `<div data-recovery data-recovery-state="kept"><h4>${uiText('recsheet.h')}</h4>
    ${strip(true,uiText('recsheet.kept'),uiText('recsheet.keptWhen',{date:day(r.confirmed_at),name:esc(r.by||'')}))}
    <p class="small">${uiText('recsheet.keptNote')}</p>
    <p class="small" data-recovery-lost>${uiText('recsheet.lost')}<br><code class="admpath">akkoord admin backup recovery -data &lt;${uiText('recsheet.argDb')}&gt; -o ${uiText('recsheet.fileName')}.txt</code></p></div>`;
  return `<div data-recovery data-recovery-state="${r.changed?'changed':'open'}"><h4>${uiText('recsheet.h')}</h4>
    ${strip(false,r.changed?uiText('recsheet.changed'):uiText('recsheet.open'),uiText('recsheet.openWhy'))}
    <p class="small">${r.changed?uiText('recsheet.changedNote'):uiText('recsheet.intro')}</p>
    <div class="admrow"><button type="button" class="primary" data-recovery-print>${icon('printer')} ${uiText('recsheet.print')}</button>
      <button type="button" data-recovery-save>${icon('download')} ${uiText('recsheet.save')}</button></div>
    <p class="small">${uiText('recsheet.guard')}</p>
    <form class="admrow" data-recovery-form novalidate>
      <label class="grow field"><span class="small">${uiText('recsheet.checkLabel')}</span>
        <input name="check" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC-123" maxlength="12" aria-describedby="recCheckHint"></label>
      <button data-recovery-confirm>${uiText('recsheet.confirm')}</button>
    </form>
    <p class="small" id="recCheckHint">${uiText('recsheet.checkHint')}</p>
    <p class="small" data-recovery-error role="alert" hidden></p></div>`;
}

// The restore lines (OPR-1): the real restore puts the backup into the
// server's own place, never the drill's -to. First the browser page
// /herstel on the new server, then the command line with -in-place, then
// the same in Docker (its fixed entrypoint needs --entrypoint, and the
// folders as the container sees them). The drill comes last.
export function restoreLines(code:string) {
  const folder=`<${uiText('recsheet.argFolder')}>`;
  return {
    cli:`akkoord admin backup restore -dir ${folder} -code "${code}" -in-place -data <${uiText('recsheet.argDb')}>`,
    docker:`docker compose run --rm --entrypoint akkoord akkoord admin backup restore -dir /backup -code "${code}" -in-place -data /data/akkoord.db -recordings /recordings -media /media`,
    drill:`-to <${uiText('recsheet.argNew')}>`,
  };
}

/** The sheet as it prints: one A4 page in the admin's language. */
export function sheetHtml(s:Sheet, origin:string):string {
  origin=s.public_url||origin;
  const groups=s.code.split('-'), half=Math.ceil(groups.length/2);
  const r=restoreLines(s.code);
  return `<article class="recsheet" lang="${lang()==='xx'?'en':lang()}" data-recovery-sheet>
    <header><h1>${uiText('recsheet.title')}</h1><p>${esc(origin)} · ${uiText('recsheet.made',{date:day(s.created)})} · ${uiText('recsheet.fingerprint')} <code>${esc(s.key_id)}</code></p></header>
    <p>${uiText('recsheet.sheetIntro')}</p>
    <h2>${uiText('recsheet.codeH')}</h2>
    <p class="reccode" translate="no" data-recovery-code>${groups.slice(0,half).join(' ')}<br>${groups.slice(half).join(' ')}</p>
    <p class="recsmall">${uiText('recsheet.codeNote')}</p>
    <h2>${uiText('recsheet.filesH')}</h2>
    <ul>${sheetFiles(s.files)}</ul>
    <p class="recsmall">${uiText('recsheet.filesNote')}</p>
    <h2>${uiText('recsheet.restoreH')}</h2>
    <ol><li>${uiText('recsheet.step1')}</li>
      <li data-recovery-way="herstel">${uiText('recsheet.step2',{url:`<code>${esc(origin)}/herstel</code>`})}</li>
      <li data-recovery-way="cli">${uiText('recsheet.step3')}<br><code class="recline">${esc(r.cli)}</code><br>${uiText('recsheet.stepDocker')}<br><code class="recline">${esc(r.docker)}</code></li></ol>
    <p class="recsmall" data-recovery-way="drill">${uiText('recsheet.drill',{to:`<code>${esc(r.drill)}</code>`})}</p>
    <p class="reccheck">${uiText('recsheet.checkOnSheet')} <b data-recovery-check translate="no">${esc(s.check)}</b></p>
    <p class="recsmall">${uiText('recsheet.guard')}</p>
  </article>`;
}

/** The file: the same words, then the bundle between armour lines. */
export function fileText(s:Sheet, origin:string):string {
  origin=s.public_url||origin;
  const r=restoreLines(s.code), strip=(h:string)=>h.replace(/<[^>]+>/g,'');
  return [uiText('recsheet.title'), `${origin} · ${uiText('recsheet.made',{date:day(s.created)})} · ${uiText('recsheet.fingerprint')} ${s.key_id}`, '',
    uiText('recsheet.fileIntro'), '', `${uiText('recsheet.codeH')}: ${s.code}`, `${uiText('recsheet.checkOnSheet')} ${s.check}`, '',
    `${uiText('recsheet.restoreH')}:`, `1. ${strip(uiText('recsheet.step1'))}`, `2. ${strip(uiText('recsheet.step2',{url:origin+'/herstel'}))}`,
    `3. ${strip(uiText('recsheet.step3'))}`, `   ${r.cli}`, `   ${strip(uiText('recsheet.stepDocker'))}`, `   ${r.docker}`,
    `   ${strip(uiText('recsheet.fileKey'))}`, '', strip(uiText('recsheet.drill',{to:r.drill})), '',
    ...s.files.map(n=>`${n}: ${fileLine(n)}`), '', s.armor].join('\n');
}

