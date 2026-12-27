import { serverProblem } from './serverproblem.ts';
import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { bindDateWords } from './datewords.ts';
// "Avond aanvragen" (/avond): an organiser asks for an evening with live
// music. No account required: the page solves a small proof of work
// while the person types (pow.ts), a hidden field catches bots, and the
// private request code is shown once and kept in this browser. A mediator
// calls the organiser before anything happens. The status page shows
// Ontvangen, In behandeling, then one composed proposal with the agreement
// card (afspraken.ts): the organiser answers Zo is het goed, Ik wil iets
// anders or Toch niet, and confirms its own line. Aanvraag verwijderen
// (U39) asks first, saying what goes, then deletes the request with the
// organiser's details; the bands that answered see "Verwijderd door de
// organisator".
//
// Without a Bemiddelaar on the server, /avond takes no request: it lists the
// bands and musicians to ask directly (drawDoor, E59).
//
// /avond/<code> opens a code from a link and then drops it from the address.
//
// A committee's programme (S39, programma.ts) starts here too, with and
// without a Bemiddelaar: Programma maken under the heading. Its code opens
// the programme instead of the request steps; /avond/commissie/<token> is a
// co-organiser's link to the same programme.
import { $, api, esc, toast, mascot, copy } from './core.ts';
import { icon } from './icons.ts';
import { organiserCard } from './booking.ts';
import { t as tr } from './i18n.ts';
import { solve } from './pow.ts';
import { cardHtml, CARD_CSS, KIND, PRESENT, labelled, eveningDay, type EveningCard } from './afspraken.ts';
import { schedule, bandWish, prefillFields, type Prefill } from './avondplan.ts';
import { verb } from './touch.ts';
import { languageSelect, chooseLanguage } from './language.ts';
import { drawProgrammeForm, showProgramme } from './programma.ts';

const KEY = 'akkoord.avond';
// The code of a question asked on a band page (Vraag het de band, W34): kept
// beside the request code, so asking a band never loses an evening's code.
const QKEY = 'akkoord.vraag';
interface Ask { slug: string; name: string; region?: string; genres?: string[]; boekbaar?: boolean }
interface Form { mediator?: boolean; bands?: Ask[]; musicians?: Ask[]; mail: boolean; bits: number; challenge: string; min_seconds: number; kinds: [string, string][]; present: [string, string][]; regions: { id: string; name: string }[] }
interface QStatus { band: string; slug?: string; ask?: boolean; name: string; period?: string; body: string; at: number; until: number; answer?: string; answer_at?: number;
  gig_day?: string; gig_start?: string; gig_state?: string; card?: { card: EveningCard } }
interface Status { mode?: string; request?: number; requests?: {id:number; day:string; kind:string; start:string; town:string; mode?: string}[]; mail?:boolean; subscription?: string; state: string; kind: string; day: string; start: string; end: string; town: string; place: string; mediator?: string; note?: string; answer?: string; card?: EveningCard }

const CSS = `
#vAvond{overflow:auto;width:100%}
.avwrap{max-width:760px;margin:0 auto;padding:16px;display:grid;gap:12px;align-content:start}
.avwrap>section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:10px;min-width:0}
.avwrap h2{margin:0;display:flex;gap:10px;align-items:center}
.avwrap h3{margin:6px 0 0;font-size:15px}
.avwrap p{margin:0}
.avwrap :is(input,select,button){min-width:0;max-width:100%}
.avwrap :is(#avClaim,#avSubscribe){display:grid;gap:8px;min-width:0}
.avwrap :is(#avClaim,#avSubscribe) input:not([type=checkbox]){min-height:44px;font-size:16px}
.avwrap :is(#avSchedule,.avnews){overflow-wrap:anywhere}
#avSchedule ol{padding:0;display:grid;gap:8px;list-style:none;margin:0}
#avSchedule li{display:grid;gap:6px;grid-template-columns:104px 1fr}
#avSchedule time{font-variant-numeric:tabular-nums}
.avwrap #avRequests{font-size:16px;min-height:44px;width:100%}
.avwrap details>summary{cursor:pointer;padding:10px 0}
.avwrap details[open]{display:grid;gap:8px}
@media(min-width:1000px){.avwrap:has(#avSchedule){max-width:1250px;grid-template-columns:minmax(320px,2fr) minmax(0,3fr);align-items:start}.avwrap:has(#avSchedule)>section{grid-column:1}.avwrap:has(#avSchedule)>:has(.afline){grid-column:2;grid-row:1/span 5}}
#avForm{display:grid;gap:8px}
#avForm fieldset{border:0;padding:0;margin:0;display:grid;gap:6px;min-width:0}
#avForm legend{font-weight:700;padding:0;margin-bottom:4px}
#avForm input:not([type=checkbox]):not([type=radio]),#avForm select,#avForm textarea{font-size:16px;min-height:44px;width:100%;box-sizing:border-box}
#avForm textarea{min-height:80px}
.avwords{grid-column:1/-1;display:block;color:var(--mut);min-height:1.3em}
.avgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:6px 10px}
.avgrid label,.avchecks label{display:flex;gap:6px;align-items:center;min-height:36px}
.avchecks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:2px 10px}
#avForm .hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.avcode{font:700 24px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;text-align:center;user-select:all;overflow-wrap:anywhere}
.avstate{font-size:18px;font-weight:700}
#avMsg{color:var(--accent-text)}#avMsg:empty{display:none}
.avrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.avsteps{display:flex;gap:6px;flex-wrap:wrap;font-size:13px}
.avsteps span{padding:3px 8px;border-radius:99px;border:1px solid var(--line);color:var(--mut)}
.avsteps span.on{border-color:var(--accent-text);color:var(--accent-text);font-weight:700}
.avdel ul{margin:0;padding-left:20px;display:grid;gap:2px}
.avdoor{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.avdoor li{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:8px}
.avdoor li[hidden]{display:none}
.avdoor .grow{flex:1 1 200px;display:grid;gap:2px;min-width:0}
.avdoor .btn{min-height:44px;display:inline-flex;align-items:center;gap:6px}
.avtag{justify-self:start;font-size:12px;padding:2px 8px;border-radius:99px;border:1px solid var(--accent-text);color:var(--accent-text)}
#avDoor select{font-size:16px;min-height:44px;width:100%}
.avq{margin:0;padding:10px 12px;border-left:3px solid var(--line);white-space:pre-line;overflow-wrap:anywhere}
.avanswer{white-space:pre-line;overflow-wrap:anywhere}
.avcontact a{font-weight:700;color:var(--accent-text)}
.avlinks{margin-top:4px}.avlinks :is(a,button){min-height:44px;display:inline-flex;align-items:center;gap:6px}
.avplot{overflow-x:auto;margin-top:6px}
.avdel button.danger{color:light-dark(#a11e18,#ff9789);border-color:currentColor}
@media(max-width:700px){.avwrap{padding:8px}.avcode{font-size:19px}}
#vAvond.active{display:block}#avLang{padding-bottom:0;justify-items:end}#avLang .langSel{display:inline-flex;align-items:center;gap:6px;color:var(--mut)}#avLang .langSel .ic{width:16px;height:16px}#avLang select{min-height:44px;font-size:16px}
${CARD_CSS}`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const saved = () => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } };
const keep = (c: string) => { try { if (c) localStorage.setItem(KEY, c); else localStorage.removeItem(KEY) } catch { /* storage off */ } };
const savedQ = () => { try { return localStorage.getItem(QKEY) ?? '' } catch { return '' } };
const keepQ = (c: string) => { try { if (c) localStorage.setItem(QKEY, c); else localStorage.removeItem(QKEY) } catch { /* storage off */ } };
const isQ = (c: string) => /^vraag-/i.test(c.trim());
/** "Je vraag aan de band" beside the other code buttons, while this device keeps a question's code. */
const qButton = () => savedQ() ? `<button type="button" data-q="vraag">${icon('chat')} ${uiText('vraag.open')}</button>` : '';
function bindQ(root: HTMLElement) { root.querySelector('[data-q=vraag]')?.addEventListener('click', () => void drawQuestion(root, savedQ())) }

