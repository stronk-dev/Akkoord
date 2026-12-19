// "Avond aanvragen" (/avond): an organiser asks for an evening with live
// music. No account and no e-mail: the page solves a small proof of work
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
// /avond/<code> opens a code from a link and then drops it from the address.
import { $, api, esc, toast, mascot, copy } from './core.ts';
import { icon } from './icons.ts';
import { solve } from './pow.ts';
import { cardHtml, CARD_CSS, KIND, eveningDay, type EveningCard } from './afspraken.ts';
import { verb } from './touch.ts';

const KEY = 'akkoord.avond';
interface Form { bits: number; challenge: string; min_seconds: number; kinds: [string, string][]; present: [string, string][]; regions: { id: string; name: string }[] }
interface Status { state: string; kind: string; day: string; start: string; end: string; town: string; place: string; mediator?: string; note?: string; answer?: string; card?: EveningCard }

const CSS = `
#vAvond{overflow:auto;width:100%}
.avwrap{max-width:760px;margin:0 auto;padding:16px;display:grid;gap:12px;align-content:start}
.avwrap>section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:10px;min-width:0}
.avwrap h2{margin:0;display:flex;gap:10px;align-items:center}
.avwrap h3{margin:6px 0 0;font-size:15px}
.avwrap p{margin:0}
#avForm{display:grid;gap:8px}
#avForm fieldset{border:0;padding:0;margin:0;display:grid;gap:6px;min-width:0}
#avForm legend{font-weight:700;padding:0;margin-bottom:4px}
#avForm input:not([type=checkbox]):not([type=radio]),#avForm select,#avForm textarea{font-size:16px;min-height:44px;width:100%;box-sizing:border-box}
#avForm textarea{min-height:80px}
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
.avdel button.danger{color:light-dark(#a11e18,#ff9789);border-color:currentColor}
@media(max-width:700px){.avwrap{padding:8px}.avcode{font-size:19px}}
${CARD_CSS}`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const saved = () => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } };
const keep = (c: string) => { try { if (c) localStorage.setItem(KEY, c); else localStorage.removeItem(KEY) } catch { /* storage off */ } };

let work: Promise<string> | null = null, form: Form | null = null, fetched = 0;

export async function showAvond() {
  style();
  document.title = 'Avond aanvragen · Akkoord';
  const m = /^\/avond\/([A-Za-z0-9-]{16,24})\/?$/.exec(location.pathname.replace(/^\/b\/[a-z0-9-]+/, ''));
  if (m) { keep(m[1]); history.replaceState(null, '', '/avond') } // a code in a link: keep it here, not in the address
  const root = $('avWrap');
  const code = saved();
  if (code) { await drawStatus(root, code); return }
  await drawForm(root);
}

