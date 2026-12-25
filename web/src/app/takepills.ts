import { locale, t as uiText, uiTable } from './i18n.ts';
// Context pills on takes (UX §4d): small chips that say where a take comes
// from and navigate there: its sessie, its song (or "Referentie"), the
// planner event, the setlist, Bewaard / Favoriet and who published it. One
// renderer and one CSS class (.tpill) for every place a take appears: the
// Opnames list, the take page, the sessie page, the song's Opnames panel,
// the mini player, Overleg cards, the share picker, ⌘K search and the
// planner day.
//
// Privacy: the context comes from a recording the viewer already sees (the
// server checked CanSee); it never holds the take's source, so no pill can
// name it. A pill without an id (something the viewer does not see) is not
// drawn.
//
// Pills are spans with data-href, not links: they sit inside rows that are
// themselves links or buttons. One capture-phase handler navigates them
// (click, Enter or Space) before the row sees the click.

import { esc, nav, full } from './core.ts';
import { eventPath } from './destinations.ts';
import { icon } from './icons.ts';
import { takeLine, type TakeName } from '../music/takename.ts';
import { nightKey, nightHref } from './mediapure.ts';

/** What the server sends as a recording's context (store.TakeCtx; a Rec has the same fields). */
export interface TakeCtx {
  song?: number; song_title?: string; subtitle?: string; reference?: boolean; batch?: number;
  day?: string; part?: string; event?: number; event_kind?: string; setlist?: number; setlist_name?: string;
  kept?: boolean; faved?: boolean; uploader?: number; uploaded_by?: string;
}
/** A song's key facts (never its text). */
export interface SongFacts { artist?: string; key?: string; tempo?: number | string; status?: string }
export type PillKind = 'sessie' | 'song' | 'event' | 'setlist' | 'kept' | 'faved' | 'uploader';

const KIND: Record<string, string> = uiTable(() => ({ repetitie: uiText('uiOpnames.repetitie'), optreden: uiText('firstsub.gig') }));
const STATUS: Record<string, string> = uiTable(() => ({ suggestie: uiText('songs.stSuggestie'), uitzoeken: uiText('songs.stUitzoeken'), oefenen: uiText('songs.stOefenen'), klaar: uiText('songs.stKlaar'), nietmeer: uiText('songs.stNietmeer') }));
const short = (d: string) => { const t = new Date(d + 'T12:00:00'); return isNaN(+t) ? d : t.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }).replace('.', '') };

function pill(ic: string, label: string, href: string, tip: string, cls = '') {
  const h = href ? ` data-href="${esc(href)}" role="link" tabindex="0"` : '';
  return `<span class="tpill${cls ? ' ' + cls : ''}"${h} data-tip="${esc(tip)}">${icon(ic)}<span>${esc(label)}</span></span>`;
}

/** Where a take's sessie is: its night's page with its publisher's group highlighted (?groep=batch). */
export function sessieHref(c: Pick<TakeCtx, 'day' | 'part' | 'event' | 'batch'>): string {
  // I09: an evening with an appointment opens that appointment's page (Erna), where its takes are listed;
  // a link to one publisher's group keeps the side-by-side view of the evening's recordings.
  if (c.day && c.event && !c.batch && full()) return nightHref(nightKey(c.day, c.part, c.event));
  return c.day ? `/opnames/sessie/${nightKey(c.day, c.part, c.event)}${c.batch ? `?groep=${c.batch}` : ''}` : `/opnames/sessie/${c.batch}`;
}

/**
 * The pills of a take (or a band recording) as HTML; omit leaves out what
 * the page itself already is (the sessie page has no sessie pill).
 */