let work: Promise<string> | null = null, form: Form | null = null, fetched = 0;

/** The page's language switch below the request (an organiser has no account; the choice stays in this browser). */
function languageFoot() {
  if (document.getElementById('avLang')) return;
  const foot = document.createElement('div');
  foot.className = 'avwrap';
  foot.id = 'avLang';
  foot.innerHTML = languageSelect('avLangSel');
  $('avWrap').before(foot);
  foot.querySelector('select')!.addEventListener('change', e => chooseLanguage((e.target as HTMLSelectElement).value));
}

export async function showAvond() {
  style();
  document.title = uiText('landing.d4Btn') + ' · Akkoord';
  languageFoot();
  const comm = /^\/avond\/commissie\/([A-Za-z0-9_-]{8,64})\/?$/.exec(location.pathname);
  if (comm) { await showProgramme($('avWrap'), { link: comm[1] }); return }
  const m = /^\/avond\/([A-Za-z0-9-]{16,24})\/?$/.exec(location.pathname.replace(/^\/b\/[a-z0-9-]+/, ''));
  if (m && /^direct-/i.test(m[1])) {
    history.replaceState(null, '', '/avond');
    await drawStatus($('avWrap'), m[1]); return;
  }
  if (m && isQ(m[1])) { // a question just asked on a band page, or its code in a link: keep it here, not in the address
    const sent = location.hash === '#verstuurd';
    keepQ(m[1]); history.replaceState(null, '', '/avond');
    await drawQuestion($('avWrap'), m[1], sent); return;
  }
  if (m) { keep(m[1]); history.replaceState(null, '', '/avond') } // a code in a link: keep it here, not in the address
  const root = $('avWrap');
  const news = new URLSearchParams(location.hash.slice(1)).get('nieuws');
  if (news) {
    history.replaceState(null, '', '/avond');
    const r = await api<Status>('POST', '/api/avond/news', { token: news }, true);
    if (!r.ok) { root.innerHTML = `<section><p>${uiText('uiAgenda.deLinkIsVerlopenOf')}</p><a href="/avond">${uiText('uiAgenda.verderMetEenCode')}</a></section>`; return }
    await drawStatus(root, '', r.j); return;
  }
  const code = saved();
  if (bandWish(location.search)) { await drawForm(root, code); return }
  if (code) { await drawStatus(root, code); return }
  if (savedQ()) { await drawQuestion(root, savedQ()); return }
  await drawForm(root);
}