const opts = (list: [string, string][], sel = '') => list.map(([k, l]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');

async function drawForm(root: HTMLElement) {
  root.innerHTML = '<section><p class="small">Laden…</p></section>';
  const r = await api<Form>('GET', '/api/avond/form', undefined, true);
  if (!r.ok) { root.innerHTML = '<section><p>Geen verbinding. Probeer het zo opnieuw.</p></section>'; return }
  form = r.j; fetched = Date.now();
  work = solve(form.challenge, form.bits);
  const via = new URLSearchParams(location.search).get('via') ?? '';
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  root.innerHTML = `<section><h2 id="avH">${icon('calendar')} Avond aanvragen</h2>
    <p>Je vertelt wat je hebt, wij zoeken bands en wat nog ontbreekt. Een bemiddelaar belt je eerst; daarna krijg je één voorstel.</p>
    <form id="avForm" autocomplete="on">
      <fieldset><legend>Wanneer</legend>
        <div class="avgrid"><label for="avDay">Datum</label><input id="avDay" name="day" type="date" min="${tomorrow}" required>
          <label for="avStart">Begin</label><input id="avStart" name="start" type="time" value="20:00" required>
          <label for="avEnd">Einde</label><input id="avEnd" name="end" type="time" value="01:00" required></div>
        <div class="avgrid"><label><input type="radio" name="recurring" value="0" checked> Eenmalig</label><label><input type="radio" name="recurring" value="1"> Terugkerend</label></div>
      </fieldset>
      <fieldset><legend>Waar</legend>
        <div class="avgrid"><label><input type="radio" name="has_place" value="1" checked> We hebben een plek</label><label><input type="radio" name="has_place" value="0"> Nog geen plek</label></div>
        <label for="avPlace">Naam van de plek (het adres pas na de afspraken)</label><input id="avPlace" name="place" maxlength="80" placeholder="Bijvoorbeeld Feestkeet De Hooiberg">
        <div class="avgrid"><label for="avTown">Plaats</label><input id="avTown" name="town" maxlength="60" required>
          <label for="avRegion">Regio</label><select id="avRegion" name="region" required><option value="">Kies…</option>${form.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>
        <div class="avgrid"><label><input type="checkbox" name="indoor" checked> Binnen</label><label for="avGuests">Gasten (ongeveer)</label><input id="avGuests" name="guests" type="number" min="0" max="100000" inputmode="numeric" value="100"></div>
      </fieldset>
      <fieldset><legend>Wat is er al</legend>
        <div class="avchecks">${form.present.map(([k, l]) => `<label><input type="checkbox" name="present" value="${esc(k)}"> ${esc(l)}</label>`).join('')}</div>
      </fieldset>
      <fieldset><legend>Wat voor avond</legend>
        <div class="avgrid"><label for="avKind">Soort</label><select id="avKind" name="kind">${opts(form.kinds, 'feest')}</select>
          <label for="avStyle">Stijl</label><input id="avStyle" name="style" maxlength="80" placeholder="Rock, pop, blues…"></div>
        <div class="avgrid"><span>Bands:</span><label><input type="radio" name="bands" value="1"> 1</label><label><input type="radio" name="bands" value="2" checked> 2</label><label><input type="radio" name="bands" value="3"> 3 of meer</label></div>
        <div class="avgrid"><label><input type="radio" name="for_fun" value="0" checked> Bedrag voor de muziek</label><label><input type="radio" name="for_fun" value="1"> Voor de lol: eten en drinken</label></div>
        <label for="avBudget">Budget voor alle muziek samen (€)</label><input id="avBudget" name="budget" type="number" min="0" max="100000" step="10" inputmode="numeric" value="900">
        <label for="avWishes">Verzoeknummers of wensen (één per regel, hooguit 10)</label><textarea id="avWishes" name="wishes" maxlength="2000"></textarea>
      </fieldset>
      <fieldset><legend>Wie ben je</legend>
        <div class="avgrid"><label for="avName">Naam</label><input id="avName" name="name" maxlength="60" required autocomplete="name">
          <label for="avOrg">Organisatie (mag leeg)</label><input id="avOrg" name="org" maxlength="80" autocomplete="organization"></div>
        <label for="avPhone">Telefoon (alleen de bemiddelaar ziet dit en belt je)</label><input id="avPhone" name="phone" type="tel" maxlength="20" required autocomplete="tel">
        <label><input type="checkbox" name="adult" id="avAdult"> Ik ben 18 of ouder</label>
      </fieldset>
      <div class="hp" aria-hidden="true"><label for="avSite">Website</label><input id="avSite" name="website" tabindex="-1" autocomplete="off"></div>
      <input type="hidden" name="via" value="${esc(via)}">
      <p class="small">Er is geen e-mail. Na het versturen krijg je een code: daarmee volg je hier je aanvraag. Dit apparaat onthoudt hem.</p>
      <button class="pri" id="avSend">${icon('send')} Aanvraag versturen</button>
      <div id="avMsg" role="alert"></div>
    </form>
    <p class="small">Heb je al een code? <button type="button" class="sm" data-q="other">Code invullen</button></p></section>`;
  root.querySelector('[data-q=other]')!.addEventListener('click', e => { e.preventDefault(); otherCode(root) });
  $<HTMLFormElement>('avForm').onsubmit = e => { e.preventDefault(); send(root) };
}

function otherCode(root: HTMLElement) {
  root.innerHTML = `<section><h2>${icon('key')} Code invullen</h2><label for="avTyped">Je aanvraagcode</label>
    <input id="avTyped" autocomplete="off" spellcheck="false" style="font-size:16px;min-height:44px"><div class="avrow"><button class="pri" id="avOpen">Openen</button><button id="avBack">Terug</button></div></section>`;
  $('avOpen').onclick = () => { const c = $<HTMLInputElement>('avTyped').value.trim(); if (c) { keep(c); drawStatus(root, c) } };
  $('avBack').onclick = () => drawForm(root);
}

async function send(root: HTMLElement, retry = true) {
  const f = $<HTMLFormElement>('avForm'), btn = $<HTMLButtonElement>('avSend'), msg = $('avMsg');
  const fd = new FormData(f), v = (n: string) => String(fd.get(n) ?? '');
  if (!fd.get('adult')) { msg.textContent = 'Een aanvraag kan alleen als je 18 of ouder bent.'; return }
  btn.disabled = true;
  msg.textContent = 'Even rekenen (bescherming tegen bots)…';
  try {
    const nonce = await work!;
    const wait = form!.min_seconds * 1000 - (Date.now() - fetched);
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 200));
    const forFun = v('for_fun') === '1';
    const body = {
      challenge: form!.challenge, nonce, website: v('website'), via: v('via'),
      kind: v('kind'), day: v('day'), start: v('start'), end: v('end'), recurring: v('recurring') === '1',
      has_place: v('has_place') === '1', place: v('place'), town: v('town'), region: v('region'), indoor: !!fd.get('indoor'), guests: +v('guests') || 0,
      present: fd.getAll('present').map(String), style: v('style'), bands: +v('bands') || 1, for_fun: forFun, budget: forFun ? 0 : Math.round((+v('budget') || 0) * 100),
      wishes: v('wishes'), name: v('name'), org: v('org'), phone: v('phone'), adult: true,
    };
    const r = await api<{ code: string }>('POST', '/api/avond', body, true);
    if (r.ok) { keep(r.j.code); drawSent(root, r.j.code); mascot('nod'); return }
    if (r.j?.pow && retry) {
      const g = await api<Form>('GET', '/api/avond/form', undefined, true);
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await send(root, false); return }
    }
    const field: Record<string, string> = { day: 'Kies een datum vanaf morgen.', start: 'Vul een begin- en eindtijd in.', town: 'Vul de plaats in en kies een regio.',
      phone: 'Vul je naam en een telefoonnummer in: de bemiddelaar belt je.', adult: 'Een aanvraag kan alleen als je 18 of ouder bent.', bands: 'Kijk de getallen nog even na.', kind: 'Kies wat voor avond het is.' };
    msg.textContent = r.status === 429 ? (r.j?.message ?? 'Te veel aanvragen vanaf dit adres. Probeer het morgen opnieuw.')
      : field[r.j?.field] ?? (!r.status || r.status >= 500 ? 'Geen verbinding. Probeer het zo opnieuw.' : 'Versturen lukte niet. Kijk de velden nog even na.');
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}

