// A committee's programme (J16, S39): a buurtfeest, studentenvereniging or
// café runs an afternoon with several bands, a time schedule and volunteers,
// on every server (band leader's decision, 23 Dec 2026). It lives on /avond
// under the organiser's code (or a commissielink, /avond/commissie/<token>)
// as one mode of a request (store/programme.go). On a phone the page has
// three tabs, Tijdschema, Vrijwilligers and Draaiboek; at 1000 px and wider
// they sit side by side. Bands, volunteers and the sound person get server
// pages (server/programmepages.go): the committee copies or shares their
// links, Akkoord sends nothing.
import { api, esc, toast, mascot, copy, actToast, $ } from './core.ts';
import { icon } from './icons.ts';
import { t as tr } from './i18n.ts';
import { bindDateWords, bindTimeWords } from './datewords.ts';
import { cardHtml, CARD_CSS, KIND, PRESENT, eveningDay, euro, type EveningCard } from './afspraken.ts';
import { solve } from './pow.ts';
import { inOrder, overlaps, rowName, stateText, dmText, openText, tasksInOrder, uitloopOpen, nowRow, shifted, type Programme, type Slot, type Task } from './programmaplan.ts';

export interface ProgKey { code?: string; request?: number; link?: string }
interface Ask { slug: string; name: string; region?: string }
interface View extends Programme {
  owner: boolean; mediator: boolean; tokens: Record<string, string>; notified?: number; card?: EveningCard;
  brings_list: string[]; today: string; now: string; bands?: Ask[];
}
interface FormData0 { bits: number; challenge: string; min_seconds: number; kinds: [string, string][]; present: [string, string][]; regions: { id: string; name: string }[]; slots_max?: number }

const TASK: Record<string, string> = { bar: 'prog.taskBar', munten: 'prog.taskMunten', deur: 'prog.taskDeur', opbouw: 'prog.taskOpbouw', afbouw: 'prog.taskAfbouw', geluid: 'prog.taskGeluid', podiumhulp: 'prog.taskPodiumhulp', ehbo: 'prog.taskEhbo', kinderhoek: 'prog.taskKinderhoek' };
const TASKS = Object.keys(TASK);
const TAB: Record<string, string> = { tijd: 'prog.tabTijd', hulp: 'prog.tabHulp', boek: 'prog.tabBoek' };
const HINT: Record<string, string> = { helpen: 'prog.hintHelpen', draaiboek: 'prog.hintDraaiboek', commissie: 'prog.hintCommissie' };
const BRING: Record<string, string> = { drumstel: 'bill.bringDrums', basversterker: 'bill.bringBassAmp', gitaarversterker: 'bill.bringGuitarAmp', pa: 'bill.bringPa', toetsen: 'bill.bringKeys', monitors: 'bill.bringMonitors', licht: 'bill.bringLight' };

export const PROG_CSS = `
.prwrap{max-width:760px;margin:0 auto;padding:16px;display:grid;gap:12px;align-content:start}
.prwrap section,.prcol{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:10px;min-width:0;align-content:start}
.prwrap h2{margin:0;display:flex;gap:10px;align-items:center;overflow-wrap:anywhere}.prwrap h3{margin:0;font-size:16px}.prwrap p{margin:0}
.prwrap :is(input,select,textarea){font-size:16px;min-height:44px;box-sizing:border-box;max-width:100%}
.prwrap textarea{min-height:88px;width:100%}
.prtabs{display:flex;gap:4px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg);z-index:1}
.prtabs button{flex:1;min-height:44px;border:0;border-bottom:3px solid transparent;border-radius:0;background:none;font-weight:600;color:var(--mut)}
.prtabs button[aria-selected=true]{color:var(--accent-text);border-bottom-color:var(--accent-text)}
.prcols{display:grid;gap:12px}
.prcol.off{display:none}
#avWrap:has(.prwrap){max-width:none;padding:0;display:block}
#prMake{max-width:760px;margin:0 auto}
.prtick{display:flex!important;gap:8px;align-items:center;min-height:44px;width:100%;box-sizing:border-box;grid-column:1/-1}.prtick input{margin:0;flex:none}.prtick span{flex:1;min-width:0}
@media(min-width:1000px){.prwrap{max-width:1500px}.prtabs{display:none}.prcols{grid-template-columns:5fr 4fr 4fr;align-items:start}.prcol.off{display:grid}}
.prrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.prrows{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.prrows>li{border:1px solid var(--line);border-radius:12px;padding:8px 10px;display:grid;gap:4px}
.prrows>li.now{border-color:var(--accent-text);box-shadow:inset 3px 0 0 var(--accent-text)}
.prrows>li[data-kind=soundcheck]{background:color-mix(in srgb,var(--card) 85%,var(--line))}
.prhead{display:grid;grid-template-columns:6.5em minmax(0,1fr) auto;gap:8px;align-items:center;min-height:44px;width:100%;background:none;border:0;padding:0;text-align:left;font:inherit;color:inherit;cursor:pointer;white-space:normal;height:auto}
.prhead>*{min-width:0;overflow-wrap:anywhere}
.prhead time{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.prhead .was{display:block;font-size:12px;color:var(--mut);text-decoration:line-through;font-weight:400}
.prname{overflow-wrap:anywhere;min-width:0}
.prst{font-size:13px;padding:2px 8px;border-radius:99px;border:1px solid var(--line);white-space:nowrap}
.prst.ok{border-color:light-dark(#2f7d4a,#7fd39a);color:light-dark(#2f7d4a,#7fd39a)}.prst.warn{border-color:light-dark(#a11e18,#ff9789);color:light-dark(#a11e18,#ff9789)}.prst.wait{color:var(--accent-text);border-color:var(--accent-text)}
.prwarn{font-size:13px;color:light-dark(#a11e18,#ff9789)}
.predit{display:grid;gap:8px;border-top:1px solid var(--line);padding-top:8px}
.predit .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(130px,100%),1fr));gap:6px 10px}
.predit label{display:grid;gap:4px;font-weight:600}
.prwho{display:grid;gap:6px}.prwho>button{justify-content:flex-start;min-height:44px}
.prdm{font-size:15px}
.prtasks{width:100%;border-collapse:collapse}.prtasks td{border-top:1px solid var(--line);padding:8px 4px;vertical-align:top}
.prnames{list-style:none;margin:4px 0;padding:0;display:grid;gap:2px}.prnames li{display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-height:36px}
.prchips{display:flex;flex-wrap:wrap;gap:6px}.prchips label{display:inline-flex;gap:6px;align-items:center;min-height:40px;padding:0 10px;border:1px solid var(--line);border-radius:99px}
.prchips input{min-height:0}
.prlate{font-weight:700;color:var(--accent-text)}
.prtag{font-size:12px;padding:1px 8px;border-radius:99px;background:var(--accent-text);color:var(--card);font-weight:700}
.prmore summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600}
.prmore[open]{display:grid;gap:10px}
.prlog{font-size:13px;color:var(--mut);margin:0;padding-left:18px}
.prwrap .danger{color:light-dark(#a11e18,#ff9789);border-color:currentColor}
@media(max-width:700px){.prwrap{padding:8px}.prhead{grid-template-columns:max-content minmax(0,1fr)}.prhead .prst{grid-column:2;justify-self:start}}
.avwords{grid-column:1/-1;display:block;color:var(--mut);min-height:1.3em}
${CARD_CSS}`;
let styled = false;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = PROG_CSS; document.head.append(s) }