const opts = (list: [string, string][], sel = '') => list.map(([k, l]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');

function mailFields() {
  return `<label><input type="checkbox" name="consent" id="avConsent"> ${uiText('uiAgenda.mailMeOverDezeAanvraag')}</label>
    <div id="avEmailField" hidden><label for="avEmail">${uiText('set.mailH')}</label><input type="email" name="email" id="avEmail" autocomplete="email" disabled>
    <p class="small">${uiText('uiAgenda.bevestigJeAdresBinnen24')}</p></div>`;
}
function wireConsent() {
  const consent = $<HTMLInputElement>('avConsent');
  if (!consent) return;
  consent.onchange = () => {
    const email = $<HTMLInputElement>('avEmail');
    email.disabled = $('avEmailField').hidden = !consent.checked;
    email.required = consent.checked;
    if (consent.checked) email.focus();
  };
}

const progEntry = () => `<section id="avProg"><p>${uiText('prog.entry')}</p><div class="avrow"><button type="button" id="avProgramma">${icon('calendar')} ${uiText('prog.make')}</button></div></section>`;
function bindEntry(root: HTMLElement, code = '') {
  root.querySelector('#avProgramma')?.addEventListener('click', () => void drawProgrammeForm(root, code, c => { keep(c); drawSent(root, c, false, uiText('prog.made'), uiText('prog.keepCode'), uiText('prog.toOpen')) }, () => void showAvond()));
}

async function drawForm(root: HTMLElement, code = '') {
  const wish=bandWish(location.search);
  root.innerHTML = `<section><p class="small">${uiText('firstguide.loading')}</p></section>`;
  // Nieuwe aanvraag under a code starts from the last request (W34): fetched with the form, filled before anyone types.
  const [r, last] = await Promise.all([api<Form>('GET', '/api/avond/form', undefined, true), code && !wish ? api<Prefill>('POST', '/api/avond/prefill', { code }, true) : Promise.resolve(null)]);
  if (!r.ok) { root.innerHTML = `<section><p>${uiText('common.offline')}</p></section>`; return }
  if (r.j.mediator === false) { drawDoor(root, r.j); return }
  form = r.j; fetched = Date.now();
  work = solve(form.challenge, form.bits);
  const via = new URLSearchParams(location.search).get('via') ?? '';
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  root.innerHTML = `<div class="avrow"><button type="button" data-q="other">${icon('key')} ${tr('firstday.code')}</button>${qButton()}</div>${progEntry()}<section><h2 id="avH">${icon('calendar')} ${uiText('landing.d4Btn')}</h2>
    <p>${uiText('uiAgenda.jeVerteltWatJeHebt')}</p>
    ${code ? `<p>${uiText('uiAgenda.dezeAanvraagKomtBijJe')}</p><div class="avrow"><button data-q="back">${uiText('uiAgenda.mijnAanvragen')}</button><button data-q="separate">${uiText('uiAgenda.aparteCodeGebruiken')}</button></div>` : ''}
    <form id="avForm" autocomplete="on">
      <fieldset><legend>${uiText('firstcard.when')}</legend>
        <div class="avgrid"><label for="avDay">${uiText('setlist.date')}</label><input id="avDay" name="day" type="date" min="${tomorrow}" required aria-describedby="avDayWords">
          <label for="avStart">${uiText('live.from')}</label><input id="avStart" name="start" type="time" value="20:00" required>
          <label for="avEnd">${uiText('firstday.end')}</label><input id="avEnd" name="end" type="time" value="01:00" required>
          <span class="small avwords" id="avDayWords"></span></div>
        <div class="avgrid"><label><input type="radio" name="recurring" value="0" checked> ${uiText('uiAgenda.eenmalig')}</label><label><input type="radio" name="recurring" value="1"> ${uiText('uiAgenda.terugkerend')}</label></div>
      </fieldset>
      <fieldset><legend>${uiText('tabsheet.where')}</legend>
        <div class="avgrid"><label><input type="radio" name="has_place" value="1" checked> ${uiText('uiAgenda.weHebbenEenPlek')}</label><label><input type="radio" name="has_place" value="0"> ${uiText('uiAgenda.nogGeenPlek')}</label></div>
        <label for="avPlace">${uiText('uiAgenda.naamVanDePlekHet')}</label><input id="avPlace" name="place" maxlength="80" placeholder="${uiAttribute('uiAgenda.bijvoorbeeldFeestkeetDeHooiberg')}">
        <div class="avgrid"><label for="avTown">${uiText('firstday.place')}</label><input id="avTown" name="town" maxlength="60" required>
          <label for="avRegion">${uiText('firstsub.region')}</label><select id="avRegion" name="region" required><option value="">${uiText('uiAgenda.kies')}</option>${form.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>
        <div class="avgrid"><label><input type="checkbox" name="indoor" checked> ${uiText('uiAgenda.binnen')}</label><label for="avGuests">${uiText('uiAgenda.gastenOngeveer')}</label><input id="avGuests" name="guests" type="number" min="0" max="100000" inputmode="numeric" value="100"></div>
      </fieldset>
      <fieldset><legend>${uiText('uiAgenda.watIsErAl')}</legend>
        <div class="avchecks">${labelled(form.present, PRESENT).map(([k, l]) => `<label><input type="checkbox" name="present" value="${esc(k)}"> ${esc(l)}</label>`).join('')}</div>
      </fieldset>
      <fieldset><legend>${uiText('uiAgenda.watVoorAvond')}</legend>
        <div class="avgrid"><label for="avKind">${uiText('firstday.type')}</label><select id="avKind" name="kind">${opts(labelled(form.kinds, KIND), 'feest')}</select>
          <label for="avStyle">${uiText('uiAgenda.stijl')}</label><input id="avStyle" name="style" maxlength="80" placeholder="${uiAttribute('uiAgenda.rockPopBlues')}"></div>
        <div class="avgrid"><span>${uiText('uiAgenda.bands')}</span><label><input type="radio" name="bands" value="1"> 1</label><label><input type="radio" name="bands" value="2" checked> 2</label><label><input type="radio" name="bands" value="3"> ${uiText('uiAgenda.n3OfMeer')}</label></div>
        <div class="avgrid"><label><input type="radio" name="for_fun" value="0" checked> ${uiText('uiAgenda.bedragVoorDeMuziek')}</label><label><input type="radio" name="for_fun" value="1"> ${uiText('uiAgenda.voorDeLolEtenEn')}</label></div>
        <label for="avBudget">${uiText('uiAgenda.budgetVoorAlleMuziekSamen')}</label><input id="avBudget" name="budget" type="number" min="0" max="100000" step="10" inputmode="numeric" value="900">
        ${wish ? `<p>${uiText('uiAgenda.jeVraagt')} <b>${esc(wish)}</b> ${uiText('uiAgenda.alsVoorkeurDeBemiddelaarKijkt')}</p>` : ''}
        <label for="avWishes">${uiText('uiAgenda.verzoeknummersOfWensenEenPer')}</label><textarea id="avWishes" name="wishes" maxlength="2000">${wish ? esc(`${uiText('uiAgenda.voorkeurVoorDeBand')} ${wish}`) : ''}</textarea>
      </fieldset>
      <fieldset><legend>${uiText('uiAgenda.wieBenJe')}</legend>
        <div class="avgrid"><label for="avName">${uiText('set.name')}</label><input id="avName" name="name" maxlength="60" required autocomplete="name">
          <label for="avOrg">${uiText('uiAgenda.organisatieMagLeeg')}</label><input id="avOrg" name="org" maxlength="80" autocomplete="organization"></div>
        <label for="avPhone">${uiText('uiAgenda.telefoonAlleenDeBemiddelaarZiet')}</label><input id="avPhone" name="phone" type="tel" maxlength="20" required autocomplete="tel">
        ${form.mail ? mailFields() : ''}
        <label><input type="checkbox" name="adult" id="avAdult"> ${uiText('uiAgenda.ikBen18OfOuder')}</label>
      </fieldset>
      <div class="hp" aria-hidden="true"><label for="avSite">${uiText('uiAgenda.website')}</label><input id="avSite" name="website" tabindex="-1" autocomplete="off"></div>
      <input type="hidden" name="via" value="${esc(via)}">
      <p class="small" id="avPrefilled" hidden>${uiText('avond.prefilled')}</p>
      <p class="small">${code ? uiText('uiAgenda.bewaarJeBestaandeCode') : uiText('uiAgenda.naHetVersturenKrijgJe')} ${uiText('uiAgenda.daarmeeVolgJeHierJe')}</p>
      <button class="pri" id="avSend">${icon('send')} ${uiText('uiAgenda.aanvraagVersturen')}</button>
      <div id="avMsg" role="alert"></div>
    </form>
    <p class="small"><button type="button" class="sm" data-q="claim">${uiText('uiAgenda.aanvragenOvernemen')}</button></p></section>`;
  wireConsent();
  bindEntry(root, code);
  root.querySelector('[data-q=claim]')!.addEventListener('click', () => claimForm(root));
  root.querySelector('[data-q=back]')?.addEventListener('click', () => { history.replaceState(null,'','/avond'); drawStatus(root,code) });
  root.querySelector('[data-q=separate]')?.addEventListener('click', () => drawForm(root));
  root.querySelector('[data-q=other]')!.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
  $<HTMLFormElement>('avForm').onsubmit = e => { e.preventDefault(); send(root,code) };
  bindDateWords($<HTMLInputElement>('avDay'), $('avDayWords'), $<HTMLInputElement>('avStart'), $<HTMLInputElement>('avEnd'));
  bindQ(root);
  if (last?.ok) prefill(last.j);
}

// Nieuwe aanvraag under a code (W34): the next evening of a season starts
// from the last one (place, kind, times, what is there, who you are); the
// date and the wishes are this evening's own and stay empty.
function prefill(p: Prefill) {
  const f = $<HTMLFormElement>('avForm');
  for (const [name, v] of prefillFields(p)) {
    const els = [...f.querySelectorAll<HTMLInputElement>(`[name="${name}"]`)];
    for (const el of els) {
      if (Array.isArray(v)) el.checked = v.includes(el.value);
      else if (typeof v === 'boolean') el.checked = v;
      else if (el.type === 'radio') el.checked = el.value === v;
      else if (v !== '' || name === 'budget') el.value = v;
    }
  }
  $('avPrefilled').hidden = false;
}

// Without a Bemiddelaar nobody would read a request (E59): the same door
// lists the bands and musicians who take questions on their own public page
// (Vraag het de band, Vraag deze muzikant). A band that agrees sends the
// direct agreement card with a code, which opens here (Ik heb een code).
function drawDoor(root: HTMLElement, f: Form) {
  const regions = new Map(f.regions.map(x => [x.id, x.name]));
  const bands = f.bands ?? [], musicians = f.musicians ?? [];
  const used = [...new Set([...bands, ...musicians].map(a => a.region ?? '').filter(r => regions.has(r)))];
  const row = (a: Ask, kind: 'band' | 'musician') => {
    const facts = [regions.get(a.region ?? '') ?? '', ...(a.genres ?? []).slice(0, 3)].filter(Boolean).join(' · ');
    const href = kind === 'band' ? `/p/${encodeURIComponent(a.slug)}#vraag` : `/muzikant/${encodeURIComponent(a.slug)}#vraag`;
    return `<li data-region="${esc(a.region ?? '')}"><div class="grow"><b>${esc(a.name)}</b>${facts ? `<span class="small">${esc(facts)}</span>` : ''}${a.boekbaar ? `<span class="avtag">${tr('door.boekbaar')}</span>` : ''}</div>
      <a class="btn" ${kind === 'band' ? 'data-ask-band' : 'data-ask-musician'} href="${href}">${icon('chat')} ${tr(kind === 'band' ? 'door.askBand' : 'door.askMusician')}</a></li>`;
  };
  document.title = `${tr('door.h')} · Akkoord`;
  const list = (h: string, items: Ask[], kind: 'band' | 'musician') => items.length ? `<h3>${tr(h)}</h3><ul class="avdoor" data-kind="${kind}">${items.map(a => row(a, kind)).join('')}</ul>` : '';
  root.innerHTML = `<div class="avrow"><button type="button" data-q="other">${icon('key')} ${tr('firstday.code')}</button>${qButton()}</div>${progEntry()}
    <section id="avDoor"><h2 id="avH">${icon('users')} ${tr('door.h')}</h2>
    <p>${tr('door.lead')}</p>
    ${bands.length || musicians.length ? `${used.length > 1 ? `<label for="avDoorRegion">${tr('firstsub.region')}</label><select id="avDoorRegion"><option value="">${tr('door.all')}</option>${used.map(r => `<option value="${esc(r)}">${esc(regions.get(r)!)}</option>`).join('')}</select>` : ''}
      ${list('door.bands', bands, 'band')}${list('door.musicians', musicians, 'musician')}
      <p class="small" id="avDoorNone" hidden>${tr('door.emptyRegion')}</p>`
    : `<p id="avDoorEmpty">${tr('door.empty')}</p><div class="avrow"><a class="btn" href="/uitagenda">${icon('calendar')} ${tr('door.agenda')}</a></div>`}
    <p class="small">${tr('door.agreement')}</p></section>`;
  root.querySelector('[data-q=other]')!.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
  bindEntry(root);
  bindQ(root);
  const pick = root.querySelector<HTMLSelectElement>('#avDoorRegion');
  if (pick) pick.onchange = () => {
    let shown = 0;
    root.querySelectorAll<HTMLElement>('.avdoor li').forEach(li => { li.hidden = !!pick.value && li.dataset.region !== pick.value; if (!li.hidden) shown++ });
    root.querySelectorAll<HTMLElement>('.avdoor').forEach(ul => { const h = ul.previousElementSibling as HTMLElement; h.hidden = ul.hidden = !ul.querySelector('li:not([hidden])') });
    $('avDoorNone').hidden = shown > 0;
  };
}

function otherCode(root: HTMLElement) {
  root.innerHTML = `<section><h2>${icon('key')} ${tr('firstday.code')}</h2><label for="avTyped">${tr('login.code')}</label>
    <input id="avTyped" autocomplete="off" spellcheck="false" style="font-size:16px;min-height:44px"><div class="avrow"><button class="pri" id="avOpen">${tr('set.open')}</button><button id="avBack">${tr('context.back')}</button></div></section>`;
  $('avOpen').onclick = () => {
    const c = $<HTMLInputElement>('avTyped').value.trim();
    if (!c) return;
    if (isQ(c)) { keepQ(c); void drawQuestion(root, c); return }
    if (!/^direct-/i.test(c)) keep(c);
    drawStatus(root, c);
  };
  $('avBack').onclick = () => drawForm(root);
}

async function send(root: HTMLElement, code:string, retry = true) {
  const f = $<HTMLFormElement>('avForm'), btn = $<HTMLButtonElement>('avSend'), msg = $('avMsg');
  const fd = new FormData(f), v = (n: string) => String(fd.get(n) ?? '');
  if (!fd.get('adult')) { msg.textContent = uiText('uiAgenda.eenAanvraagKanAlleenAls'); return }
  btn.disabled = true;
  msg.textContent = 'Even rekenen (bescherming tegen bots)…';
  try {
    const nonce = await work!;
    const wait = form!.min_seconds * 1000 - (Date.now() - fetched);
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 200));
    const forFun = v('for_fun') === '1';
    const body = {
      code, consent: !!fd.get('consent'), email: v('email'),
      challenge: form!.challenge, nonce, website: v('website'), via: v('via'),
      kind: v('kind'), day: v('day'), start: v('start'), end: v('end'), recurring: v('recurring') === '1',
      has_place: v('has_place') === '1', place: v('place'), town: v('town'), region: v('region'), indoor: !!fd.get('indoor'), guests: +v('guests') || 0,
      present: fd.getAll('present').map(String), style: v('style'), bands: +v('bands') || 1, for_fun: forFun, budget: forFun ? 0 : Math.round((+v('budget') || 0) * 100),
      wishes: v('wishes'), name: v('name'), org: v('org'), phone: v('phone'), adult: true,
    };
    const r = await api<{ code:string; pending?:boolean }>('POST', '/api/avond', body, true);
    if (r.ok) { history.replaceState(null,'','/avond'); keep(r.j.code); drawSent(root, r.j.code, r.j.pending, uiText(code ? 'copy.requestAdded' : 'copy.requestSent')); mascot('nod'); return }
    if (r.status === 409 && r.j?.code === 'no_mediator') { toast(tr('door.gone'), 6000, 'shake'); await drawForm(root, code); return }
    if (r.j?.pow && retry) {
      const g = await api<Form>('GET', '/api/avond/form', undefined, true);
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await send(root, code, false); return }
    }
    const field: Record<string, string> = { day: uiText('uiAgenda.kiesEenDatumVanafMorgen'), start: uiText('uiAgenda.vulEenBeginEnEindtijd'), town: uiText('uiAgenda.vulDePlaatsInEn'),
      email: uiText('uiAgenda.controleerJeEMailadresOf'), phone: uiText('uiAgenda.vulJeNaamEnEen'), adult: uiText('uiAgenda.eenAanvraagKanAlleenAls'), bands: uiText('uiAgenda.kijkDeGetallenNogEven'), kind: uiText('uiAgenda.kiesWatVoorAvondHet') };
    msg.textContent = r.status === 404 ? uiText('uiAgenda.dezeCodeWerktNietMeer') : r.status === 429 ? (serverProblem(r.j, 'booking') ?? uiText('uiAgenda.teVeelAanvragenVanafDit'))
      : serverProblem(r.j, 'booking') ?? field[r.j?.field] ?? (!r.status || r.status >= 500 ? uiText('common.offline') : uiText('uiAgenda.versturenLukteNietKijkDe'));
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}

