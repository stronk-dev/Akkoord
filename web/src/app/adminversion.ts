// Beheer → Bewaken: the running version's note for the admins and the
// earlier ones, embedded in the binary (internal/version/adminnotes.md,
// served with /api/admin/health). Plain text in the admin's language,
// English and then Dutch as the fallback; markers for Actie nodig and
// Beveiliging.
import { escText as esc } from './convtext.ts';
import { t, tn, lang, locale } from './i18n.ts';

export interface AdminNote { version?:string; date?:string; action?:boolean; security?:boolean; text:Record<string,string> }
export interface VersionNotes { own:AdminNote|null; earlier:AdminNote[] }

/** The note's text in the admin's language, else English, else Dutch, with that language. */
export function noteText(n:AdminNote, want=lang()):{text:string;lang:string} {
  for (const l of [want, 'en', 'nl']) if (n.text[l]) return {text:n.text[l], lang:l};
  return {text:'', lang:'nl'};
}

/** A release date (YYYY-MM-DD) in the admin's locale; the date is fixed, not the browser's clock. */
export function noteDate(d?:string):string {
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d||'');
  if (!m) return '';
  return new Intl.DateTimeFormat(locale(), {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'})
    .format(Date.UTC(+m[1], +m[2]-1, +m[3]));
}

const markers=(n:AdminNote)=>
  (n.action?`<span class="admpill warn" data-marker="action">${esc(t('adminNote.action'))}</span>`:'')+
  (n.security?`<span class="admpill warn" data-marker="security">${esc(t('adminNote.security'))}</span>`:'');

function body(n:AdminNote) {
  const {text, lang:l}=noteText(n);
  return `<p class="admnotetext" lang="${l}">${esc(text)}</p>`;
}

/** One version's note as a list item: version, date and markers, then the text. */
export function noteItem(n:AdminNote):string {
  return `<li data-version="${esc(n.version||'')}"><div class="admnotehead"><b>${esc(n.version||'')}</b>${n.date?`<span class="small">${esc(noteDate(n.date))}</span>`:''}${markers(n)}</div>${body(n)}</li>`;
}

/** The note block below the running version: its own note (or why there is none) and the earlier ones. */
export function versionNotesHtml(notes:VersionNotes|undefined, release:boolean):string {
  if (!notes) return '';
  const own=notes.own, earlier=notes.earlier||[];
  const state=own?(own.version?'own':'unreleased'):(release?'none':'build');
  const head=own?.version
    ? `${esc(t('adminNote.title'))}${own.date?` <span class="small">· ${esc(t('adminNote.released',{date:noteDate(own.date)}))}</span>`:''}`
    : esc(t('adminNote.title'));
  const ownHtml=own
    ? `<div class="admnotehead"><b>${head}</b>${markers(own)}</div>${own.version?'':`<p class="small">${esc(t('adminNote.unreleased'))}</p>`}${body(own)}`
    : `<div class="admnotehead"><b>${head}</b></div><p class="small">${esc(t(release?'adminNote.none':'adminNote.noneBuild'))}</p>`;
  const flagged=(k:'action'|'security')=>earlier.filter(n=>n[k]).length;
  const counts=[flagged('action')?`${flagged('action')}× ${t('adminNote.action')}`:'', flagged('security')?`${flagged('security')}× ${t('adminNote.security')}`:''].filter(Boolean).join(' · ');
  const list=earlier.length?`<details id="admNotesEarlier"><summary>${esc(tn('adminNote.earlier', earlier.length))}${counts?` <span class="small">· ${esc(counts)}</span>`:''}</summary>
    <p class="small">${esc(t('adminNote.earlierHelp'))}</p>
    <ul>${earlier.map(noteItem).join('')}</ul></details>`:'';
  return `<div id="admVersionNote" tabindex="-1" data-state="${state}">${ownHtml}${list}</div>`;
}

export const versionNotesCSS=`
#admVersionNote{flex:1 0 100%;min-width:0;display:grid;gap:6px;overflow-wrap:anywhere;border-top:1px solid var(--line);padding-top:8px}
#admVersionNote p{margin:0}
.admnotehead{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px}
.admnotetext{white-space:pre-wrap;line-height:1.55;max-width:70ch}
#admNotesEarlier summary{cursor:pointer;min-height:44px;display:flex;align-items:center;gap:6px;font-weight:650}
#admNotesEarlier ul{list-style:none;padding:0;margin:6px 0 0;display:grid;gap:10px}
#admNotesEarlier li{display:grid;gap:4px;border-bottom:1px solid var(--line);padding-bottom:8px}
`;

// ---------- the optional version check (server/versioncheck.go) ----------
// Off by default. On, the server asks one fixed host once a day for the
// newest release tag and sends nothing else; the admins hear of a newer one
// once. The state comes from the server, with the server's clock, so an
// old answer is shown with its date and never as today's fact.

export interface VersionCheck { on:boolean; host:string; running:string; now:number; every_hours:number;
  tried?:number; ok?:number; newest?:string; cause?:string; cause_host?:string; newer?:boolean; stale?:boolean }
type Adm = <T=any>(method:string, path:string, body?:unknown) => Promise<{ok:boolean;status:number;j:T}>;

const SOURCE='https://github.com/stronk-dev/Akkoord';
const CAUSE:Record<string,()=>string>={dns:()=>t('versionCheck.causeDns'), blocked:()=>t('versionCheck.causeBlocked'), tls:()=>t('versionCheck.causeTls'),
  http:()=>t('versionCheck.causeHttp'), redirect:()=>t('versionCheck.causeRedirect')};
const ANSWER:Record<string,(p:Record<string,string>)=>string>={newer:p=>t('versionCheck.newer',p), current:p=>t('versionCheck.current',p), build:p=>t('versionCheck.build',p)};

/** What the check knows, in one state: off, never, newer, current, build or failed. */
export function versionCheckState(v:VersionCheck):string {
  if (!v.on) return 'off';
  if (v.cause) return 'failed';
  if (!v.newest) return 'never';
  return answer(v);
}
const RELEASE=/^v\d{4}\.\d{2}\.\d{2}(\.\d+)?(-\d+-g[0-9a-f]+(-dirty)?)?$/;
/** What the last answer means for this server. */
const answer=(v:VersionCheck)=>v.newer?'newer':RELEASE.test(v.running)?'current':'build';

export function versionCheckHtml(v:VersionCheck|undefined, day:(at?:number)=>string):string {
  if (!v) return '';
  const state=versionCheckState(v);
  const tag=v.newest||'';
  const notes=tag?` <a href="${SOURCE}/blob/${encodeURIComponent(tag)}/internal/version/adminnotes.md" target="_blank" rel="noopener noreferrer">${esc(t('versionCheck.notes'))}</a>`:'';
  const known=tag?ANSWER[answer(v)]({tag,running:v.running}):'';
  let status='';
  if (v.on) {
    const lines:string[]=[];
    if (state==='failed') lines.push(`<span data-vc-cause="${esc(v.cause||'')}">${esc(t('versionCheck.failed',{host:v.cause_host||v.host, why:(CAUSE[v.cause||'']??(()=>t('versionCheck.causeOther')))()}))}</span>`);
    if (state==='never') lines.push(esc(t('versionCheck.never')));
    // A stale answer (the host has not answered for days) keeps its date
    // and never says "newest" as a fact.
    if (known) lines.push(v.stale
      ? `${esc(t('versionCheck.staleAt',{date:day(v.ok), tag}))}${notes}`
      : `${v.newer?'<b>':''}${esc(known)}${v.newer?'</b>':''}${v.newer?notes:''}`);
    status=`<p data-vc-status role="status">${lines.join('<br>')}</p>
      <div class="admrow"><button type="button" class="sm" data-vc-now>${esc(t('versionCheck.now'))}</button>
      <span class="small">${v.tried?esc(t('versionCheck.checked',{date:day(v.tried)})):''}</span></div>`;
  }
  return `<div id="admVersionCheck" tabindex="-1" data-state="${state}"${v.stale?' data-stale':''}>
    <label class="admswitch"><input type="checkbox" name="versioncheck"${v.on?' checked':''}> ${esc(t('versionCheck.switch'))}</label>
    <p class="small">${esc(t('versionCheck.help',{host:v.host, hours:v.every_hours}))} ${esc(t('versionCheck.cli'))} <code>akkoord admin set version_check on</code>.</p>
    ${status}</div>`;
}

/** Wires the switch and Nu kijken; redraws the block from the server's answer. */
export function drawVersionCheck(box:HTMLElement, adm:Adm, day:(at?:number)=>string, toast:(msg:string)=>void) {
  const wire=()=>{
    const el=box.querySelector<HTMLElement>('#admVersionCheck');
    if (!el) return;
    const sw=el.querySelector<HTMLInputElement>('[name=versioncheck]')!;
    const now=el.querySelector<HTMLButtonElement>('[data-vc-now]');
    const swap=(v:VersionCheck, focus:string)=>{
      el.outerHTML=versionCheckHtml(v, day);
      wire();
      box.querySelector<HTMLElement>(focus)?.focus();
    };
    sw.onchange=async()=>{
      sw.disabled=true;
      const want=sw.checked;
      if (want) { const s=el.querySelector('[data-vc-status]'); if (s) s.textContent=t('versionCheck.looking') }
      const r=await adm<VersionCheck>('PUT','/api/admin/version-check',{on:want});
      if (!box.isConnected) return;
      if (!r.ok) { sw.disabled=false; sw.checked=!want; toast(t('versionCheck.saveFailed')); return }
      toast(t(want?'versionCheck.onSaved':'versionCheck.offSaved'));
      swap(r.j, '#admVersionCheck [name=versioncheck]');
    };
    if (now) now.onclick=async()=>{
      now.disabled=true;
      now.textContent=t('versionCheck.looking');
      const r=await adm<VersionCheck>('POST','/api/admin/version-check',{});
      if (!box.isConnected) return;
      if (!r.ok) { now.disabled=false; now.textContent=t('versionCheck.now'); toast(t('versionCheck.saveFailed')); return }
      swap(r.j, '#admVersionCheck [data-vc-now]');
    };
  };
  wire();
}

export const versionCheckCSS=`
#admVersionCheck{flex:1 0 100%;min-width:0;display:grid;gap:6px;overflow-wrap:anywhere;border-top:1px solid var(--line);padding-top:8px}
#admVersionCheck p{margin:0}
#admVersionCheck .admswitch{min-height:44px}
#admVersionCheck [data-vc-now]{min-height:44px}
#admVersionCheck a{display:inline-block;min-height:24px}
`;