function drawSent(root: HTMLElement, code: string) {
  root.innerHTML = `<section><h2 id="avH">${icon('check')} Aanvraag verstuurd</h2>
    <p>Dit is je code. Bewaar hem: alleen daarmee volg je je aanvraag. Hij wordt niet nog eens getoond.</p>
    <div class="avcode" id="avCode">${esc(code)}</div>
    <div class="avrow"><button data-q="copy">${icon('copy')} Kopiëren</button><button class="pri" data-q="status">Verder</button></div>
    <p class="small">Dit apparaat onthoudt de code: open later <b>${esc(location.host)}/avond</b> om te kijken. Een bemiddelaar belt je eerst.</p></section>`;
  root.querySelector('[data-q=copy]')!.addEventListener('click', async () => toast(await copy(code) ? 'Code gekopieerd.' : 'Kopieer de code hierboven.'));
  root.querySelector('[data-q=status]')!.addEventListener('click', () => drawStatus(root, code));
}

const STEPS: [string, string][] = [['nieuw', 'Ontvangen'], ['gebeld', 'In behandeling'], ['voorstel', 'Voorstel'], ['afspraken', 'Afspraken'], ['rond', 'Rond']];

async function drawStatus(root: HTMLElement, code: string, again?: Status) {
  const r = again ? { ok: true, status: 200, j: again } : await api<Status>('POST', '/api/avond/status', { code }, true);
  if (r.status === 404) { keep(''); await drawForm(root); toast('Die code kennen we niet (meer).', 6000, 'shake'); return }
  if (!r.ok) { root.innerHTML = `<section><p>${r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Geen verbinding. Probeer het zo opnieuw.'}</p></section>`; return }
  const s = r.j, c = s.card;
  const ahead = !['afgezegd', 'afgewezen'].includes(s.state) && s.day >= new Date().toISOString().slice(0, 10);
  const at = STEPS.findIndex(x => x[0] === s.state);
  const head = `${esc(KIND[s.kind] ?? s.kind)} · ${esc(eveningDay(s.day))} · ${esc(s.start)}–${esc(s.end)} · ${esc(s.town)}`;
  const steps = s.state === 'afgezegd' || s.state === 'afgewezen' ? '' : `<div class="avsteps" aria-label="Stappen">${STEPS.map(([k, l], i) => `<span class="${i === at ? 'on' : ''}"${i === at ? ' aria-current="step"' : ''}>${esc(l)}</span>`).join('')}</div>`;
  let body = '';
  if (s.state === 'nieuw') body = '<p id="avState" class="avstate" data-state="nieuw">Ontvangen</p><p>Een bemiddelaar belt je op het nummer dat je gaf. Daarna zoeken we bands.</p>';
  else if (s.state === 'gebeld') body = `<p id="avState" class="avstate" data-state="gebeld">In behandeling: ${esc(s.mediator ?? '')} (bemiddelaar)</p><p>We vragen bands die passen en die avond vrij zijn. Je krijgt één voorstel.</p>`;
  else if (s.state === 'afgewezen') body = `<p id="avState" class="avstate" data-state="afgewezen">Afgewezen</p>${s.note ? `<p>“${esc(s.note)}”</p>` : ''}`;
  else if (s.state === 'afgezegd') body = '<p id="avState" class="avstate" data-state="afgezegd">Afgezegd</p><p>De avond gaat niet door. Wat de afspraken zeggen over annuleren staat hieronder; afrekenen gaat buiten Akkoord.</p>';
  else body = `<p id="avState" class="avstate" data-state="${esc(s.state)}">${s.state === 'voorstel' ? 'Je voorstel' : s.state === 'rond' ? 'Rond: alle partijen bevestigd' : 'Afspraken'}</p>
    ${s.state === 'voorstel' ? `<p>Dit is wat de bemiddelaar voorstelt. ${verb('click')} op een band voor haar openbare pagina.</p>` : ''}`;
  const card = c ? cardHtml(c, { mine: l => l.party === 'organisator', canConfirm: l => l.party === 'organisator' && s.answer === 'goed', links: true }) : '';
  const answer = c && !c.cancelled_at && s.state !== 'rond' ? `<div class="avrow" id="avAnswer">
      ${s.answer !== 'goed' ? `<button class="pri" data-a="goed">${icon('check')} Zo is het goed</button>` : ''}
      <button data-a="anders">Ik wil iets anders</button><button data-a="niet">Toch niet</button></div>
      <div id="avOther" hidden><label for="avOtherNote">Wat wil je anders? (de bemiddelaar leest het)</label><textarea id="avOtherNote" maxlength="1000" style="width:100%;min-height:70px;font-size:16px"></textarea>
      <div class="avrow"><button class="pri" data-a="send">Versturen</button></div></div>` : '';
  root.innerHTML = `<section><h2 id="avH">${icon('calendar')} Avond aanvragen</h2><p class="small">${head}</p>${steps}${body}
    ${s.answer === 'anders' ? '<p class="small">Je vroeg om iets anders. De bemiddelaar past het voorstel aan of belt je.</p>' : ''}</section>
    ${card}${answer ? `<section>${answer}</section>` : ''}
    <section><div id="avMsg" role="alert"></div><div class="avrow"><button data-q="again">Opnieuw kijken</button>${s.state === 'afgewezen' || s.state === 'afgezegd' ? '<button data-q="new">Nieuwe aanvraag</button>' : ''}<button data-q="forget">Code vergeten op dit apparaat</button><button data-q="delete">${icon('x')} Aanvraag verwijderen</button></div></section>
    <section class="avdel" id="avDelete" hidden aria-labelledby="avDelH"><h3 id="avDelH">Aanvraag verwijderen?</h3>
      <p>Dit gaat meteen en voorgoed weg:</p>
      <ul><li>je naam, organisatie en telefoonnummer</li><li>je wensen en de naam van de plek</li><li>je code: daarmee kom je hier niet meer terug</li></ul>
      ${ahead ? '<p>De avond gaat dan niet door. Bands die al ja zeiden halen de datum uit hun planner.</p>' : ''}
      <p class="small">Bands die al reageerden zien “Verwijderd door de organisator”. Zonder jouw gegevens blijven alleen de datum, het soort avond en de plaats over, zodat zij weten waarom het niet doorgaat.</p>
      <div class="avrow"><button class="danger" data-q="delyes">${icon('x')} Ja, verwijderen</button><button data-q="delno">Laten staan</button></div></section>`;
  const post = async (path: string, b: object) => {
    const x = await api<Status>('POST', path, { code, ...b }, true);
    if (x.ok) { mascot('nod'); await drawStatus(root, code, x.j); return }
    $('avMsg').textContent = x.status === 409 ? 'Er is intussen iets veranderd. Bekijk het voorstel opnieuw.' : x.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Dat lukte niet. Probeer het zo opnieuw.';
    mascot('shake');
    if (x.status === 409) setTimeout(() => drawStatus(root, code), 1200);
  };
  root.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach(b => b.onclick = () => post('/api/avond/confirm', { line: +b.dataset.confirm!, rev: c!.rev }));
  root.querySelector<HTMLButtonElement>('[data-a=goed]')?.addEventListener('click', () => post('/api/avond/answer', { answer: 'goed' }));
  root.querySelector<HTMLButtonElement>('[data-a=anders]')?.addEventListener('click', () => { $('avOther').hidden = false; $('avOtherNote').focus() });
  root.querySelector<HTMLButtonElement>('[data-a=send]')?.addEventListener('click', () => post('/api/avond/answer', { answer: 'anders', note: $<HTMLTextAreaElement>('avOtherNote').value }));
  root.querySelector<HTMLButtonElement>('[data-a=niet]')?.addEventListener('click', e => {
    const b = e.currentTarget as HTMLButtonElement;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Zeker? Avond afzeggen'; return }
    post('/api/avond/answer', { answer: 'niet' });
  });
  root.querySelector('[data-q=again]')!.addEventListener('click', () => drawStatus(root, code));
  root.querySelector('[data-q=new]')?.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=forget]')!.addEventListener('click', () => { keep(''); drawForm(root) });
  root.querySelector('[data-q=delete]')!.addEventListener('click', () => { const d = $('avDelete'); d.hidden = false; d.scrollIntoView({ block: 'nearest' }); d.querySelector<HTMLButtonElement>('[data-q=delno]')!.focus() });
  root.querySelector('[data-q=delno]')!.addEventListener('click', () => { $('avDelete').hidden = true });
  root.querySelector('[data-q=delyes]')!.addEventListener('click', async () => {
    const x = await api<{ state: string }>('POST', '/api/avond/delete', { code }, true);
    if (!x.ok && x.status !== 404) { $('avMsg').textContent = x.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Verwijderen lukte niet. Probeer het zo opnieuw.'; mascot('shake'); return }
    keep('');
    mascot('nod');
    root.innerHTML = `<section><h2 id="avH">${icon('calendar')} Avond aanvragen</h2><p id="avState" class="avstate" data-state="verwijderd">Verwijderd</p>
      <p>Je aanvraag en je gegevens zijn weg. Bands die al reageerden zien dat jij hem verwijderde.</p>
      <div class="avrow"><button data-q="new">Nieuwe aanvraag</button></div></section>`;
    root.querySelector('[data-q=new]')!.addEventListener('click', () => drawForm(root));
  });
}