function drawSent(root: HTMLElement, code: string, pending=false, title=uiText('avond.takenOver'), lead=uiText('uiAgenda.bewaarJeCodeVeiligHiermee'), after=uiText('uiAgenda.omTeKijkenDeBemiddelaar')) {
  root.innerHTML = `<section><h2 id="avH">${icon('check')} ${title}</h2>
    <p>${lead}</p>
    ${pending ? `<p>${uiText('uiAgenda.bevestigJeAdresViaDe')}</p>` : ''}
    <div class="avcode" id="avCode">${esc(code)}</div>
    <div class="avrow"><button data-q="copy">${icon('copy')} ${uiText('gigsub.copy')}</button><button class="pri" data-q="status">${uiText('uiAgenda.verder')}</button></div>
    <p class="small">${uiText('uiAgenda.ditApparaatOnthoudtDeCode')} <b>${esc(location.host)}/avond</b> ${after}</p></section>`;
  root.querySelector('[data-q=copy]')!.addEventListener('click', async () => toast(await copy(code) ? uiText('copy.codeDone') : uiText('copy.codeAbove')));
  root.querySelector('[data-q=status]')!.addEventListener('click', () => drawStatus(root, code));
}

const STEPS: [string, string][] = uiTable(() => ([['nieuw', uiText('chart.received')], ['gebeld', 'In behandeling'], ['voorstel', uiText('firstday.proposal')], ['afspraken', uiText('bill.card')], ['rond', 'Rond']]));