const span = (a: string, b: string) => a && b ? `${a}–${b}` : a || tr('prog.timeFollows');
const origin = () => location.origin;
const linkOf = (kind: string, tok: string) => `${origin()}/avond/${kind}/${tok}`;

async function share(text: string) {
  if ('share' in navigator) { try { await navigator.share({ text }); return } catch { /* cancelled: copy instead */ } }
  toast(await copy(text) ? tr('prog.copied') : tr('copy.codeAbove'));
}

// ---------- Programma maken ----------

let work: Promise<string> | null = null, form: FormData0 | null = null, fetched = 0;

/** The one-screen form. Same proof of work, honeypot and limits as a request. */
export async function drawProgrammeForm(root: HTMLElement, code: string, done: (code: string) => void, back: () => void) {
  style();
  root.innerHTML = `<section><p class="small">${tr('firstguide.loading')}</p></section>`;
  const r = await api<FormData0>('GET', '/api/avond/form', undefined, true);
  if (!r.ok) { root.innerHTML = `<section><p>${tr('common.offline')}</p></section>`; return }
  form = r.j; fetched = Date.now(); work = solve(form.challenge, form.bits);
  const tomorrow = new Date(Date.now() + 864e5);
  const min = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const max = form.slots_max ?? 8;
  root.innerHTML = `<div class="prwrap"><section id="prMake"><h2 id="avH">${icon('calendar')} ${tr('prog.makeH')}</h2>
    <p>${tr('prog.makeLead')}</p>
    <form id="avForm" autocomplete="on">
      <fieldset><legend>${tr('firstcard.when')}</legend>
        <div class="avgrid"><label for="avDay">${tr('setlist.date')}</label><input id="avDay" name="day" type="date" min="${min}" required aria-describedby="avDayWords">
          <label for="avStart">${tr('live.from')}</label><input id="avStart" name="start" type="time" value="14:00" required>
          <label for="avEnd">${tr('firstday.end')}</label><input id="avEnd" name="end" type="time" value="18:00" required>
          <span class="small avwords" id="avDayWords"></span></div>
      </fieldset>
      <fieldset><legend>${tr('tabsheet.where')}</legend>
        <label for="avPlace">${tr('uiAgenda.naamVanDePlekHet')}</label><input id="avPlace" name="place" maxlength="80">
        <div class="avgrid"><label for="avTown">${tr('firstday.place')}</label><input id="avTown" name="town" maxlength="60" required>
          <label for="avRegion">${tr('firstsub.region')}</label><select id="avRegion" name="region" required><option value="">${tr('uiAgenda.kies')}</option>${form.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>
        <div class="avgrid"><label><input type="radio" name="indoor" value="1"> ${tr('uiAgenda.binnen')}</label><label><input type="radio" name="indoor" value="0" checked> ${tr('prog.outside')}</label></div>
        <p class="small">${tr('prog.addressLater')}</p>
      </fieldset>
      <fieldset><legend>${tr('uiAgenda.watVoorAvond')}</legend>
        <div class="avgrid"><label for="avKind">${tr('firstday.type')}</label><select id="avKind" name="kind">${form.kinds.map(([k, l]) => `<option value="${esc(k)}"${k === 'buurtfeest' ? ' selected' : ''}>${esc(KIND[k] ?? l)}</option>`).join('')}</select>
          <label for="avTitle">${tr('prog.titleField')}</label><input id="avTitle" name="title" maxlength="80"></div>
        <label for="avSlots">${tr('prog.howMany')}</label>
        <div class="prrow"><button type="button" data-step="-1" aria-label="${esc(tr('prog.fewerSets'))}">${icon('down')}</button><input id="avSlots" name="slots" type="number" min="1" max="${max}" value="3" inputmode="numeric" style="width:5em;text-align:center"><button type="button" data-step="1" aria-label="${esc(tr('prog.moreSets'))}">${icon('up')}</button></div>
      </fieldset>
      <fieldset><legend>${tr('uiAgenda.watIsErAl')}</legend>
        <div class="avchecks">${form.present.map(([k, l]) => `<label><input type="checkbox" name="present" value="${esc(k)}"> ${esc(PRESENT[k] ?? l)}</label>`).join('')}</div>
      </fieldset>
      <fieldset><legend>${tr('uiAgenda.wieBenJe')}</legend>
        <div class="avgrid"><label for="avName">${tr('set.name')}</label><input id="avName" name="name" maxlength="60" required autocomplete="name">
          <label for="avOrg">${tr('prog.org')}</label><input id="avOrg" name="org" maxlength="80" autocomplete="organization"></div>
        <label for="avPhone">${tr('uiAgenda.telefoon')}</label><input id="avPhone" name="phone" type="tel" maxlength="20" required autocomplete="tel">
        <label class="prtick"><input type="checkbox" name="share_contact" id="avShare"><span>${tr('prog.shareTick')}</span></label>
        <label class="prtick"><input type="checkbox" name="adult" id="avAdult"><span>${tr('uiAgenda.ikBen18OfOuder')}</span></label>
      </fieldset>
      <div class="hp" aria-hidden="true"><label for="avSite">${tr('uiAgenda.website')}</label><input id="avSite" name="website" tabindex="-1" autocomplete="off"></div>
      <div class="prrow"><button class="pri" id="avSend">${icon('check')} ${tr('prog.make')}</button><button type="button" id="prBack">${tr('context.back')}</button></div>
      <div id="avMsg" role="alert"></div>
    </form></section></div>`;
  const slots = $<HTMLInputElement>('avSlots');
  root.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(b => b.onclick = () => { slots.value = String(Math.min(max, Math.max(1, (+slots.value || 1) + +b.dataset.step!))) });
  $('prBack').onclick = back;
  $<HTMLFormElement>('avForm').onsubmit = e => { e.preventDefault(); void sendForm(code, done) };
  bindDateWords($<HTMLInputElement>('avDay'), $('avDayWords'), $<HTMLInputElement>('avStart'), $<HTMLInputElement>('avEnd'));
}

