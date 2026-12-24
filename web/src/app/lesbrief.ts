import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Lesbrief links (docs/DESIGN.md §13a, docs/UX.md Lesbrief): a teacher who
// runs a lesson band shares one setlist with pupils and parents who have no
// account. The server builds the page from a fixed list: when and where, the
// songs with chord charts and grips per instrument, and the teacher's own
// recordings. Never lyrics, names or photos. A recording of the lesson only
// after the teacher confirms the parents' consent.
//
// The practice list (H21): for the next lesson, assignments of fixed choices
// (a position of the setlist, a section its chart shows, an instrument,
// repetitions, a practice tempo) and one of the link's recordings to play
// along with. No free text, no pupil data, no attendance. An existing link
// gets or changes a list only when a lid chooses to (Oefenlijst at the link).

import { esc, api, app, arm, bp, copy, toast, inspector, may } from './core.ts';
import { previewHtml } from './preview.ts';
import { icon } from './icons.ts';
import { lessonGrips } from '../song/lessongrips.ts';
import type { Grip } from '../song/resolve.ts';
import { INSTS } from '../music/instruments.ts';
import { instName } from './instpick.ts';

interface Take { recording: number; kind: 'docent' | 'les'; consent_by?: string; consent_at?: number }
interface Task { item: number; section?: string; instrument?: string; reps?: number; bpm?: number; take?: number }
interface Link { ref: string; times: string; place: string; scat: boolean; expires: number; takes: Take[]; consent_by?: string; consent_at?: number; by: string; created_at: number;
  for?: string; practice?: Task[]; check?: boolean; mine?: boolean;
  /** own: made by me; a coach changes and withdraws only those (lesbrief.go lessonOwner). */
  own?: boolean;
  /** Opnames van leerlingen ontvangen (S98): when the maker switched it on. */
  inbox_at?: number }
/** A pupil's take as Ingeleverd lists it (S98 P5, GET …/inbox). */
interface PupilTake { recording: number; pupil: number; label: string; n: number; task?: number; task_title?: string; duration: number; state: string;
  delete_at: number; created_at: number; seen?: boolean; replied?: boolean; blocked?: boolean; age?: string; consent_by?: string; consent_at?: number }
interface Inbox { on: boolean; takes: PupilTake[] }
interface Own { lesson?: boolean; id: number; name: string; day: string; duration: number }
interface Item { item: number; n: number; title: string; key?: string; tempo?: number; transpose?: number; sections: string[] }
interface Day { day: string; kind: string; start?: string }