function claimForm(root:HTMLElement, back=()=>void drawForm(root)) {
  root.innerHTML=`<section><h2>${uiText('uiAgenda.aanvragenOvernemen')}</h2>
    <p>${uiText('uiAgenda.gebruikDeOverdrachtscodeVanHet')}</p>
    <form id="avClaim">
      <label for="avTransfer">${uiText('uiAgenda.overdrachtscode')}</label><input id="avTransfer" name="claim" autocomplete="off" required>
      <label for="avNext">${uiText('set.name')}</label><input id="avNext" name="name" autocomplete="name" required maxlength="60">
      <label for="avTel">${uiText('uiAgenda.telefoon')}</label><input type="tel" id="avTel" name="phone" autocomplete="tel" required maxlength="20">
      <label><input type="checkbox" required> ${uiText('uiAgenda.ikBen18OfOuder2')}</label>
      <div role="alert" id="avMsg"></div>
      <div class="avrow"><button class="pri">${uiText('songKey.use')}</button><button type="button" id="avBack">${uiText('venue.back')}</button></div>
    </form></section>`;
  $('avBack').onclick=back;
  $<HTMLFormElement>('avClaim').onsubmit=async e=>{
    e.preventDefault();
    const f=e.currentTarget as HTMLFormElement, b=f.querySelector('button')!;
    b.disabled=true;
    const r=await api<{code:string}>('POST','/api/avond/accept',{...Object.fromEntries(new FormData(f)),adult:true},true);
    if (!r.ok) { b.disabled=false; $('avMsg').textContent=r.status===400 ? uiText('uiAgenda.controleerJeNaamEnTelefoonnummer') : uiText('uiAgenda.controleerDeOverdrachtscodeDieWerkt'); return }
    keep(r.j.code);
    drawSent(root,r.j.code);
  };
}

const telHref = (s: string) => { const n = s.replace(/[^\d+]/g, ''); return n.length >= 6 ? `tel:${n}` : '' };
/** An aanspreekpunt "Name · phone": the phone as a link to call. */
function contactHtml(contact: string) {
  const [name, phone] = contact.split(' · ');
  const tel = phone ? telHref(phone) : '';
  return `<p class="avcontact" data-contact>${uiText('avond.contact')}: ${esc(name)}${phone ? ` · ${tel ? `<a href="${esc(tel)}">${esc(phone)}</a>` : esc(phone)}` : ''}</p>`;
}

// The organiser's run sheet (O5, W34): each band's own page, the stage plot
// and input list it ticked for her, and its aanspreekpunt for the day; the
// mediator who arranged it. Nothing a band did not put there itself.
function runSheet(c:EveningCard) {
  if(c.cancelled_at) return '';
  const lines=schedule(c);
  return `<section id="avSchedule"><h3>${uiText('firstday.run')}${c.state==='rond'?'':' · voorlopig'}</h3>
    <p>${esc(eveningDay(c.day))} · ${esc(c.start)}–${esc(c.end)} · ${esc([c.place,c.town].filter(Boolean).join(', '))}</p>
    <ol>${lines.map(l=>`<li data-line="${l.line}"><time>${esc(l.time)}</time><div><b>${esc(l.label)}</b>${l.confirmed?'':` ${uiText('uiAgenda.nogTeBevestigen')}`}${l.included?`<p>${esc(l.included)}</p>`:''}
      ${l.contact ? contactHtml(l.contact) : ''}
      ${l.slug || l.plot ? `<div class="avrow avlinks">${l.slug ? `<a class="btn" href="/p/${esc(l.slug)}" target="_blank" rel="noopener">${icon('users')} ${uiText('avond.bandPage')}</a>` : ''}${l.plot ? `<button type="button" data-plot="${l.line}" aria-expanded="false">${icon('layout')} ${uiText('avond.plot')}</button>` : ''}</div>
        ${l.plot ? `<div class="avplot" id="avPlot${l.line}" hidden></div>` : ''}` : ''}</div></li>`).join('')}</ol>
    ${c.mediator ? `<p class="small" id="avMediator">${esc(uiText('avond.mediator', { name: c.mediator }))}</p>` : ''}
    <p class="small">${uiText('uiAgenda.jeCodeWerktTot30')}</p></section>`;
}

/** Podiumplan en inputlijst on the run sheet: the band's plot, loaded when opened. */
function bindPlots(root: HTMLElement, key: { code: string; request?: number }) {
  root.querySelectorAll<HTMLButtonElement>('[data-plot]').forEach(b => b.onclick = async () => {
    const box = $(`avPlot${b.dataset.plot}`);
    const open = box.hidden;
    box.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    if (!open || box.dataset.loaded) return;
    const r = await api<{ html: string }>('POST', '/api/avond/plot', { ...key, line: +b.dataset.plot! }, true);
    box.dataset.loaded = r.ok ? '1' : '';
    box.innerHTML = r.ok ? r.j.html : `<p class="small">${r.status === 404 ? uiText('avond.plotNone') : uiText('common.offline')}</p>`;
  });
}