async function sendForm(code: string, done: (code: string) => void, retry = true) {
  const f = $<HTMLFormElement>('avForm'), btn = $<HTMLButtonElement>('avSend'), msg = $('avMsg');
  const fd = new FormData(f), v = (n: string) => String(fd.get(n) ?? '');
  if (!fd.get('adult')) { msg.textContent = tr('uiAgenda.eenAanvraagKanAlleenAls'); return }
  btn.disabled = true;
  msg.textContent = tr('prog.working');
  try {
    const nonce = await work!;
    const wait = form!.min_seconds * 1000 - (Date.now() - fetched);
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 200));
    const body = { code, challenge: form!.challenge, nonce, website: v('website'), kind: v('kind'), title: v('title'), day: v('day'), start: v('start'), end: v('end'),
      place: v('place'), town: v('town'), region: v('region'), indoor: v('indoor') === '1', present: fd.getAll('present').map(String), slots: +v('slots') || 1,
      name: v('name'), org: v('org'), phone: v('phone'), adult: true, share_contact: !!fd.get('share_contact') };
    const r = await api<{ code: string; request: number }>('POST', '/api/avond/programma', body, true);
    if (r.ok) { mascot('nod'); done(r.j.code); return }
    if (r.j?.pow && retry) {
      const g = await api<FormData0>('GET', '/api/avond/form', undefined, true);
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await sendForm(code, done, false); return }
    }
    const field: Record<string, string> = { day: tr('uiAgenda.kiesEenDatumVanafMorgen'), start: tr('uiAgenda.vulEenBeginEnEindtijd'), town: tr('uiAgenda.vulDePlaatsInEn'),
      phone: tr('uiAgenda.vulJeNaamEnEen'), adult: tr('uiAgenda.eenAanvraagKanAlleenAls'), slots: tr('uiAgenda.kijkDeGetallenNogEven'), kind: tr('uiAgenda.kiesWatVoorAvondHet') };
    msg.textContent = r.status === 404 ? tr('uiAgenda.dezeCodeWerktNietMeer') : r.status === 429 ? tr('uiAgenda.teVeelAanvragenVanafDit')
      : field[r.j?.field] ?? (!r.status || r.status >= 500 ? tr('common.offline') : tr('uiAgenda.versturenLukteNietKijkDe'));
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}

// ---------- the committee's page ----------

let tab: 'tijd' | 'hulp' | 'boek' = 'tijd';
let editing = 0, editingTask = -1;
let panel = '';