export function takePills(c: TakeCtx, omit: PillKind[] = []): string {
  const out: string[] = [], no = (k: PillKind) => omit.includes(k);
  if (c.song && c.song_title && !no('song'))
    out.push(c.reference ? pill('flag', uiText('learn.reference'), `/liedjes/${c.song}`, `${uiText('uiOpnames.deReferentieVanDeBand3')} ${c.song_title}${uiText('uiOpnames.naarHetLiedje2')}`, 'ref')
      : pill('note', c.song_title, `/liedjes/${c.song}`, uiText('uiOpnames.naarHetLiedje3')));
  if (c.batch && c.day && !no('sessie')) out.push(pill('wave', `${c.part === 'middag' ? uiText('firstday.afternoon') : uiText('uiOpnames.avond')} ${short(c.day)}`, sessieHref(c), uiText('uiOpnames.naarDeAvondAlleTakes')));
  if (c.event && c.day && !no('event')) out.push(pill('calendar', `${KIND[c.event_kind ?? ''] ?? uiText('firstday.event')} ${short(c.day)}`, eventPath(c.day, c.event), uiText('uiOpnames.naarDeAgenda')));
  if (c.setlist && c.setlist_name && !no('setlist')) out.push(pill('list', c.setlist_name, `/setlijsten/${c.setlist}`, uiText('uiOpnames.naarDeSetlijst')));
  if (c.kept && !no('kept')) out.push(pill('heart', uiText('uiOpnames.bewaard'), '', uiText('uiOpnames.bewaardGaatNooitNaarHet')));
  if (c.faved && !no('faved')) out.push(pill('star', 'Favoriet', '', uiText('uiOpnames.iemandKoosDitAlsFavoriete')));
  if (c.uploaded_by && !no('uploader')) out.push(pill('user', c.uploaded_by, '/band/leden', uiText('uiOpnames.gepubliceerdDoorNaarDeLeden')));
  return out.length ? `<span class="tpills">${out.join('')}</span>` : '';
}

/** "A · 96 bpm · Klaar · Stevie Wonder": a song's key facts, for a mapped take. */
export function songFacts(f: SongFacts | undefined | null): string {
  if (!f) return '';
  return [f.key ? `${uiText('chart.key')} ${f.key}` : '', f.tempo ? `${f.tempo} bpm` : '', f.status ? STATUS[f.status] ?? f.status : '', f.artist ?? ''].filter(Boolean).join(' · ');
}

/** Title and subtitle as HTML: <b>Mr Magic</b> <span class="tsub">warmup</span>. */
export function nameHtml(n: TakeName, tag = 'b'): string {
  return `<${tag} class="tname">${esc(n.title)}</${tag}>${n.subtitle ? ` <span class="tsub">${esc(n.subtitle)}</span>` : ''}`;
}
export { takeLine };

/** Global: scoped to the take subtitle's span (takeName), never a tile's a.tsub or button.tsub row (Ik → Mijn bands). */
export const PILL_CSS = `
.tpills{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;min-width:0;max-width:100%}
.tpill{display:inline-flex;align-items:center;gap:3px;max-width:100%;min-width:0;font-size:11.5px;font-weight:500;line-height:1.5;padding:0 7px;border-radius:20px;
  border:1px solid var(--line);background:var(--card);color:var(--ink);white-space:nowrap;text-decoration:none}
.tpill>span{overflow:hidden;text-overflow:ellipsis}
.tpill .ic{width:12px;height:12px;flex:none;color:var(--mut)}
.tpill[data-href]{cursor:pointer}.tpill[data-href]:hover{border-color:var(--acc)}.tpill[data-href]:hover>span{text-decoration:underline}
.tpill[data-href]:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
.tpill.ref{background:color-mix(in srgb,#1c7ed6 18%,var(--card))}
span.tsub{font-weight:400;color:var(--mut);font-size:.92em}
span.tsub::before{content:"· "}
.tfacts{color:var(--mut)}`;

let ready = false;
/** Once: the CSS and the navigation handler. */
export function initPills() {
  if (ready) return;
  ready = true;
  document.head.append(Object.assign(document.createElement('style'), { id: 'takePillCss', textContent: PILL_CSS }));
  const go = (e: Event) => {
    const p = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('.tpill[data-href]');
    if (!p || p.closest('#srch')) return false; // search owns the result's band, including its pills
    e.preventDefault(); e.stopPropagation();
    const d = p.closest('dialog');
    if (d) (d as HTMLDialogElement).close();
    nav(p.dataset.href!);
    return true;
  };
  document.addEventListener('click', go, true);
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement)?.matches?.('.tpill[data-href]')) go(e) }, true);
}