const day = (unix: number) => new Date(unix * 1000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const isoDay = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const clock = (s: number) => { const n = Math.round(s); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` };
const DAYS = uiTable(() => ([[7, '1 week'], [30, uiText('uiLiedjes.n1Maand')], [90, '3 maanden'], [180, 'half jaar'], [366, '1 jaar']] as const));
const REPS = [1, 2, 3, 4, 5, 6, 8, 10];
const BPMS = Array.from({ length: 33 }, (_, i) => 40 + i * 5);

function summary(l: Link): string {
  const d = l.takes.filter(t => t.kind === 'docent').length, s = l.takes.filter(t => t.kind === 'les').length;
  const bits = [l.scat ? uiText('uiLiedjes.akkoordenMetScat') : 'akkoorden'];
  if (d) bits.push(`${d} oefenopname${d === 1 ? '' : 's'}`);
  if (s) bits.push(`${s} opname${s === 1 ? '' : 's'} ${uiText('uiLiedjes.vanDeLes')}`);
  if (l.practice?.length) bits.push(tn('lesbrief.listSummary', l.practice.length, { day: l.for ? isoDay(l.for) : uiText('lesbrief.nextLesson') }));
  return bits.join(', ');
}

const shortDay = (unix: number) => new Date(unix * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });

/** The consent line of a pupil, as the teacher sees it: who consented and when. */
export function consentLine(t: { consent_by?: string; consent_at?: number }): string {
  const d = t.consent_at ? shortDay(t.consent_at) : '';
  return t.consent_by === 'parent' ? uiText('lbinbox.consentParent', { day: d }) : uiText('lbinbox.consentSelf', { day: d });
}

/** Opnames van leerlingen (S98 P5) under one of my own links: the switch and Ingeleverd. */
function inboxHtml(ref: string, box: Inbox | undefined): string {
  if (!box) return `<p class="small">${uiText('lbinbox.loading')}</p>`;
  const fresh = box.takes.filter(t => !t.seen).length;
  const groups: PupilTake[][] = [];
  for (const t of box.takes) { const g = groups[groups.length - 1]; if (g && g[0].pupil === t.pupil) g.push(t); else groups.push([t]) }
  const row = (t: PupilTake) => `<li><a href="/opnames/${t.recording}" data-take="${t.recording}">${icon('listen')} ${esc(t.task_title || (t.task ? uiText('lbinbox.task', { n: t.task }) : uiText('lbinbox.free')))}</a>${t.seen ? '' : ` <b class="lbnew">${uiText('lbinbox.newDot')}</b>`}
    <span class="small">${esc(shortDay(t.created_at))}${t.duration ? ` · ${clock(t.duration)}` : ''}${t.state === 'uploading' ? ` · ${uiText('lbinbox.processing')}` : ''} · ${t.replied ? `${icon('check')} ${uiText('lbinbox.replied')}` : uiText('lbinbox.notReplied')} · ${esc(uiText('lbinbox.until', { day: shortDay(t.delete_at) }))}</span></li>`;
  const group = (g: PupilTake[]) => `<div class="lbpupil" data-pupil="${g[0].pupil}" data-label="${esc(g[0].label)}"><p class="lbph"><b>${esc(g[0].label)}</b> <span class="small">${esc(consentLine(g[0]))}</span>${g[0].blocked ? ` <span class="small lbblocked">${uiText('lbinbox.blocked')}</span>` : ''}</p>
    <ul class="lbtakes">${g.map(row).join('')}</ul>
    <p class="row"><button class="sm" data-b="pupilerase" data-ref="${esc(ref)}">${esc(uiText('lbinbox.erasePupil', { name: g[0].label }))}</button>${g[0].blocked ? '' : `<button class="sm" data-b="pupilblock" data-ref="${esc(ref)}">${uiText('lbinbox.block')}</button>`}</p></div>`;
  return `<label class="lbswitch"><input type="checkbox" data-inbox-switch="${esc(ref)}"${box.on ? ' checked' : ''}> <b>${uiText('lbinbox.switch')}</b></label>
    <p class="small">${uiText('lbinbox.hint')}</p>
    ${box.on || box.takes.length ? `<h4 class="lbinh">${uiText('lbinbox.title')}${fresh ? ` · <span class="lbnew">${esc(tn('lbinbox.new', fresh))}</span>` : ''}</h4>
    ${groups.length ? groups.map(group).join('') : `<p class="small">${uiText('lbinbox.empty')}</p>`}` : ''}
    ${!box.on && box.takes.length ? `<p class="row"><span class="small">${esc(tn('lbinbox.offKept', box.takes.length))}</span><button class="sm" data-b="inboxerase" data-ref="${esc(ref)}">${uiText('lbinbox.eraseAll')}</button></p>` : ''}`;
}

const INBOX_CSS = `.lbpanel .lbinbox{flex-basis:100%;border:1px solid var(--line);border-radius:10px;padding:6px 10px;margin:4px 0 10px}
.lbpanel .lbinbox label.lbswitch{display:flex;gap:8px;align-items:center;min-height:44px;margin:0}.lbpanel .lbinbox label.lbswitch input{width:20px;height:20px}
.lbpanel .lbinh{margin:10px 0 4px;font-size:1em}.lbpanel .lbnew{color:var(--acc)}.lbpanel .lbpupil{border-top:1px solid var(--line);padding-top:6px;margin-top:6px}
.lbpanel .lbph{margin:2px 0}.lbpanel .lbtakes{list-style:none;padding:0;margin:2px 0}.lbpanel .lbtakes li{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;min-height:44px}
.lbpanel .lbtakes a{display:inline-flex;gap:4px;align-items:center;min-height:44px;font-weight:600}.lbpanel .lbblocked{color:var(--warn,#b8321c)}`;
function inboxCss() {
  if (document.getElementById('lbInboxCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'lbInboxCss', textContent: INBOX_CSS }));
}

interface GripSet { song: number; transpose: number; chords: Grip[] }

/** Grips in the lesson key for every transposed song of the saved setlist,
 *  computed here with the music modules; the server only checks their shape. */
async function keyGrips(setId: number): Promise<GripSet[] | null> {
  const s = await api<{ items: { song?: number; version?: number; transpose?: number }[] }>('GET', `/api/setlists/${setId}`, undefined, true);
  if (!s.ok) return null;
  const out: GripSet[] = [], seen = new Set<string>();
  for (const it of s.j.items) {
    if (!it.song || !it.transpose) continue;
    const id = it.version || it.song, k = `${id}:${it.transpose}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const d = await api<{ key?: string; sheet: { chords: Grip[] } | null }>('GET', `/api/songs/${id}`, undefined, true);
    if (!d.ok || !d.j.sheet?.chords.length) continue;
    const chords = lessonGrips(d.j.sheet.chords, d.j.key || '', it.transpose).slice(0, 200);
    if (chords.length) out.push({ song: id, transpose: it.transpose, chords });
  }
  return out;
}

/** Opens the Lesbrief panel for a setlist (a lid only). */
export async function openLesbrief(set: { id: number; date?: string; place?: string }) {
  if (!may('lesbrief') || !set.id) return;
  const base = `/api/setlists/${set.id}/lesbrief`;
  type Panel = { links: Link[]; takes: Own[]; now: number; rev: number; items: Item[]; days: Day[] };
  const r = await api<Panel>('GET', base);
  if (!r.ok) { toast(uiText('uiLiedjes.deLesbrievenLadenLukteNiet')); return }
  let links = r.j.links, fresh = '', rev = r.j.rev, items = r.j.items, days = r.j.days;
  const own = r.j.takes, now = r.j.now;
  // editing: the ref of the link whose practice list is open; '' for a new link.
  let editing = '';
  // Opnames van leerlingen per own link (S98 P5): the switch and Ingeleverd, loaded after the list.
  const inbox = new Map<string, Inbox>();
  inboxCss();
  const host = document.createElement('div');
  host.id = 'lbPanel';
  host.className = 'lbpanel';
  inspector(uiText('uiLiedjes.lesbriefZonderAccount')).replaceChildren(host);
  const firstDay = () => (days.find(d => d.kind === 'repetitie') || days[0])?.day ?? '';
  const ownById = new Map(own.map(o => [o.id, o]));
  const editLink = () => links.find(l => l.ref === editing);
  // A recording's name for the teacher; another lid editing the list sees the kind and its place.
  const takeName = (t: Take, i: number) => ownById.get(t.recording)?.name || `${t.kind === 'les' ? uiText('lesbrief.lessonTake') : uiText('lesbrief.teacherTake')} ${i + 1}`;

  // The recordings on the link: picked below for a new link or by its maker; as they are for another lid.
  function pickedTakes(): Take[] {
    const l = editLink();
    if (l && !l.mine) return l.takes;
    const out: Take[] = [];
    host.querySelectorAll<HTMLSelectElement>('.lbtake select').forEach(s => { if (s.value) out.push({ recording: +s.closest<HTMLElement>('[data-id]')!.dataset.id!, kind: s.value as Take['kind'] }) });
    return out;
  }
  const takeOptions = (cur?: number) => `<option value="0">${uiText('lesbrief.noTake')}</option>` +
    pickedTakes().map((t, i) => `<option value="${t.recording}"${t.recording === cur ? ' selected' : ''}>${esc(takeName(t, i))}</option>`).join('');

  const takeRow = (t: Own, kind: string) => `<div class="row lbtake" data-id="${t.id}"><span>${icon('listen')} ${esc(t.name || uiText('firstcard.recording'))} <span class="small">${esc(t.day)}</span></span>
    <select name="take-${t.id}" aria-label="${uiAttribute('uiLiedjes.opDeLesbrief')} ${esc(t.name || uiText('firstcard.recording'))}"><option value="">${uiText('uiLiedjes.nietOpDeLink')}</option>${t.lesson ? '' : `<option value="docent"${kind === 'docent' ? ' selected' : ''}>${uiText('uiLiedjes.mijnOefenopname')}</option>`}<option value="les"${kind === 'les' ? ' selected' : ''}>${uiText('uiLiedjes.opnameVanDeLesMet')}</option></select>
    <div class="lbwhole small"${kind ? '' : ' hidden'}><span>${esc(uiText('lesbrief.wholeTake', { time: clock(t.duration || 0) }))}</span>${previewHtml(bp(`/api/recordings/${t.id}/audio`), t.name || uiText('firstcard.recording'), uiText('setlist.lesson'), t.duration || 0, true)}</div></div>`;

  const taskRow = (k: Task) => {
    const it = items.find(x => x.item === k.item) ?? items[0];
    return `<div class="lbtask" role="group" aria-label="${uiAttribute('lesbrief.task')}">
      <label class="field">${uiText('lesbrief.song')} <select data-f="item">${items.map(x => `<option value="${x.item}"${x.item === it?.item ? ' selected' : ''}>${x.n}. ${esc(x.title)}${x.key ? ` · ${esc(x.key)}` : ''}</option>`).join('')}</select></label>
      <label class="field">${uiText('lesbrief.section')} <select data-f="section"><option value="">${uiText('lesbrief.wholeSong')}</option>${(it?.sections ?? []).map(s => `<option${s === k.section ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label class="field">${uiText('lesbrief.instrument')} <select data-f="inst"><option value="">${uiText('lesbrief.everyone')}</option>${INSTS.map(i => `<option value="${i.id}"${i.id === k.instrument ? ' selected' : ''}>${esc(instName(i))}</option>`).join('')}</select></label>
      <label class="field">${uiText('lesbrief.reps')} <select data-f="reps"><option value="0">–</option>${REPS.map(n => `<option value="${n}"${n === k.reps ? ' selected' : ''}>${esc(tn('lesbrief.times', n))}</option>`).join('')}</select></label>
      <label class="field">${uiText('lesbrief.tempo')} <select data-f="bpm"><option value="0">${it?.tempo ? esc(uiText('lesbrief.songTempo', { bpm: it.tempo })) : '–'}</option>${BPMS.map(n => `<option value="${n}"${n === k.bpm ? ' selected' : ''}>${n} bpm</option>`).join('')}</select></label>
      <label class="field">${uiText('lesbrief.playAlong')} <select data-f="take">${takeOptions(k.take)}</select></label>
      ${it?.transpose ? `<p class="small">${uiText('lesbrief.otherKey')}</p>` : ''}
      <button class="sm" data-b="deltask">${icon('x')} ${uiText('lesbrief.removeTask')}</button></div>`;
  };
  const readTasks = (): Task[] => [...host.querySelectorAll<HTMLElement>('.lbtask')].map(row => {
    const v = (f: string) => row.querySelector<HTMLSelectElement>(`[data-f="${f}"]`)!.value;
    return { item: +v('item'), section: v('section'), instrument: v('inst'), reps: +v('reps'), bpm: +v('bpm'), take: +v('take') };
  });

  const practiceForm = (l?: Link) => {
    const pick = l ? (l.for ?? '') : firstDay();
    return `<fieldset class="lbpractice"><legend><b>${uiText('lesbrief.practiceFor')}</b></legend>
        <label class="field">${uiText('lesbrief.forLesson')} <select name="for">${days.map(d => `<option value="${d.day}"${d.day === pick ? ' selected' : ''}>${esc(isoDay(d.day))}${d.start ? ` · ${esc(d.start)}` : ''}</option>`).join('')}<option value=""${pick === '' || !days.some(d => d.day === pick) ? ' selected' : ''}>${uiText('lesbrief.nextLessonNoDate')}</option></select></label>
        <p class="small">${uiText('lesbrief.practiceHint')}</p>
        <div id="lbTasks"></div>
        ${items.length ? `<button class="sm" data-b="addtask">${icon('plus')} ${uiText('lesbrief.addTask')}</button>` : `<p class="small">${uiText('lesbrief.noSongs')}</p>`}
      </fieldset>`;
  };
  const takesForm = (l?: Link) => {
    if (l && !l.mine) return `<p class="small">${esc(tn('lesbrief.takesByMaker', l.takes.length))}</p>`;
    const on = new Map((l?.takes ?? []).map(t => [t.recording, t.kind as string]));
    return `<fieldset class="lbtakes"><legend class="small">${uiText('uiLiedjes.opnamesAlleenJeEigenUploads')}</legend>
        ${own.length ? own.map(t => takeRow(t, on.get(t.id) ?? '')).join('') : `<p class="small">${uiText('uiLiedjes.nogGeenEigenOpnamesNeem')}</p>`}
      </fieldset>
      <div id="lbConsent" hidden><label><input type="checkbox" name="consent"> ${uiText('uiLiedjes.deOudersVanAlleLeerlingen')}</label>
        <p class="small">${uiText('uiLiedjes.weBewarenDatJijDit')}</p></div>`;
  };
  const linkList = () => `<h3>${uiText('uiLiedjes.linksVanDezeSetlijst')}</h3>
      <ul class="pplinks" id="lbLinks">${links.map(l => `<li data-ref="${esc(l.ref)}"><span>${icon('link')} ${l.expires < now ? 'Verlopen' : `${uiText('venue.until')} ` + esc(day(l.expires))} · ${esc(summary(l))}${l.consent_at ? ` ${uiText('uiLiedjes.toestemmingBevestigdDoor')} ${esc(l.consent_by || 'onbekend')} ${uiText('uiLiedjes.op')} ${esc(day(l.consent_at))}` : ''}${l.check ? ` <b class="lbcheck">${uiText('lesbrief.checkNeeded')}</b>` : ''}</span>${app.me?.coach && !l.own ? `<span class="small">${esc(l.by)}</span>` : `<span class="row">${l.expires < now ? '' : `<button class="sm${l.check ? ' warn' : ''}" data-b="practice" data-ref="${esc(l.ref)}">${l.check ? uiText('lesbrief.checkList') : uiText('lesbrief.editList')}</button>`}<button class="sm" data-b="update" data-ref="${esc(l.ref)}" data-tip="${uiAttribute('uiLiedjes.naEenAndereToonsoortOp')}">${uiText('uiLiedjes.bijwerken')}</button><button class="sm" data-b="revoke" data-ref="${esc(l.ref)}">${uiText('firstchannel.withdraw')}</button></span>`}${l.own && l.expires >= now ? `<div class="lbinbox" data-inbox="${esc(l.ref)}">${inboxHtml(l.ref, inbox.get(l.ref))}</div>` : ''}</li>`).join('') || `<li class="small">${uiText('uiAgenda.nogGeenLinks')}</li>`}</ul>`;
  const preview = () => `<button class="sm" data-b="preview">${icon('eye')} ${uiText('lesbrief.preview')}</button><iframe id="lbPreview" class="lbpreview" sandbox="allow-same-origin" title="${uiAttribute('lesbrief.preview')}" hidden></iframe>`;

  const draw = () => {
    const l = editLink();
    if (l) {
      host.innerHTML = `
      <p class="small">${esc(uiText('lesbrief.editIntro', { until: day(l.expires) }))}</p>
      ${takesForm(l)}
      ${practiceForm(l)}
      ${preview()}
      <p class="row lbactions"><button class="pri" data-b="save">${icon('check')} ${uiText('lesbrief.save')}</button><button data-b="cancel">${uiText('lesbrief.back')}</button></p>`;
    } else host.innerHTML = `
      <p class="small">${uiText('uiLiedjes.voorDeLeerlingenEnOuders')}</p>
      <label class="field">${uiText('firstcard.when')} <input name="times" maxlength="120" placeholder="bv. dinsdag 15:00–16:00" value=""></label>
      <label class="field">${uiText('tabsheet.where')} <input name="place" maxlength="120" placeholder="bv. lokaal 3" value="${esc(set.place || '')}"></label>
      <p class="small">${uiText('uiLiedjes.geenNamenVanLeerlingenIn')}</p>
      <label><input type="checkbox" name="scat"> ${uiText('uiLiedjes.scatTekstOnderDeAkkoorden')}</label>
      <label class="field">${uiText('uiLiedjes.werkt')} <select name="days">${DAYS.map(([d, t]) => `<option value="${d}"${d === 90 ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      ${takesForm()}
      ${practiceForm()}
      ${preview()}
      <button class="pri" data-b="make">${icon('link')} ${uiText('uiAgenda.linkMaken')}</button>
      ${fresh ? `<p class="row"><input id="lbUrl" readonly value="${esc(fresh)}" aria-label="${uiAttribute('uiAgenda.nieuweLink')}"><button class="sm" data-b="copy">${icon('copy')} ${uiText('gigsub.copy')}</button></p><p class="small">${uiText('uiLiedjes.dezeLinkZieJeMaar')}</p>` : ''}
      ${linkList()}`;
    // The assignments need the recordings above to be drawn first.
    host.querySelector('#lbTasks')?.insertAdjacentHTML('beforeend', (l?.practice ?? []).map(taskRow).join(''));
    syncConsent();
  };
  // The consent tick: only for a recording of the lesson that is not on the link yet.
  function consentNeeded() {
    const had = new Set((editLink()?.takes ?? []).filter(t => t.kind === 'les').map(t => t.recording));
    return [...host.querySelectorAll<HTMLSelectElement>('.lbtake select')].some(s => s.value === 'les' && !had.has(+s.closest<HTMLElement>('[data-id]')!.dataset.id!));
  }
  function syncConsent() {
    const c = host.querySelector<HTMLElement>('#lbConsent');
    if (c) c.hidden = !consentNeeded();
  }
  const paintInbox = (ref: string) => {
    const el = host.querySelector<HTMLElement>(`[data-inbox="${CSS.escape(ref)}"]`);
    if (el) el.innerHTML = inboxHtml(ref, inbox.get(ref));
  };
  const loadInbox = async (ref: string) => {
    const x = await api<Inbox>('GET', `${base}/${encodeURIComponent(ref)}/inbox`, undefined, true);
    if (x.ok) { inbox.set(ref, x.j); paintInbox(ref) }
  };
  const loadInboxes = () => { for (const l of links) if (l.own && l.expires >= now) void loadInbox(l.ref) };
  draw();
  loadInboxes();
  const body = () => {
    const val = (n: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${n}"]`)?.value ?? '';
    const on = (n: string) => !!host.querySelector<HTMLInputElement>(`input[name="${n}"]`)?.checked;
    return { times: val('times'), place: val('place'), scat: on('scat'), days: +val('days') || 90, takes: pickedTakes(), consent: on('consent'), for: val('for'), rev, practice: readTasks() };
  };
  const reload = async () => {
    const x = await api<Panel>('GET', base, undefined, true);
    if (x.ok) ({ links, rev, items, days } = x.j);
  };
  host.addEventListener('change', async e => {
    const el = e.target as HTMLElement;
    if (el.matches('[data-inbox-switch]')) {
      const box = el as HTMLInputElement, ref = box.dataset.inboxSwitch!, on = box.checked;
      box.disabled = true;
      const x = await api<Inbox>('PUT', `${base}/${encodeURIComponent(ref)}/inbox`, { on });
      if (!x.ok) { box.checked = !on; box.disabled = false; toast(uiText('lbinbox.failed')); return }
      inbox.set(ref, x.j);
      const l = links.find(k => k.ref === ref);
      if (l) l.inbox_at = on ? Math.floor(Date.now() / 1000) : undefined;
      paintInbox(ref);
      host.querySelector<HTMLInputElement>(`[data-inbox-switch="${CSS.escape(ref)}"]`)?.focus();
      toast(on ? uiText('lbinbox.onToast') : uiText('lbinbox.offToast'), 4000, on ? 'nod' : undefined);
      return;
    }
    if (el.matches('.lbtake select')) {
      const s = el as HTMLSelectElement;
      s.closest('.lbtake')!.querySelector<HTMLElement>('.lbwhole')!.hidden = !s.value;
      syncConsent();
      // The play-along choices follow the recordings picked above.
      host.querySelectorAll<HTMLSelectElement>('.lbtask [data-f="take"]').forEach(x => { x.innerHTML = takeOptions(+x.value) });
    }
    if (el.matches('.lbtask [data-f="item"]')) {
      const row = el.closest<HTMLElement>('.lbtask')!, k = readTasks()[[...host.querySelectorAll('.lbtask')].indexOf(row)];
      row.outerHTML = taskRow({ ...k, section: '', bpm: 0 });
    }
  });
  host.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-b]');
    if (!b) return;
    if (b.dataset.b === 'addtask') {
      const tasks = host.querySelector('#lbTasks')!;
      if (tasks.children.length >= 12) { toast(uiText('lesbrief.tooMany')); return }
      tasks.insertAdjacentHTML('beforeend', taskRow({ item: items[0]?.item ?? 0 }));
      tasks.lastElementChild?.querySelector<HTMLSelectElement>('select')?.focus();
    }
    if (b.dataset.b === 'deltask') b.closest('.lbtask')?.remove();
    if (b.dataset.b === 'preview') {
      const l = editLink();
      const x = await api<{ html: string }>('POST', `${base}/voorbeeld`, { ...body(), ...(l ? { ref: l.ref, keep_takes: !l.mine } : {}) });
      if (!x.ok) { toast(uiText('lesbrief.previewFailed')); return }
      const f = host.querySelector<HTMLIFrameElement>('#lbPreview')!;
      f.srcdoc = x.j.html;
      f.hidden = false;
      f.scrollIntoView({ block: 'nearest' });
    }
    if (b.dataset.b === 'make') {
      const q: Record<string, unknown> & ReturnType<typeof body> = body();
      const les = q.takes.some(t => t.kind === 'les');
      if (les && !q.consent) { toast(uiText('uiLiedjes.vinkEerstAanDatDe')); return }
      const grips = await keyGrips(set.id);
      if (!grips) { toast(uiText('uiLiedjes.deSetlijstLadenLukteNiet')); return }
      if (!q.practice.length) q.for = '';
      const m = await api<{ url: string; ref: string; expires: number }>('POST', base, { ...q, grips });
      if (!m.ok) {
        // With the consent ticked, a conflict is the setlist that changed meanwhile.
        if (m.status === 409 && q.practice.length && (!les || q.consent)) { const keep = readTasks(); await reload(); draw(); host.querySelector('#lbTasks')!.innerHTML = keep.map(taskRow).join(''); toast(uiText('lesbrief.setChanged')); return }
        toast(m.status === 409 ? uiText('uiLiedjes.eenOpnameVanDeLes') : uiText('firstday.noLink')); return
      }
      fresh = m.j.url;
      await reload();
      draw();
      loadInboxes();
      if (await copy(fresh)) toast(uiText('context.copied'), 2500, 'nod');
    }
    if (b.dataset.b === 'practice') { editing = b.dataset.ref!; fresh = ''; draw(); host.querySelector<HTMLElement>('select[name=for]')?.focus() }
    if (b.dataset.b === 'cancel') { editing = ''; draw() }
    if (b.dataset.b === 'save') {
      const q = body(), l = editLink()!;
      const fresh409 = consentNeeded();
      if (fresh409 && !q.consent) { toast(uiText('uiLiedjes.vinkEerstAanDatDe')); return }
      const put: Record<string, unknown> = { for: q.for, rev, practice: q.practice, consent: q.consent };
      if (l.mine) put.takes = q.takes;
      const d = await api('PUT', `${base}/${encodeURIComponent(editing)}/oefenen`, put);
      if (!d.ok) {
        if (d.status === 409) { const keep = readTasks(); await reload(); draw(); host.querySelector('#lbTasks')!.innerHTML = keep.map(taskRow).join(''); toast(uiText('lesbrief.setChanged')); return }
        toast(uiText('lesbrief.saveFailed')); return
      }
      await reload();
      editing = '';
      draw();
      toast(uiText('lesbrief.saved'), 3000, 'nod');
    }
    if (b.dataset.b === 'update') {
      const grips = await keyGrips(set.id);
      const d = grips && await api('PUT', `${base}/${encodeURIComponent(b.dataset.ref!)}`, { grips });
      toast(d && d.ok ? uiText('uiLiedjes.lesbriefBijgewerktDeGrepenStaan') : uiText('uiLiedjes.bijwerkenLukteNiet'), 4000, d && d.ok ? 'nod' : undefined);
    }
    if (b.dataset.b === 'pupilerase' || b.dataset.b === 'pupilblock') {
      const g = b.closest<HTMLElement>('.lbpupil')!, ref = b.dataset.ref!, name = g.dataset.label || '', erase = b.dataset.b === 'pupilerase';
      arm(b, erase ? uiText('lbinbox.erasePupilSure', { name }) : uiText('lbinbox.blockSure'), async () => {
        const url = `${base}/${encodeURIComponent(ref)}/inbox/pupils/${g.dataset.pupil}${erase ? '' : '/block'}`;
        const d = await api(erase ? 'DELETE' : 'POST', url);
        if (!d.ok && d.status !== 404) { toast(uiText('lbinbox.failed')); return }
        await loadInbox(ref);
        toast(erase ? uiText('lbinbox.erased', { name }) : uiText('lbinbox.blockedToast'), 4000, 'nod');
      });
    }
    if (b.dataset.b === 'inboxerase') {
      const ref = b.dataset.ref!;
      arm(b, uiText('lbinbox.eraseAllSure'), async () => {
        const x = await api<Inbox>('PUT', `${base}/${encodeURIComponent(ref)}/inbox`, { on: false, erase: true });
        if (!x.ok) { toast(uiText('lbinbox.failed')); return }
        inbox.set(ref, x.j);
        paintInbox(ref);
        toast(uiText('lbinbox.allErased'), 4000, 'nod');
      });
    }
    if (b.dataset.b === 'copy' && await copy(fresh)) toast(uiText('context.copied'), 2500, 'nod');
    if (b.dataset.b === 'revoke') {
      const ref = b.dataset.ref!;
      arm(b, uiText('uiAgenda.echtIntrekken'), async () => {
        const d = await api('DELETE', `${base}/${encodeURIComponent(ref)}`);
        if (d.ok || d.status === 404) { links = links.filter(l => l.ref !== ref); fresh = ''; draw(); toast(uiText('uiAgenda.linkIngetrokkenHijWerktNiet'), 4000, 'nod') }
        else toast(uiText('uiAgenda.intrekkenLukteNiet'));
      });
    }
  });
}
