import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Draaiboek: the day sheet of a gig (docs/UX.md, Planner). The event form
// carries load-in, soundcheck, doors, set start, curfew, the contact person
// and phone (band-internal), address, parking, catering and notes; the sheet
// computes the set times from the linked setlist (each song's Duur:, a break's
// minutes) and prints. "Op het podium" plays the set with the set clock
// anchored to the planned set start when the gig is today.

import { t as labelText } from './i18n.ts';
import { formDialog, esc, api, app, owner, toast } from './core.ts';
import { icon } from './icons.ts';
import { batch } from './batch.ts';
import { fmtDay } from './played.ts';
import { parseSong, parseClock } from '../song/parse.ts';
import { parseTempo } from '../music/beat.ts';
import { plan as mkPlan, dayLines, clockAt, overCurfew, mins, type PlanIn } from './settimes.ts';
import { playSet, type SetEntry } from './songs.ts';
import { briefSection } from './brief.ts';

export interface Details { load_in?: string; soundcheck?: string; doors?: string; set_start?: string; set_end?: string; curfew?: string; contact?: string; phone?: string;
  address?: string; parking?: string; catering?: string; notes?: string }
interface Ev { id: number; day: string; part: string; kind: string; state?: string; start: string; place: string; note: string; setlist?: number; setlist_name?: string; details?: Details;
  bill?: { with: string; other?: string; state: string } }

const TIMES: [keyof Details, string][] = uiTable(() => ([['load_in', uiText('firstday.arrive')], ['soundcheck', uiText('chart.soundcheck')], ['doors', uiText('firstday.doors')], ['set_start', uiText('firstday.setStart')], ['curfew', uiText('chart.curfew')]]));
const TEXTS: [keyof Details, string, string, number][] = uiTable(() => ([
  ['contact', 'Contactpersoon', uiText('uiAgenda.naamAlleenVoorDeBand'), 80], ['phone', 'Telefoon', uiText('uiAgenda.alleenVoorDeBand'), 40],
  ['address', 'Adres', uiText('uiAgenda.straatPlaats'), 300], ['parking', 'Parkeren', uiText('uiAgenda.waarLadenEnParkeren'), 300], ['catering', 'Catering', uiText('uiAgenda.etenDrinkenConsumptiebonnen'), 300],
]));

/** The draaiboek fieldset in the planner's event form (only for a gig). */
export function detailsForm(d: Details, hidden: boolean, start: string) {
  return `<fieldset class="pldb"${hidden ? ' hidden' : ''}><legend>${icon('list')} ${uiText('firstday.run')}</legend>
    <div class="tm">${TIMES.map(([k, l]) => `<label class="small">${l}<input type="time" name="d_${k}" value="${esc(d[k] ?? (k === 'set_start' ? start : ''))}"></label>`).join('')}</div>
    ${TEXTS.map(([k, l, ph, max]) => `<label class="small">${l}<input name="d_${k}" maxlength="${max}" placeholder="${esc(ph)}" value="${esc(d[k] ?? '')}"${k === 'phone' ? ' type="tel"' : ''}></label>`).join('')}
    <label class="small">${uiText('uiAgenda.notitiesVoorDeDag')}<textarea name="d_notes" rows="2" maxlength="2000" placeholder="${uiAttribute('uiAgenda.gageKleedkamerWifi')}">${esc(d.notes ?? '')}</textarea></label>
    <span class="small">${uiText('uiAgenda.contactTelefoonCateringEnNotities')}</span>
  </fieldset>`;
}

export function detailsOf(fd: FormData): Details {
  const d: Details = {};
  for (const [k] of [...TIMES, ...TEXTS, ['notes'] as [keyof Details]]) {
    const v = String(fd.get('d_' + k) ?? '').trim();
    if (v) d[k] = v;
  }
  return d;
}

/** One line for the event card: "Laden 17:30 · Soundcheck 18:15 · …". */
export function timesLine(d: Details) {
  return TIMES.filter(([k]) => d[k]).map(([k, l]) => `${l} ${d[k]}`).join(' · ') + (d.address ? `${TIMES.some(([k]) => d[k]) ? ' · ' : ''}${d.address}` : '');
}

