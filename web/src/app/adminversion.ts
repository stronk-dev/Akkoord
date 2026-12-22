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