/** The committee's programme. foot draws the code's own actions (owner only). */
let drawSeq = 0;
export async function drawProgramme(root: HTMLElement, key: ProgKey, head = '', foot?: (el: HTMLElement, v: View) => void, again?: View) {
  style();
  const seq = ++drawSeq;
  let v: View;
  if (again) v = again;
  else {
    const r = await api<View>('POST', '/api/avond/programma/view', key, true);
    // another programme was picked meanwhile: that draw wins
    if (!root.isConnected || seq !== drawSeq) return;
    if (!r.ok) { root.innerHTML = `<div class="prwrap"><section><h2 id="avH">${icon('calendar')} ${tr('prog.goneH')}</h2><p id="prGone">${tr(r.status === 429 ? 'common.tooMany' : r.status === 404 ? 'prog.goneLead' : 'common.offline')}</p><a class="btn" href="/avond">${tr('uiAgenda.verderMetEenCode')}</a></section></div>`; return }
    v = r.j;
  }
  const redraw = (nv?: View) => drawProgramme(root, key, head, foot, nv);
  const post = async (action: string, body: object = {}, ok?: (nv: View) => void) => {
    const x = await api<View>('POST', '/api/avond/programma/' + action, { ...key, rev: v.rev, ...body }, true);
    if (x.ok) { mascot('nod'); ok?.(x.j); await redraw(x.j); return x.j }
    toast(x.status === 409 && x.j?.stale ? tr('uiAgenda.erIsIntussenIetsVeranderd') : x.status === 409 && x.j?.code === 'taken' ? tr('prog.taken')
      : x.status === 409 ? tr('prog.noMediator') : x.status === 429 ? tr('common.tooMany') : x.status === 403 ? tr('prog.ownerOnly') : tr('uiAgenda.datLukteNietProbeerHet'), 6000, 'shake');
    if (x.status === 409) setTimeout(() => void redraw(), 800);
    return null;
  };
  const rows = inOrder(v.slots, v.start), sets = rows.filter(r => r.kind === 'optreden');
  const yes = sets.filter(s => ['ja', 'bevestigd', 'naam'].includes(s.state)).length;
  const late = v.uitloop ? `<p class="prlate" id="prLate" role="status">${tr('prog.late', { n: v.uitloop })}</p>` : '';
  const sub = `${esc(KIND[v.kind] ?? v.kind)} · ${esc(eveningDay(v.day))} · ${esc(v.start)}–${esc(v.end)} · ${esc([v.place, v.town].filter(Boolean).join(', '))}`;
  const gone = !!v.cancelled_at;
  root.innerHTML = `<div class="prwrap">${head}
    <section id="prHeader"><h2 id="avH">${icon('calendar')} <span id="prTitle">${esc(v.title)}</span></h2>
      <p class="small" id="prSub">${sub}</p>${v.org ? `<p class="small">${esc(v.org)}</p>` : ''}
      ${gone ? `<p class="avstate" id="avState" data-state="afgezegd">${tr('uiAgenda.afgezegd')}</p>` : `<p id="prCount">${tr('prog.count', { yes, n: sets.length })}</p>`}
      ${!v.owner ? `<p class="small" id="prViaLink">${tr('prog.viaCommitteeLink')}</p>` : ''}${late}
    </section>
    <div class="prtabs" role="tablist" id="prTabs">${(['tijd', 'hulp', 'boek'] as const).map(k => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}" aria-controls="pr-${k}">${tr(TAB[k])}</button>`).join('')}</div>
    <div class="prcols">
      <div class="prcol${tab !== 'tijd' ? ' off' : ''}" id="pr-tijd" role="tabpanel">${scheduleHtml(v, rows)}</div>
      <div class="prcol${tab !== 'hulp' ? ' off' : ''}" id="pr-hulp" role="tabpanel">${helpersHtml(v)}</div>
      <div class="prcol${tab !== 'boek' ? ' off' : ''}" id="pr-boek" role="tabpanel">${runHtml(v, rows)}</div>
    </div>
    ${v.card ? `<details class="prmore" id="prCard"${v.card.waiting && v.card.lines.some(l => l.party === 'band') ? ' open' : ''}><summary>${tr('prog.cardH')}</summary>${cardHtml(v.card, { mine: l => l.party === 'organisator', canConfirm: l => l.party === 'organisator' && !gone, links: true })}</details>` : ''}
    ${moreHtml(v)}
    <div id="prFoot"></div></div>`;
  if (foot && v.owner) foot($('prFoot'), v);
  root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab as typeof tab; void redraw(v) });

  // Tijdschema
  const toggle = (name: string) => { panel = panel === name ? '' : name; void redraw(v) };
  root.querySelector('#prVerdelen')?.addEventListener('click', () => toggle('verdelen'));
  root.querySelector('#prSoundcheck')?.addEventListener('click', () => toggle('soundcheck'));
  root.querySelectorAll<HTMLButtonElement>('[data-ombouw]').forEach(b => b.onclick = () => { panel = ''; void post('verdelen', { changeover: +b.dataset.ombouw! }) });
  root.querySelectorAll<HTMLButtonElement>('[data-sc]').forEach(b => b.onclick = () => { panel = ''; void post('soundcheck', { minutes: +b.dataset.sc! }) });
  root.querySelector('#prOnderdeel')?.addEventListener('click', () => void post('slot', { slot: { kind: 'onderdeel', label: tr('prog.newPart') } }, nv => { editing = Math.max(...nv.slots.map(s => s.id)) }));
  root.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(b => b.onclick = () => { editing = editing === +b.dataset.edit! ? 0 : +b.dataset.edit!; panel = ''; void redraw(v) });
  const ed = root.querySelector<HTMLFormElement>('#prRows form.predit[data-slot]');
  if (ed) bindEditor(ed, v, post, redraw);

  // Vrijwilligers
  root.querySelector('#prTaskAdd')?.addEventListener('click', () => { editingTask = editingTask === 0 ? -1 : 0; void redraw(v) });
  root.querySelectorAll<HTMLButtonElement>('[data-task-edit]').forEach(b => b.onclick = () => { editingTask = editingTask === +b.dataset.taskEdit! ? -1 : +b.dataset.taskEdit!; void redraw(v) });
  const tf = root.querySelector<HTMLFormElement>('#prTaskForm');
  if (tf) {
    // The browser's own time field may show 02:00 PM: the day and times also read in words beside it (W57).
    bindTimeWords(v.day, tf.querySelector<HTMLElement>('#prTaskWords'), tf.querySelector<HTMLInputElement>('[name=start]'), tf.querySelector<HTMLInputElement>('[name=end]'));
    tf.querySelectorAll<HTMLInputElement>('[name=chip]').forEach(c => c.onchange = () => { const other = c.value === 'anders'; tf.querySelector<HTMLElement>('#prTaskOther')!.hidden = !other; if (!other) tf.querySelector<HTMLInputElement>('[name=label]')!.value = tr(TASK[c.value]) });
    tf.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(tf), g = (n: string) => String(fd.get(n) ?? '');
      if (!g('label').trim()) { toast(tr('prog.taskNeedsName'), 4000, 'shake'); return }
      void post('task', { task: { id: editingTask, label: g('label'), start: g('start'), end: g('end'), places: +g('places') || 1, info: g('info') } }, () => { editingTask = -1 });
    };
    tf.querySelector('[data-task-remove]')?.addEventListener('click', () => {
      const id = editingTask;
      void post('task-remove', { task: id }, () => { editingTask = -1; actToast(tr('prog.taskRemoved'), [{ label: tr('prog.undo'), run: () => post('task-remove', { task: id, restore: true }) }]) });
    });
    tf.querySelector('[data-task-cancel]')?.addEventListener('click', () => { editingTask = -1; void redraw(v) });
  }
  root.querySelectorAll<HTMLFormElement>('[data-name-add]').forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const name = f.querySelector<HTMLInputElement>('input')!.value.trim();
    if (name) void post('name', { task: +f.dataset.nameAdd!, name });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-name-remove]').forEach(b => b.onclick = () => {
    const id = +b.dataset.nameRemove!;
    void post('name-remove', { name_id: id }, () => actToast(tr('prog.nameRemoved', { name: b.dataset.name ?? '' }), [{ label: tr('prog.undo'), run: () => post('name-remove', { name_id: id, restore: true }) }]));
  });
  const linkBox = async (kind: 'helpen' | 'draaiboek' | 'commissie') => {
    if (!v.tokens[kind]) { const nv = await api<View>('POST', '/api/avond/programma/link', { ...key, kind }, true); if (!nv.ok) { toast(tr('uiAgenda.datLukteNietProbeerHet'), 5000, 'shake'); return } v = nv.j }
    panel = kind; await redraw(v);
  };
  root.querySelector('#prHelpLink')?.addEventListener('click', () => void linkBox('helpen'));
  root.querySelector('#prDraaiLink')?.addEventListener('click', () => void linkBox('draaiboek'));
  root.querySelectorAll<HTMLButtonElement>('[data-share]').forEach(b => b.onclick = () => void share($<HTMLTextAreaElement>(b.dataset.share!).value));
  root.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach(b => b.onclick = async () => toast(await copy($<HTMLTextAreaElement>(b.dataset.copy!).value) ? tr('prog.copied') : tr('copy.codeAbove')));
  root.querySelectorAll<HTMLButtonElement>('[data-renew]').forEach(b => b.onclick = () => void post('link', { kind: b.dataset.renew, renew: true }, () => toast(tr('prog.renewed'))));
  root.querySelectorAll<HTMLButtonElement>('[data-revoke]').forEach(b => b.onclick = () => void post('link-revoke', { kind: b.dataset.revoke }, () => { panel = ''; toast(tr('prog.revoked')) }));
  root.querySelector('#prOpenText')?.addEventListener('click', async () => {
    const text = openText(v.tasks, v.tokens.helpen ? linkOf('helpen', v.tokens.helpen) : '', (k, p) => tr(k, p));
    await share(text || tr('prog.allFull'));
  });

  // Draaiboek
  root.querySelectorAll<HTMLButtonElement>('[data-uitloop]').forEach(b => b.onclick = () => void post('uitloop', { minutes: b.dataset.uitloop === '0' ? 0 : v.uitloop + +b.dataset.uitloop! }));
  root.querySelector('#prPrint')?.addEventListener('click', () => window.open(linkOf('draaiboek', v.tokens.draaiboek), '_blank', 'noopener'));

  // the card
  root.querySelectorAll<HTMLButtonElement>('#prCard [data-confirm]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const x = await api('POST', '/api/avond/programma/confirm', { ...key, line: +b.dataset.confirm!, rev: v.card!.rev }, true);
    if (!x.ok) toast(tr('uiAgenda.erIsIntussenIetsVeranderd'), 5000, 'shake'); else mascot('nod');
    void redraw();
  });

  // ⋯
  const cf = root.querySelector<HTMLFormElement>('#prContact');
  if (cf) cf.onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(cf);
    void post('contact', { title: String(fd.get('title') ?? ''), address: String(fd.get('address') ?? ''), ...(v.owner ? { share: !!fd.get('share') } : {}) }, () => toast(tr('firstsub.saved')));
  };
  root.querySelector('#prCommLink')?.addEventListener('click', () => void linkBox('commissie'));
  const ny = root.querySelector<HTMLFormElement>('#prNextYear');
  bindDateWords(ny?.querySelector<HTMLInputElement>('input') ?? null, root.querySelector<HTMLElement>('#prNextWords'));
  if (ny) ny.onsubmit = async e => {
    e.preventDefault();
    const day = ny.querySelector<HTMLInputElement>('input')!.value;
    if (!day) return;
    const x = await api<{ request: number }>('POST', '/api/avond/programma/volgend-jaar', { ...key, day }, true);
    if (!x.ok) { toast(tr('uiAgenda.datLukteNietProbeerHet'), 5000, 'shake'); return }
    mascot('nod'); toast(tr('prog.nextMade'));
    key.request = x.j.request;
    await drawProgramme(root, key, head, foot);
  };
}

function scheduleHtml(v: View, rows: Slot[]): string {
  const ov = overlaps(v.slots, v.start);
  const now = nowRow(v.slots, v, v.today, v.now);
  const sets = rows.filter(r => r.kind === 'optreden');
  const li = (r: Slot) => {
    const st = r.kind === 'optreden' ? stateText(r, (k, p) => tr(k, p)) : null;
    const sh = shifted(r, v, v.today, v.now);
    const warn = ov.get(r.id)?.map(id => rowName(v.slots.find(x => x.id === id)!, v.slots, (k, p) => tr(k, p))).join(', ');
    return `<li data-row="${r.id}" data-kind="${r.kind}" data-state="${esc(r.state)}"${r.id === now ? ' class="now"' : ''}>
      <button type="button" class="prhead" data-edit="${r.id}" aria-expanded="${editing === r.id}"><time>${esc(span(sh.start, sh.end))}${sh.moved ? `<span class="was">${esc(span(r.start, r.end))}</span>` : ''}</time>
        <span class="prname"><b>${esc(rowName(r, v.slots, (k, p) => tr(k, p)))}</b>${r.id === now ? ` <span class="prtag">${tr('prog.now')}</span>` : ''}${st?.detail && r.band !== st.detail ? `<span class="small"> · ${esc(st.detail)}</span>` : ''}${r.kind === 'optreden' && r.fee ? `<span class="small"> · ${esc(euro(r.fee))}</span>` : ''}</span>
        ${st ? `<span class="prst ${st.tone}">${esc(st.word)}</span>` : ''}</button>
      ${warn ? `<p class="prwarn">${tr('prog.overlaps', { list: warn })}</p>` : ''}
      ${editing === r.id ? editorHtml(v, r) : ''}</li>`;
  };
  return `<h3>${icon('calendar')} ${tr('prog.tabTijd')}</h3>
    <p class="small" id="prBounds">${tr('prog.bounds', { start: v.start, end: v.end })}</p>
    <div class="prrow"><button type="button" id="prVerdelen" aria-expanded="${panel === 'verdelen'}">${tr('prog.distribute')}</button><button type="button" id="prOnderdeel">${icon('plus')} ${tr('prog.addPart')}</button><button type="button" id="prSoundcheck" aria-expanded="${panel === 'soundcheck'}">${icon('plus')} ${tr('prog.addSoundcheck')}</button></div>
    ${panel === 'verdelen' ? `<div class="predit" id="prVerdeelPanel"><b>${tr('prog.changeover')}</b><div class="prrow">${[10, 15, 20, 30].map(n => `<button type="button" data-ombouw="${n}">${n} min</button>`).join('')}</div><p class="small">${tr('prog.changeoverHint')}</p></div>` : ''}
    ${panel === 'soundcheck' ? `<div class="predit" id="prSoundPanel"><b>${tr('prog.soundLength')}</b><div class="prrow">${[15, 20, 30].map(n => `<button type="button" data-sc="${n}">${n} min</button>`).join('')}</div><p class="small">${tr('prog.soundHint')}</p></div>` : ''}
    <ol class="prrows" id="prRows">${rows.map(li).join('')}</ol>
    ${!sets.length ? `<p class="small">${tr('prog.noSets')}</p>` : ''}`;
}

function editorHtml(v: View, r: Slot): string {
  const set = r.kind === 'optreden';
  const free = set && ['', 'kanniet'].includes(r.state);
  const day = eveningDay(v.day);
  const dm = r.link ? dmText(v, r, day, linkOf('plek', r.link), (k, p) => tr(k, p)) : '';
  const bands = (v.bands ?? []);
  return `<form class="predit" data-slot="${r.id}">
    <div class="grid"><label>${tr('live.from')}<input type="time" name="start" value="${esc(r.start)}" aria-describedby="prRowWords${r.id}"></label><label>${tr('firstday.end')}<input type="time" name="end" value="${esc(r.end)}" aria-describedby="prRowWords${r.id}"></label>
      ${r.kind === 'onderdeel' ? `<label>${tr('prog.partName')}<input name="label" maxlength="80" value="${esc(r.label)}" required></label>` : ''}
      ${set ? `<label>${tr('prog.fee')}<input type="number" name="fee" min="0" step="5" inputmode="numeric" value="${r.fee ? r.fee / 100 : ''}"></label>` : ''}
      <span class="small avwords" id="prRowWords${r.id}"></span></div>
    <div class="prrow"><button class="pri" data-save>${tr('firstcard.save')}</button>${!r.line ? `<button type="button" data-remove>${icon('x')} ${tr('prog.remove')}</button>` : ''}<button type="button" data-close>${tr('context.back')}</button></div>
    ${set && r.state === 'uitgenodigd' || set && r.state === 'geenantwoord' ? `<label for="prDm${r.id}">${tr('prog.dmLabel')}</label><textarea readonly class="prdm" id="prDm${r.id}">${esc(dm)}</textarea>
      <div class="prrow"><button type="button" class="pri" data-share="prDm${r.id}">${icon('send')} ${tr('prog.share')}</button><button type="button" data-copy="prDm${r.id}">${icon('copy')} ${tr('gigsub.copy')}</button><button type="button" data-who="open">${tr('prog.otherBand')}</button></div>` : ''}
    ${set && r.state === 'naam' ? `<div class="prrow"><button type="button" data-who="open">${tr('prog.otherBand')}</button></div>` : ''}
    ${set && r.state === 'ja' && !r.line ? `<p class="small">${tr('prog.linkYesNote')}</p>` : ''}
    ${free ? `<fieldset class="prwho" id="prWho"><legend><b>${tr('prog.whoPlays')}</b></legend>
      <label for="prBand${r.id}">${tr('prog.bandName')}</label><input id="prBand${r.id}" name="band" maxlength="80" value="${esc(r.state === 'kanniet' ? '' : r.band ?? '')}">
      <div class="prrow"><button type="button" class="pri" data-who="uitgenodigd">${icon('send')} ${tr('prog.invite')}</button><button type="button" data-who="naam">${tr('prog.onlyName')}</button></div>
      ${bands.length ? `<details><summary>${tr('prog.onAkkoord')}</summary><ul class="prnames">${bands.map(b => `<li><button type="button" data-pick="${esc(b.name)}">${esc(b.name)}</button><a class="small" href="/p/${esc(b.slug)}#vraag" target="_blank" rel="noopener">${tr('door.askBand')}</a></li>`).join('')}</ul><p class="small">${tr('prog.onAkkoordHint')}</p></details>` : ''}
      ${v.mediator ? `<button type="button" data-who="zoek">${icon('search')} ${tr('prog.seek')}</button><p class="small">${tr('prog.seekHint')}</p>` : ''}
    </fieldset>` : ''}
  </form>`;
}

function bindEditor(f: HTMLFormElement, v: View, post: (a: string, b?: object, ok?: (nv: View) => void) => Promise<View | null>, redraw: (nv?: View) => Promise<void>) {
  const id = +f.dataset.slot!, r = v.slots.find(s => s.id === id)!;
  bindTimeWords(v.day, f.querySelector<HTMLElement>('.avwords'), f.querySelector<HTMLInputElement>('[name=start]'), f.querySelector<HTMLInputElement>('[name=end]'));
  f.querySelector('[data-close]')!.addEventListener('click', () => { editing = 0; void redraw(v) });
  f.onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(f), g = (n: string) => fd.has(n) ? String(fd.get(n)) : undefined;
    const fee = g('fee');
    const slot = { id, start: g('start') ?? '', end: g('end') ?? '', ...(g('label') !== undefined ? { label: g('label') } : {}), ...(fee !== undefined ? { fee: Math.round((+fee || 0) * 100) } : {}) };
    const moved = r.start && slot.start && slot.start !== r.start ? toMin(slot.start) - toMin(r.start) : 0;
    void post('slot', { slot }, nv => {
      editing = 0;
      const later = nv.slots.some(x => x.id !== id && !x.removed_at && x.kind !== 'soundcheck' && x.start && toMin(x.start) >= toMin(r.start));
      const asks = r.line && (slot.start !== r.start || slot.end !== r.end) ? tr('prog.reconfirm', { band: r.band ?? '' }) : tr('firstsub.saved');
      if (moved && later) actToast(asks, [{ label: tr('prog.shiftAll'), run: () => api<View>('POST', '/api/avond/programma/opschuiven', { ...keyOf(v), rev: nv.rev, slot: id, delta: moved }, true).then(x => { if (x.ok) void redraw(x.j); else toast(tr('uiAgenda.erIsIntussenIetsVeranderd'), 5000, 'shake') }) }], 12000);
      else toast(asks);
    });
  };
  f.querySelector('[data-remove]')?.addEventListener('click', () => void post('slot-remove', { slot: id }, () => { editing = 0; actToast(tr('prog.rowRemoved'), [{ label: tr('prog.undo'), run: () => api<View>('POST', '/api/avond/programma/slot-remove', { ...keyOf(v), rev: v.rev + 1, slot: id, restore: true }, true).then(x => { if (x.ok) void redraw(x.j); else void redraw() }) }]) }));
  f.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach(b => b.onclick = () => { f.querySelector<HTMLInputElement>('[name=band]')!.value = b.dataset.pick! });
  f.querySelectorAll<HTMLButtonElement>('[data-who]').forEach(b => b.onclick = () => {
    const how = b.dataset.who!, band = f.querySelector<HTMLInputElement>('[name=band]')?.value.trim() ?? '';
    if (how === 'zoek') { void post('seek', { slot: id }, () => toast(tr('prog.sought'))); return }
    if ((how === 'uitgenodigd' || how === 'naam') && !band) { toast(tr('prog.needBand'), 4000, 'shake'); f.querySelector<HTMLInputElement>('[name=band]')?.focus(); return }
    void post('band', { slot: id, how, band });
  });
}

let currentKey: ProgKey = {};
const keyOf = (_v: View) => currentKey;
const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

function helpersHtml(v: View): string {
  const tasks = tasksInOrder(v.tasks);
  const url = v.tokens.helpen ? linkOf('helpen', v.tokens.helpen) : '';
  const group = url ? tr('prog.helpText', { title: v.title, day: eveningDay(v.day), link: url }) : '';
  const row = (t: Task) => {
    const taken = t.names.filter(n => !n.reserve).length;
    const log = (t.gone ?? []).map(n => `<li>${tr(n.removed_via === 'link' ? 'prog.goneViaLink' : 'prog.goneViaCommittee', { name: n.name, time: clock(n.removed_at!) })}</li>`).join('');
    return `<tr data-task="${t.id}"><td>
      <button type="button" class="prhead" data-task-edit="${t.id}" style="grid-template-columns:1fr auto"><span class="prname"><b>${esc(t.label)}</b> · ${esc(span(t.start, t.end))}</span><span class="prst ${taken >= t.places ? 'ok' : 'wait'}">${tr('prog.of', { n: taken, of: t.places })}</span></button>
      ${editingTask === t.id ? taskForm(t) : ''}
      <ul class="prnames">${t.names.map(n => `<li data-name="${n.id}"><span>${esc(n.name)}</span><span class="small">${tr(n.via === 'link' ? 'prog.viaLink' : 'prog.viaCommittee')}${n.reserve ? ' · ' + tr('prog.reserve') : ''}</span><button type="button" class="sm" data-name-remove="${n.id}" data-name="${esc(n.name)}" aria-label="${esc(tr('prog.remove') + ' ' + n.name)}">${icon('x')}</button></li>`).join('')}</ul>
      <form class="prrow" data-name-add="${t.id}"><input name="name" maxlength="60" placeholder="${esc(tr('prog.addName'))}" aria-label="${esc(tr('prog.addName'))}" style="flex:1;min-width:120px"><button>${icon('plus')} ${tr('prog.add')}</button></form>
      ${log ? `<ul class="prlog">${log}</ul>` : ''}
    </td></tr>`;
  };
  return `<h3>${icon('users')} ${tr('prog.tabHulp')}</h3>
    ${tasks.length ? '' : `<p id="prHelpEmpty">${tr('prog.helpEmpty')}</p>`}
    <div class="prrow"><button type="button" id="prTaskAdd" aria-expanded="${editingTask === 0}">${icon('plus')} ${tr('prog.addTask')}</button>${tasks.length ? `<button type="button" id="prHelpLink">${icon('link')} ${tr('prog.helpLink')}</button><button type="button" id="prOpenText">${icon('copy')} ${tr('prog.openTextBtn')}</button>` : ''}</div>
    ${editingTask === 0 ? taskForm(null) : ''}
    ${panel === 'helpen' && url ? linkPanel('helpen', group) : ''}
    ${tasks.length ? `<table class="prtasks" id="prTasks"><tbody>${tasks.map(row).join('')}</tbody></table>` : ''}
    <p class="small">${tr('prog.helpPrivacy')}</p>`;
}

function linkPanel(kind: string, text: string): string {
  return `<div class="predit" id="prPanel-${kind}"><textarea readonly class="prdm" id="prText-${kind}">${esc(text)}</textarea>
    <div class="prrow"><button type="button" class="pri" data-share="prText-${kind}">${icon('send')} ${tr('prog.share')}</button><button type="button" data-copy="prText-${kind}">${icon('copy')} ${tr('gigsub.copy')}</button>
    <button type="button" data-renew="${kind}">${tr('prog.renew')}</button><button type="button" data-revoke="${kind}">${tr('prog.revoke')}</button></div><p class="small">${tr(HINT[kind])}</p></div>`;
}

function taskForm(t: Task | null): string {
  const label = t?.label ?? '';
  const chip = TASKS.find(k => tr(TASK[k]) === label) ?? (label ? 'anders' : '');
  return `<form class="predit" id="prTaskForm">
    <div class="prchips" role="radiogroup" aria-label="${esc(tr('prog.taskName'))}">${[...TASKS, 'anders'].map(k => `<label><input type="radio" name="chip" value="${k}"${k === chip ? ' checked' : ''}> ${tr(k === 'anders' ? 'uiAgenda.anders' : TASK[k])}</label>`).join('')}</div>
    <label id="prTaskOther"${chip === 'anders' ? '' : ' hidden'}>${tr('prog.taskName')}<input name="label" maxlength="40" value="${esc(label)}"></label>
    <div class="grid"><label>${tr('live.from')}<input type="time" name="start" value="${esc(t?.start ?? '')}" aria-describedby="prTaskWords"></label><label>${tr('firstday.end')}<input type="time" name="end" value="${esc(t?.end ?? '')}" aria-describedby="prTaskWords"></label>
      <label>${tr('prog.places')}<input type="number" name="places" min="1" max="20" value="${t?.places ?? 1}" inputmode="numeric"></label>
      <span class="small avwords" id="prTaskWords"></span></div>
    <label>${tr('prog.info')}<textarea name="info" maxlength="300">${esc(t?.info ?? '')}</textarea></label>
    <div class="prrow"><button class="pri">${tr('firstcard.save')}</button>${t ? `<button type="button" data-task-remove>${icon('x')} ${tr('prog.remove')}</button>` : ''}<button type="button" data-task-cancel>${tr('context.back')}</button></div></form>`;
}

function runHtml(v: View, rows: Slot[]): string {
  const now = nowRow(v.slots, v, v.today, v.now);
  const url = v.tokens.draaiboek ? linkOf('draaiboek', v.tokens.draaiboek) : '';
  const gear = new Map<string, string[]>();
  for (const r of rows) for (const b of r.brings ?? []) gear.set(b, [...(gear.get(b) ?? []), r.band ?? '']);
  const line = (r: Slot) => {
    const sh = shifted(r, v, v.today, v.now);
    return `<li data-row="${r.id}" data-kind="${r.kind}"${r.id === now ? ' class="now"' : ''}><div class="prhead" style="cursor:default"><time>${esc(span(sh.start, sh.end))}${sh.moved ? `<span class="was">${esc(span(r.start, r.end))}</span>` : ''}</time>
      <span class="prname"><b>${esc(rowName(r, v.slots, (k, p) => tr(k, p)))}</b>${r.id === now ? ` <span class="prtag">${tr('prog.now')}</span>` : ''}${r.brings?.length ? `<span class="small"> · ${tr('prog.brings')}: ${esc(r.brings.map(b => tr(BRING[b] ?? b)).join(', '))}</span>` : ''}</span></div></li>`;
  };
  const shifts = tasksInOrder(v.tasks).map(t => `<li><b>${esc(span(t.start, t.end))} ${esc(t.label)}</b> <span>${esc(t.names.filter(n => !n.reserve).map(n => n.name).join(', ') || tr('prog.nobody'))}</span></li>`).join('');
  const open = uitloopOpen(v, v.today, v.now);
  return `<h3>${icon('list')} ${tr('prog.tabBoek')}</h3>
    ${open ? `<div class="prrow" id="prUitloop"><span>${tr('prog.uitloop')}</span>${[5, 10, 15].map(n => `<button type="button" data-uitloop="${n}">+${n}</button>`).join('')}${v.uitloop ? `<button type="button" data-uitloop="0">${tr('prog.onTime')}</button>` : ''}</div>` : ''}
    <ol class="prrows" id="prRun">${rows.map(line).join('')}</ol>
    ${gear.size ? `<p class="small" id="prGear">${[...gear].map(([k, bands]) => `${esc(cap(tr(BRING[k] ?? k)))}: ${esc(bands.join(', '))}`).join(' · ')}</p>` : ''}
    ${shifts ? `<h3>${tr('prog.shifts')}</h3><ul class="prnames" id="prShifts">${shifts}</ul>` : ''}
    <div class="prrow"><button type="button" id="prDraaiLink">${icon('link')} ${tr('prog.runLink')}</button>${url ? `<button type="button" id="prPrint">${icon('printer')} ${tr('prog.print')}</button>` : ''}</div>
    ${panel === 'draaiboek' && url ? linkPanel('draaiboek', tr('prog.runText', { title: v.title, link: url })) : ''}`;
}

function moreHtml(v: View): string {
  const comm = v.tokens.commissie ? linkOf('commissie', v.tokens.commissie) : '';
  return `<details class="prmore" id="prMore"${panel === 'commissie' ? ' open' : ''}><summary>${icon('dots')} ${tr('prog.more')}</summary>
    <form id="prContact" class="predit"><label>${tr('prog.titleField')}<input name="title" maxlength="80" value="${esc(v.title)}"></label>
      <label>${tr('prog.address')}<textarea name="address" maxlength="200">${esc(v.address ?? '')}</textarea></label><p class="small">${tr('prog.addressHint')}</p>
      ${v.owner ? `<label><input type="checkbox" name="share"${v.share_contact ? ' checked' : ''}> ${tr('prog.shareTick')}</label>` : ''}
      <div class="prrow"><button>${tr('firstcard.save')}</button></div></form>
    ${v.owner ? `<div class="predit"><b>${tr('prog.commH')}</b><p class="small">${tr('prog.commLead')}</p>
      ${comm && panel === 'commissie' ? linkPanel('commissie', comm) : `<div class="prrow"><button type="button" id="prCommLink">${icon('link')} ${tr(comm ? 'prog.commShow' : 'prog.commMake')}</button></div>`}</div>` : ''}
    <form class="predit" id="prNextYear"><b>${tr('prog.nextH')}</b><p class="small">${tr('prog.nextLead')}</p><div class="prrow"><input type="date" aria-label="${esc(tr('setlist.date'))}" aria-describedby="prNextWords" required><button>${tr('prog.nextMake')}</button></div><span class="small avwords" id="prNextWords"></span></form>
  </details>`;
}

const clock = (ts: number) => { const d = new Date(ts * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };

/** Open the programme with a key; remembers it for the editor's follow-up calls. */
export async function showProgramme(root: HTMLElement, key: ProgKey, head = '', foot?: (el: HTMLElement, v: View) => void) {
  currentKey = key; editing = 0; editingTask = -1; panel = '';
  await drawProgramme(root, key, head, foot);
}