function dayTitle(e:SetEntry) {
  if (e.kind==='break') return '';
  const bpm=e.bpm ?? parseTempo(parseSong(e.body).meta.tempo);
  return e.title + (bpm ? ' · '+bpm+' bpm' : '');
}
interface Loaded { entries: SetEntry[]; ins: PlanIn[]; source?: { id:number; rev:number } }
async function loadSet(id: number): Promise<Loaded | null> {
  const r = await api<{ rev:number; items: { bpm?:number; song?: number; version?: number; gone?: { id: number; name: string }; break?: boolean; transpose?: number; capo?: number; note?: string }[] }>('GET', `/api/setlists/${id}`);
  if (!r.ok) return null;
  const who = owner(), ids = [...new Set(r.j.items.flatMap(i => i.song ? [i.version || i.song] : []))];
  const my = await api<{ song:number; semis:number; capo:number|null }[]>('GET','/api/myviews',undefined,true);
  const views = new Map((my.ok ? my.j : []).map(v=>[v.song,v]));
  const docs = new Map<number, { rev:number; title: string; body: string; sheet?: { chords: any[] } }>();
  await batch(ids, async id => { const d = await api<any>('GET', `/api/songs/${id}`); if (d.ok) docs.set(id, d.j) }, () => owner() === who);
  const entries: SetEntry[] = [], ins: PlanIn[] = [];
  for (const [index,it] of r.j.items.entries()) {
    if (it.break) { entries.push({ kind: 'break', note: it.note ?? '' }); ins.push({ song: false, note: it.note }); continue }
    const d = docs.get(it.version || it.song!);
    if (!d) continue;
    const s = parseSong(d.body);
    entries.push({ kind: 'song', id: it.song, rev:d.rev,version:it.version,bpm:it.bpm,occurrence:`${id}:${r.j.rev}:${index}`, title: s.title || uiText('firstday.untitled'), body: d.body, chords: d.sheet?.chords ?? [], mine: views.get(it.song!), transpose: it.transpose ?? 0, capo: it.capo ?? null, note: it.note ?? '', ...(!it.version && it.gone ? { gone: it.gone.name } : {}) });
    ins.push({ song: true, title: s.title || uiText('firstday.untitled'), seconds: Math.round(parseClock(s.meta.duration || '') ?? 0) });
  }
  return { entries, ins, source: entries.length===r.j.items.length ? {id,rev:r.j.rev} : undefined };
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };

/** The sheet's content: timeline, set times per song, the practical bits. On the afspraak page (inline)
 *  an empty timeline only says so: Tijden invullen sits beside it (W22). */