async function drawStatus(root: HTMLElement, code: string, again?: Status, request=0) {
  if (/^direct-/i.test(code)) {
    await organiserCard(root, code, () => void showAvond());
    return;
  }
  const r = again ? { ok: true, status: 200, j: again } : await api<Status>('POST', '/api/avond/status', { code,request }, true);
  if (r.status === 404 && request) { await drawStatus(root,code); return }
  if (r.status === 404) { keep(''); await drawForm(root); toast(uiText('uiAgenda.dieCodeKennenWeNiet'), 6000, 'shake'); return }
  if (!r.ok) { root.innerHTML = `<section><p>${r.status === 429 ? uiText('common.tooMany') : uiText('common.offline')}</p></section>`; return }
  const s = r.j, c = s.card, list=s.requests??[], multiple=list.length>1;
  // A slot the Bemiddelaar seeks is its own request in the programme's code group: the code opens the programme.
  const prog=list.find(q=>q.mode==='programma');
  if (!request && !again && prog && s.mode!=='programma') { await drawStatus(root,code,undefined,prog.id); return }
  const key={code,request:s.request};
  const picker=multiple ? `<label for="avRequests">${uiText('uiAgenda.mijnAanvragen')}</label><select id="avRequests">${list.map(q=>`<option value="${q.id}"${s.request===q.id?' selected':''}>${esc(eveningDay(q.day))} · ${esc(q.start)} · ${esc(q.town)} · ${esc(KIND[q.kind]??q.kind)}${q.mode==='programma'?' · '+uiText('prog.word'):''}</option>`).join('')}</select>`:'';
  if (s.mode === 'programma' && code) {
    await showProgramme(root, key, picker ? `<section>${picker}</section>` : '', el => programmeFoot(root, el, code, multiple, list.length));
    if (multiple) $<HTMLSelectElement>('avRequests').onchange=e=>drawStatus(root,code,undefined,+(e.target as HTMLSelectElement).value);
    return;
  }
  const news = !s.mail||['afgezegd','afgewezen'].includes(s.state) ? '' : s.subscription
    ? `<p>${s.subscription==='failed'?uiText('uiAgenda.deLaatsteEMailKwam'):s.subscription==='verified'?uiText('uiAgenda.jeKrijgtNieuwsOverDeze'):uiText('uiAgenda.bevestigJeAdresViaDe2')}</p>`
    : `<form id="avSubscribe">${mailFields()}<button type="submit" hidden>${uiText('uiAgenda.bevestigingsmailAanvragen')}</button></form>`;
  const ahead = !['afgezegd', 'afgewezen'].includes(s.state) && s.day >= new Date().toISOString().slice(0, 10);
  const at = STEPS.findIndex(x => x[0] === s.state);
  const head = `${esc(KIND[s.kind] ?? s.kind)} · ${esc(eveningDay(s.day))} · ${esc(s.start)}–${esc(s.end)} · ${esc(s.town)}`;
  const steps = s.state === 'afgezegd' || s.state === 'afgewezen' ? '' : `<div class="avsteps" aria-label="${uiAttribute('uiAgenda.stappen')}">${STEPS.map(([k, l], i) => `<span class="${i === at ? 'on' : ''}"${i === at ? ' aria-current="step"' : ''}>${esc(l)}</span>`).join('')}</div>`;
  let body = '';
  if (s.state === 'nieuw') body = `<p id="avState" class="avstate" data-state="nieuw">${uiText('chart.received')}</p><p>${uiText('uiAgenda.eenBemiddelaarBeltJeOp')}</p>`;
  else if (s.state === 'gebeld') body = `<p id="avState" class="avstate" data-state="gebeld">${uiText('uiAgenda.inBehandeling')} ${esc(s.mediator ?? '')} (bemiddelaar)</p><p>${uiText('uiAgenda.weVragenBandsDiePassen')}</p>`;
  else if (s.state === 'afgewezen') body = `<p id="avState" class="avstate" data-state="afgewezen">${uiText('myCrew.declined')}</p>${s.note ? `<p>“${esc(s.note)}”</p>` : ''}`;
  else if (s.state === 'afgezegd') body = `<p id="avState" class="avstate" data-state="afgezegd">${uiText('uiAgenda.afgezegd')}</p><p>${uiText('uiAgenda.deAvondGaatNietDoor')}</p>`;
  else body = `<p id="avState" class="avstate" data-state="${esc(s.state)}">${s.state === 'voorstel' ? uiText('uiAgenda.jeVoorstel') : s.state === 'rond' ? uiText('uiAgenda.rondAllePartijenBevestigd') : uiText('search.events')}</p>
    ${s.state === 'voorstel' ? `<p>${uiText('uiAgenda.ditIsWatDeBemiddelaar')} ${verb('click')} ${uiText('uiAgenda.opEenBandVoorHaar')}</p>` : ''}`;
  const card = c ? cardHtml(c, { mine: l => l.party === 'organisator', canConfirm: l => !!code && l.party === 'organisator' && s.answer === 'goed', links: true }) : '';
  const answer = code && c && !c.cancelled_at && s.state !== 'rond' ? `<div class="avrow" id="avAnswer">
      ${s.answer !== 'goed' ? `<button class="pri" data-a="goed">${icon('check')} ${uiText('uiAgenda.zoIsHetGoed')}</button>` : ''}
      <button data-a="anders">${uiText('uiAgenda.ikWilIetsAnders')}</button><button data-a="niet">${uiText('firstsub.noAfterAll')}</button></div>
      <div id="avOther" hidden><label for="avOtherNote">${uiText('uiAgenda.watWilJeAndersDe')}</label><textarea id="avOtherNote" maxlength="1000" style="width:100%;min-height:70px;font-size:16px"></textarea>
      <div class="avrow"><button class="pri" data-a="send">${uiText('firstcard.send')}</button></div></div>` : '';
  root.innerHTML = `<section><h2 id="avH">${icon('calendar')} ${uiText('landing.d4Btn')}</h2>${picker}<p class="small">${head}</p>${steps}${body}
    ${s.answer === 'anders' ? `<p class="small">${uiText('uiAgenda.jeVroegOmIetsAnders')}</p>` : ''}</section>
    ${c?runSheet(c):''}${card}${answer ? `<section>${answer}</section>` : ''}
    ${code ? `<section class="avnews">${news}<div id="avMsg" role="alert"></div><div class="avrow">
      <button data-q="again">${uiText('uiAgenda.opnieuwKijken')}</button><button data-q="new">${uiText('uiAgenda.nieuweAanvraag')}</button>
      <button data-q="other">${tr('firstday.code')}</button>${qButton()}
      <button data-q="claim">${uiText('avond.claim')}</button>
      <button data-q="forget">${uiText('uiAgenda.codeVergetenOpDitApparaat')}</button><button data-q="delete">${icon('x')} ${uiText('uiAgenda.aanvraagVerwijderen')}</button></div>
      <details id="avOffer"><summary>${uiText('uiAgenda.aanvragenOverdragen')}</summary>
        <p>${uiText(multiple ? 'copy.passRequests' : 'copy.passRequest', {n: list.length})} ${uiText('uiAgenda.overDeelDeOverdrachtscodeAlleen')}</p>
        <button data-q="offer">${uiText('uiAgenda.overdrachtscodeMaken')}</button><div class="avcode" id="avOffered" role="status"></div>
        <p class="small">${uiText('uiAgenda.dezeCodeWerktEenKeer')}</p>
        <button data-q="revoke">${uiText('uiAgenda.overdrachtscodeIntrekken')}</button>
      </details></section>
    <section class="avdel" id="avDelete" hidden aria-labelledby="avDelH"><h3 id="avDelH">${uiText('uiAgenda.aanvraagVerwijderen2')}</h3>
      <p>${uiText('uiAgenda.ditGaatMeteenEnVoorgoed')}</p>
      <ul><li>${uiText('uiAgenda.jeNaamOrganisatieTelefoonnummerEn')}</li><li>${uiText('uiAgenda.jeWensenEnDeNaam')}</li><li>${multiple?uiText('uiAgenda.jeToegangTotDezeAanvraag'):uiText('uiAgenda.jeCodeOmDezeAanvraag')}</li></ul>
      ${ahead ? `<p>${uiText('uiAgenda.deAvondGaatDanNiet')}</p>` : ''}
      <p class="small">${uiText('uiAgenda.bandsDieAlReageerdenZien')}</p>
      <div class="avrow"><button class="danger" data-q="delyes">${icon('x')} ${uiText('uiAgenda.jaVerwijderen')}</button><button data-q="delno">${uiText('uiAgenda.latenStaan')}</button></div></section>` : `<section><p>${uiText('uiAgenda.jeKijktViaEenMaillink')}</p><a href="/avond">${uiText('uiAgenda.verderMetEenCode')}</a></section>`}`;
  if (!code) return;
  if (multiple) $<HTMLSelectElement>('avRequests').onchange=e=>drawStatus(root,code,undefined,+(e.target as HTMLSelectElement).value);
  bindPlots(root, key);
  bindQ(root);
  root.querySelector('[data-q=claim]')!.addEventListener('click', () => claimForm(root, () => void drawStatus(root, code, undefined, s.request)));
  for(const action of ['offer','revoke']){
    root.querySelector<HTMLButtonElement>(`[data-q=${action}]`)!.onclick=async()=>{
      const res=await api<{claim:string}>('POST','/api/avond/offer',{code,revoke:action==='revoke'},true);
      $('avOffered').textContent=res.ok?(res.j.claim||'Ingetrokken'):uiText('request.failed');
    };
  }
  const post = async (path: string, b: object) => {
    const x = await api<Status>('POST', path, { ...key, ...b }, true);
    if (x.ok) { mascot('nod'); await drawStatus(root, code, x.j); return }
    $('avMsg').textContent = serverProblem(x.j) ?? (x.status === 409 ? uiText('uiAgenda.erIsIntussenIetsVeranderd') : x.status === 429 ? uiText('common.tooMany') : uiText('uiAgenda.datLukteNietProbeerHet'));
    mascot('shake');
    if (x.status === 409) setTimeout(() => drawStatus(root, code,undefined,s.request), 1200);
  };
  const subscribe=$<HTMLFormElement>('avSubscribe');
  if (subscribe) {
    wireConsent();
    const b=subscribe.querySelector('button')!;
    $('avConsent').addEventListener('change',()=>{ b.hidden=!$<HTMLInputElement>('avConsent').checked });
    subscribe.onsubmit=async e=>{
      e.preventDefault(); b.disabled=true;
      await post('/api/avond/mail',{consent:$<HTMLInputElement>('avConsent').checked,email:$<HTMLInputElement>('avEmail').value});
      b.disabled=false;
    };
  }
  root.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach(b => b.onclick = () => post('/api/avond/confirm', { line: +b.dataset.confirm!, rev: c!.rev }));
  root.querySelector<HTMLButtonElement>('[data-a=goed]')?.addEventListener('click', () => post('/api/avond/answer', { answer: 'goed' }));
  root.querySelector<HTMLButtonElement>('[data-a=anders]')?.addEventListener('click', () => { $('avOther').hidden = false; $('avOtherNote').focus() });
  root.querySelector<HTMLButtonElement>('[data-a=send]')?.addEventListener('click', () => post('/api/avond/answer', { answer: 'anders', note: $<HTMLTextAreaElement>('avOtherNote').value }));
  root.querySelector<HTMLButtonElement>('[data-a=niet]')?.addEventListener('click', e => {
    const b = e.currentTarget as HTMLButtonElement;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Zeker? Avond afzeggen'; return }
    post('/api/avond/answer', { answer: 'niet' });
  });
  root.querySelector('[data-q=again]')!.addEventListener('click', () => drawStatus(root,code,undefined,s.request));
  root.querySelector('[data-q=new]')?.addEventListener('click', () => drawForm(root,code));
  root.querySelector('[data-q=other]')!.addEventListener('click', () => otherCode(root));
  root.querySelector('[data-q=forget]')!.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=delete]')!.addEventListener('click', () => { const d = $('avDelete'); d.hidden = false; d.scrollIntoView({ block: 'nearest' }); d.querySelector<HTMLButtonElement>('[data-q=delno]')!.focus() });
  root.querySelector('[data-q=delno]')!.addEventListener('click', () => { $('avDelete').hidden = true });
  root.querySelector('[data-q=delyes]')!.addEventListener('click', async () => {
    const x = await api<{ state: string }>('POST', '/api/avond/delete',key, true);
    if (!x.ok && x.status !== 404) { $('avMsg').textContent = x.status === 429 ? uiText('common.tooMany') : uiText('uiAgenda.verwijderenLukteNietProbeerHet'); mascot('shake'); return }
    if (multiple) { toast(uiText('uiAgenda.aanvraagVerwijderd')); await drawStatus(root,code); return }
    keep('');
    mascot('nod');
    root.innerHTML = `<section><h2 id="avH">${icon('calendar')} ${uiText('landing.d4Btn')}</h2><p id="avState" class="avstate" data-state="verwijderd">${uiText('uiAgenda.verwijderd')}</p>
      <p>${uiText('uiAgenda.jeAanvraagEnJeGegevens')}</p>
      <div class="avrow"><button data-q="new">${uiText('uiAgenda.nieuweAanvraag')}</button></div></section>`;
    root.querySelector('[data-q=new]')!.addEventListener('click', () => drawForm(root));
  });
}