async function sheetBody(ev: Ev, inline = false) {
  const d = ev.details ?? {}, start = d.set_start || ev.start || '';
  const set = ev.setlist ? await loadSet(ev.setlist) : null;
  const p = set ? mkPlan(set.ins) : null;
  // One evening, two bands (E80): the other band's set in the same timeline.
  const other = ev.bill?.other && ev.bill.state !== 'afgezegd' && ev.bill.state !== 'afgelast' ? { name: ev.bill.with, set: ev.bill.other } : undefined;
  const lines = dayLines({ ...d, set_start: start }, p, other);
  const over = p && start ? overCurfew(start, d.curfew, p) : null;
  const band = app.me?.workspace.name ?? '';
  let songNo = 0;
  // Without a start time no song has a clock time: leave the column out, so a phone keeps no empty gap.
  const songs = p && set ? p.items.map((it, i) => it.kind === 'break'
    ? `<li class="brk">${start ? `<span class="t">${clockAt(start, it.at)}</span>` : ''}<i>${uiText('uiLiedjes.pauze')} ${mins(it.dur)}</i></li>`
    : `<li value="${++songNo}">${start ? `<span class="t">${clockAt(start, it.at)}</span>` : ''}${esc(dayTitle(set.entries[i]))}${it.guessed ? ' <span class="small">(~4 min)</span>' : ''}</li>`).join('') : '';
  const facts: [string, string][] = [[uiText('firstday.place'), ev.place], ['Adres', d.address ?? ''], ['Parkeren', d.parking ?? ''], ['Catering', d.catering ?? '']];
  const body = `
    <p class="small">${esc(fmtDay(ev.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}${ev.setlist_name ? ` ${uiText('uiAgenda.setlijst')} ${esc(ev.setlist_name)}` : ''}</p>
    ${lines.length ? `<dl class="gs-time">${lines.map(l => `<dt${l.cue ? ` data-cue="${l.cue}" tabindex="-1"` : ''}>${esc(l.at)}</dt><dd><b>${esc(l.what)}</b>${l.sub ? ` <span class="small">${esc(l.sub)}</span>` : ''}</dd>`).join('')}</dl>` : `<p class="small">${uiText(inline ? 'firstday.noTimes' : 'uiAgenda.nogGeenTijdenVulHet')}</p>`}
    ${over !== null && over > 0 ? `<p class="gs-warn">${icon('warn')} ${uiText('uiAgenda.deSetLoopt')} ${mins(over)} ${uiText('uiAgenda.overHetEinde')}${esc(d.curfew!)}).</p>` : ''}
    <dl class="gs-grid">${facts.filter(f => f[1]).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
      ${d.contact || d.phone ? `<dt>${uiText('firstcard.contactButton')}</dt><dd>${esc(d.contact ?? '')}${d.phone ? ` <a href="tel:${esc(d.phone.replace(/[^\d+]/g, ''))}">${esc(d.phone)}</a>` : ''}</dd>` : ''}
      ${d.notes ? `<dt>${uiText('uiAgenda.notities')}</dt><dd>${esc(d.notes)}</dd>` : ''}</dl>
    ${songs ? `<h3>${start ? uiText('uiAgenda.setVanaf', { time: esc(start) }) : uiText('uiAgenda.set')}</h3><ol class="gs-songs">${songs}</ol>` : ev.setlist ? '' : `<p class="small">${uiText('uiAgenda.geenSetlijstGekoppeldDanRekent')}</p>`}
    <p class="small">${icon('layout')} <a href="/band/podiumplan?event=${ev.id}">${labelText('bandtab.stageHint')}</a>.</p>`;
  return { body, set, start, band, plan: p };
}
/** Print the sheet (the dialog's and the afspraak page's Afdrukken). */
function printSheet(ev: Ev, band: string, body: string) {
  document.getElementById('print')!.innerHTML = `<div class="gsprint"><h1>${uiText('uiAgenda.draaiboek')} ${esc(band)}</h1><h2>${esc(ev.place || uiText('firstsub.gig'))}</h2>${body.replace(/<svg[\s\S]*?<\/svg>/g, '')}</div>`;
  print();
}
/** Play the set on stage; today, with a set start that has passed, the clock runs against the planned start. */
function stageSet(ev: Ev, set: Loaded, start: string) {
  let anchor: number | undefined;
  if (start && ev.day === today()) {
    const [h, m] = start.split(':').map(Number), t = new Date(); t.setHours(h, m, 0, 0);
    if (t.getTime() <= Date.now()) anchor = t.getTime();
  }
  playSet(set.entries, 0, anchor, set.source);
}

/** The Draaiboek inline on the afspraak page (K47): the same sheet, with Afdrukken and the set on stage.
 *  edit: whoever may manage the date fills in the times there (W22), in the planner form's own fields. */
export async function mountDraaiboek(host: HTMLElement, ev: Ev, edit?: () => void) {
  const who = owner();
  host.innerHTML = '<h3>' + icon('list') + ` ${uiText('firstday.run')}</h3><p class="small">${uiText('firstguide.loading')}</p>`;
  const { body, set, start, band, plan } = await sheetBody(ev, true);
  if (!host.isConnected || owner() !== who) return;
  const filled = Object.values(ev.details ?? {}).some(Boolean);
  host.innerHTML = `<h3>${icon('list')} ${uiText('firstday.run')}</h3>${body}
    <div class="row">${edit ? `<button class="sm${filled ? '' : ' pri'}" data-g="edit" aria-haspopup="dialog">${icon('pencil')} ${uiText(filled ? 'firstday.editRun' : 'firstday.fillTimes')}</button>` : ''}<button class="sm" data-g="print">${icon('page')} ${uiText('songs.print')}</button>${ev.kind === 'optreden' ? `<button class="sm" data-g="brief" aria-haspopup="dialog" data-tip="${uiAttribute('onehome.briefTip')}">${icon('link')} ${uiText('onehome.brief')}</button>` : ''}${set?.entries.length ? `<button class="sm pri" data-g="stage">${icon('play')} ${uiText('uiAgenda.setOpHetPodium')}</button>` : ''}</div>`;
  host.onclick = e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-g]')?.dataset.g;
    if (a === 'edit') edit?.();
    if (a === 'print') printSheet(ev, band, body);
    // Brief (I09): the crew's read-only link, in the same sheet the day sheet's ⋯ used to open.
    if (a === 'brief') void openDaySheet(ev).then(() => document.getElementById('gsBrief')?.scrollIntoView({ block: 'start' }));
    if (a === 'stage' && set) stageSet(ev, set, start);
  };
  return set?.entries.map((item, i) => ({ song: item.kind === 'song' ? item.id : undefined, seconds: plan?.items[i].dur ?? 0 }));
}

/** Tijden invullen on the afspraak page (W22): the planner form's draaiboek fieldset in a sheet. Saves the
 *  appointment as it stands with only its details changed; a stale base is refused (409), never overwritten. */
export function editDetails(ev: Ev & { rev: number }, title: string, saved: () => void) {
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg dbedit'; d.id = 'dbEdit'; d.setAttribute('aria-labelledby', 'dbEditT');
  d.innerHTML = `<form class="plform"><h2 id="dbEditT">${esc(title)}</h2>
    ${detailsForm(ev.details ?? {}, false, ev.start)}
    <div class="dlga"><button type="button" data-cancel>${uiText('common.cancel')}</button><button class="pri" type="submit">${uiText('firstday.save')}</button></div></form>`;
  document.body.append(d);
  const form = d.querySelector('form')!, submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  d.onclose = () => d.remove();
  form.querySelector<HTMLElement>('[data-cancel]')!.onclick = () => d.close();
  form.onsubmit = async e => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    const r = await api<unknown>('PUT', `/api/planner/events/${ev.id}`, { day: ev.day, part: ev.part, kind: ev.kind, start: ev.start, place: ev.place, note: ev.note, setlist: ev.setlist ?? 0, rev: ev.rev, details: detailsOf(new FormData(form)) });
    submit.disabled = false;
    if (r.status === 409) { d.close(); toast(uiText('firstday.lost'), 6000, 'shake'); saved(); return }
    if (!r.ok) { toast(uiText('firstday.failedSave'), 5000, 'shake'); return }
    d.close(); toast(uiText('firstday.runSaved'), 3000, 'nod'); saved();
  };
  show();
  form.querySelector<HTMLInputElement>('input')?.focus();
}

/** The day sheet: timeline, set times per song, the practical bits; print or play the set. */
export async function openDaySheet(ev: Ev) {
  document.getElementById('gigSheet')?.remove();
  const { body, set, start, band } = await sheetBody(ev);
  const { dialog: dlg, show: showForm } = formDialog('panel');
  dlg.id = 'gigSheet'; dlg.className = 'gigsheet';
  dlg.setAttribute('aria-labelledby', 'gsT');
  dlg.innerHTML = `<div class="row"><h2 id="gsT">${icon('list')} ${uiText('uiAgenda.draaiboek')} ${esc(ev.place || uiText('firstsub.gig'))}</h2><span class="sp"></span><button data-g="x" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></div>
    <div id="gsBody">${body}</div>
    <section id="gsBrief" class="gsbrief"></section>
    <div class="row"><button data-g="print">${icon('page')} ${uiText('songs.print')}</button>${set?.entries.length ? `<button data-g="stage">${icon('play')} ${uiText('uiAgenda.setOpHetPodium')}</button>` : ''}<span class="sp"></span><button class="pri" data-g="x">${labelText('runband.finish')}</button></div>`;
  document.body.append(dlg);
  dlg.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-g]')?.dataset.g;
    if (a === 'x') dlg.close();
    if (a === 'print') printSheet(ev, band, body);
    if (a === 'stage' && set) { dlg.close(); stageSet(ev, set, start) }
  });
  dlg.addEventListener('close', () => dlg.remove());
  showForm({head:dlg.querySelector<HTMLElement>('.row')!});
  void briefSection(dlg.querySelector<HTMLElement>('#gsBrief')!, ev);
  if (!set && ev.setlist) toast(uiText('uiAgenda.deSetlijstKonNietGeladen'), 3000);
}