// The code's own actions under a programme (the owner only): another
// programme or request, another code, forget the code here, delete
// (U39: contact, volunteer names and links go at once) and hand over.
function programmeFoot(root: HTMLElement, el: HTMLElement, code: string, multiple: boolean, n: number) {
  const key = { code, request: Number($<HTMLSelectElement>('avRequests')?.value) || undefined };
  el.innerHTML = `<section class="avnews"><div id="avMsg" role="alert"></div><div class="avrow">
      <button data-q="new">${uiText('uiAgenda.nieuweAanvraag')}</button><button data-q="other">${tr('firstday.code')}</button>
      <button data-q="claim">${uiText('avond.claim')}</button>
      <button data-q="forget">${uiText('uiAgenda.codeVergetenOpDitApparaat')}</button><button data-q="delete">${icon('x')} ${uiText('prog.delete')}</button></div>
      <details id="avOffer"><summary>${uiText('uiAgenda.aanvragenOverdragen')}</summary>
        <p>${uiText(multiple ? 'copy.passRequests' : 'copy.passRequest', {n})} ${uiText('uiAgenda.overDeelDeOverdrachtscodeAlleen')}</p>
        <button data-q="offer">${uiText('uiAgenda.overdrachtscodeMaken')}</button><div class="avcode" id="avOffered" role="status"></div>
        <p class="small">${uiText('uiAgenda.dezeCodeWerktEenKeer')}</p><button data-q="revoke">${uiText('uiAgenda.overdrachtscodeIntrekken')}</button></details></section>
    <section class="avdel" id="avDelete" hidden aria-labelledby="avDelH"><h3 id="avDelH">${uiText('prog.deleteH')}</h3>
      <p>${uiText('uiAgenda.ditGaatMeteenEnVoorgoed')}</p><ul><li>${uiText('uiAgenda.jeNaamOrganisatieTelefoonnummerEn')}</li><li>${uiText('prog.deleteNames')}</li><li>${uiText('prog.deleteLinks')}</li></ul>
      <p class="small">${uiText('uiAgenda.bandsDieAlReageerdenZien')}</p>
      <div class="avrow"><button class="danger" data-q="delyes">${icon('x')} ${uiText('uiAgenda.jaVerwijderen')}</button><button data-q="delno">${uiText('uiAgenda.latenStaan')}</button></div></section>`;
  for (const action of ['offer', 'revoke']) el.querySelector<HTMLButtonElement>(`[data-q=${action}]`)!.onclick = async () => {
    const res = await api<{ claim: string }>('POST', '/api/avond/offer', { code, revoke: action === 'revoke' }, true);
    $('avOffered').textContent = res.ok ? (res.j.claim || uiText('prog.revoked')) : uiText('request.failed');
  };
  el.querySelector('[data-q=new]')!.addEventListener('click', () => drawForm(root, code));
  el.querySelector('[data-q=other]')!.addEventListener('click', () => otherCode(root));
  el.querySelector('[data-q=claim]')!.addEventListener('click', () => claimForm(root, () => void drawStatus(root, code, undefined, key.request)));
  el.querySelector('[data-q=forget]')!.addEventListener('click', () => { keep(''); drawForm(root) });
  el.querySelector('[data-q=delete]')!.addEventListener('click', () => { const d = $('avDelete'); d.hidden = false; d.scrollIntoView({ block: 'nearest' }); d.querySelector<HTMLButtonElement>('[data-q=delno]')!.focus() });
  el.querySelector('[data-q=delno]')!.addEventListener('click', () => { $('avDelete').hidden = true });
  el.querySelector('[data-q=delyes]')!.addEventListener('click', async () => {
    const x = await api('POST', '/api/avond/delete', key, true);
    if (!x.ok && x.status !== 404) { $('avMsg').textContent = x.status === 429 ? uiText('common.tooMany') : uiText('uiAgenda.verwijderenLukteNietProbeerHet'); mascot('shake'); return }
    mascot('nod');
    if (multiple) { toast(uiText('prog.deleted')); await drawStatus(root, code); return }
    keep('');
    root.innerHTML = `<section><h2 id="avH">${icon('calendar')} ${uiText('prog.word')}</h2><p id="avState" class="avstate" data-state="verwijderd">${uiText('uiAgenda.verwijderd')}</p>
      <p>${uiText('prog.deletedLead')}</p><div class="avrow"><button data-q="new">${uiText('prog.make')}</button></div></section>`;
    root.querySelector('[data-q=new]')!.addEventListener('click', () => drawForm(root));
  });
}

// Vraag het de band, the asker's side (W34): what they asked, the band's
// answer, the gig the band made of it and, once the band shared it, the
// agreement with their own line to confirm. The code is shown once right
// after sending and kept in this browser; Vraag verwijderen takes the
// question and their details away from the band.
async function drawQuestion(root: HTMLElement, code: string, sent = false, again?: QStatus) {
  const r = again ? { ok: true, status: 200, j: again } : await api<QStatus>('POST', '/api/avond/vraag', { code }, true);
  if (r.status === 404) {
    keepQ('');
    root.innerHTML = `<section><h2 id="avH">${icon('chat')} ${uiText('vraag.titlePlain')}</h2><p id="avState" class="avstate" data-state="weg">${uiText('vraag.gone')}</p>
      <div class="avrow"><button data-q="home">${uiText('context.back')}</button></div></section>`;
    root.querySelector('[data-q=home]')!.addEventListener('click', () => void showAvond());
    return;
  }
  if (!r.ok) { root.innerHTML = `<section><p>${r.status === 429 ? uiText('common.tooMany') : uiText('common.offline')}</p></section>`; return }
  const q = r.j, card = q.card?.card;
  document.title = `${uiText('vraag.title', { band: q.band })} · Akkoord`;
  const day = (ms: number) => eveningDay(new Date(ms).toISOString().slice(0, 10));
  const gigDay = q.gig_day ? `${eveningDay(q.gig_day)}${q.gig_start ? ' · ' + q.gig_start : ''}` : '';
  const state = card?.state === 'rond' ? 'rond' : card ? 'afspraken' : q.gig_day ? 'optreden' : q.answer ? 'antwoord' : 'verstuurd';
  const line = state === 'rond' ? uiText('vraag.rond')
    : state === 'afspraken' ? uiText('vraag.cardLead')
    : state === 'optreden' ? (q.gig_state === 'bevestigd' ? uiText('vraag.gigFirm', { band: q.band, day: gigDay }) : uiText('vraag.gigProposal', { band: q.band, day: gigDay }))
    : state === 'antwoord' ? uiText('vraag.stateAnswer', { band: q.band }) : uiText('vraag.waiting');
  root.innerHTML = `${sent ? `<section id="avSent"><h2>${icon('check')} ${uiText('vraag.sent')}</h2><p>${uiText('vraag.keep')}</p>
      <div class="avcode" id="avCode">${esc(code.toUpperCase())}</div>
      <div class="avrow"><button data-q="copy">${icon('copy')} ${uiText('gigsub.copy')}</button></div>
      <p class="small">${esc(uiText('vraag.device', { where: location.host + '/avond' }))}</p></section>` : ''}
    <section><h2 id="avH">${icon('chat')} ${uiText('vraag.title', { band: q.band })}</h2>
      <p id="avState" class="avstate" data-state="${state}">${esc(line)}</p>
      <p class="small">${esc(uiText('vraag.asked', { day: day(q.at) }))}${q.period ? ' · ' + esc(uiText('uiOverleg.wanneer')) + ' ' + esc(q.period) : ''} · ${esc(uiText('vraag.until', { day: day(q.until) }))}</p>
      <p class="avq" id="avQuestion">${esc(q.body)}</p></section>
    ${q.answer ? `<section id="avAnswerBand"><h3>${uiText('vraag.answerH', { band: q.band })}</h3><p class="avanswer">${esc(q.answer)}</p>${q.answer_at ? `<p class="small">${esc(day(q.answer_at))}</p>` : ''}</section>` : ''}
    ${card ? cardHtml(card, { canConfirm: () => true }) : ''}
    <section class="avnews"><div id="avMsg" role="alert"></div><div class="avrow">
      <button data-q="again">${uiText('uiAgenda.opnieuwKijken')}</button>
      ${q.slug ? `<a class="btn" href="/p/${esc(q.slug)}${q.ask ? '#vraag' : ''}" id="avBandPage">${icon('users')} ${q.ask ? uiText('vraag.askAgain') : uiText('vraag.bandPage')}</a>` : ''}
      <button data-q="other">${tr('firstday.code')}</button>${saved() ? `<button data-q="mine">${uiText('uiAgenda.mijnAanvragen')}</button>` : ''}
      <button data-q="forget">${uiText('uiAgenda.codeVergetenOpDitApparaat')}</button><button data-q="delete">${icon('x')} ${uiText('vraag.delete')}</button></div></section>
    <section class="avdel" id="avDelete" hidden aria-labelledby="avDelH"><h3 id="avDelH">${uiText('vraag.deleteH')}</h3><p>${uiText('vraag.deleteWhat')}</p>
      <div class="avrow"><button class="danger" data-q="delyes">${icon('x')} ${uiText('uiAgenda.jaVerwijderen')}</button><button data-q="delno">${uiText('uiAgenda.latenStaan')}</button></div></section>`;
  root.querySelector('[data-q=copy]')?.addEventListener('click', async () => toast(await copy(code.toUpperCase()) ? uiText('copy.codeDone') : uiText('copy.codeAbove')));
  root.querySelector('[data-q=again]')!.addEventListener('click', () => void drawQuestion(root, code));
  root.querySelector('[data-q=other]')!.addEventListener('click', () => otherCode(root));
  root.querySelector('[data-q=mine]')?.addEventListener('click', () => void drawStatus(root, saved()));
  root.querySelector('[data-q=forget]')!.addEventListener('click', () => { keepQ(''); void showAvond() });
  root.querySelector('[data-confirm]')?.addEventListener('click', async e => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    const x = await api<QStatus>('POST', '/api/avond/vraag', { code, confirm: true, rev: card!.rev }, true);
    if (x.ok) { mascot('nod'); await drawQuestion(root, code, false, x.j); return }
    b.disabled = false;
    $('avMsg').textContent = x.status === 409 ? uiText('uiAgenda.erIsIntussenIetsVeranderd') : uiText('uiAgenda.datLukteNietProbeerHet');
    mascot('shake');
    if (x.status === 409) setTimeout(() => void drawQuestion(root, code), 1200);
  });
  root.querySelector('[data-q=delete]')!.addEventListener('click', () => { const d = $('avDelete'); d.hidden = false; d.scrollIntoView({ block: 'nearest' }); d.querySelector<HTMLButtonElement>('[data-q=delno]')!.focus() });
  root.querySelector('[data-q=delno]')!.addEventListener('click', () => { $('avDelete').hidden = true });
  root.querySelector('[data-q=delyes]')!.addEventListener('click', async () => {
    const x = await api('POST', '/api/avond/vraag', { code, delete: true }, true);
    if (!x.ok && x.status !== 404) { $('avMsg').textContent = x.status === 429 ? uiText('common.tooMany') : uiText('uiAgenda.verwijderenLukteNietProbeerHet'); mascot('shake'); return }
    keepQ('');
    mascot('nod');
    root.innerHTML = `<section><h2 id="avH">${icon('chat')} ${uiText('vraag.titlePlain')}</h2><p id="avState" class="avstate" data-state="verwijderd">${uiText('uiAgenda.verwijderd')}</p>
      <p>${uiText('vraag.deleted')}</p><div class="avrow"><button data-q="home">${uiText('context.back')}</button></div></section>`;
    root.querySelector('[data-q=home]')!.addEventListener('click', () => void showAvond());
  });
}
