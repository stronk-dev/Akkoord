import { offerTrial } from './trialinvite.ts';
import { revealRequest } from './core.ts';
// Invaller zoeken, the invallerlijst and the jam-oproep (DESIGN §10.11,
// UX §4x, docs/DISCOVERY.md §2 items 3 and 7). Four places, one module:
//
//   - Ik → Muzikantkaart: the questions I was asked (Kan / Kan niet) on top,
//     and the invallerlijst: a switch per instrument, last-minute, region.
//   - The planner's event card (a bevestigd gig or rehearsal, today or
//     later): Invaller zoeken, and the people who said Kan (planner.ts).
//   - The jam's host section: Oproep per instrument (scene.ts).
//   - The bell texts live in talkview.ts.
//
// The server decides whom to ask (only the list, only free people, never
// bandmates or blocks) and trims every answer: the band
// never learns who was busy, how many were asked, or which band anyone is
// in (internal/server/invaller.go). This file only draws and sends.

import { esc, api, toast, arm, app, tier, nav, uid } from './core.ts';
import { icon } from './icons.ts';
import { avatarColor, initials } from './avatar.ts';
import { playedHint } from './samen.ts';
import { pairFields, pairOf, pairPath, type PairRes } from './gesprek.ts';
import { onLive } from './live.ts';
import { knowsHint } from './repertoire.ts';

interface Can { ok: boolean; code?: string; message?: string }
interface Region { id: string; name: string }
interface OptIn { instruments: string[]; last_minute: boolean; member: number; region: string }
interface OptInRes { optin: OptIn; instruments: string[]; regions: Region[]; hats: { id: number; label: string }[]; can: Can; ask_max: number }
export interface Question {
  id: number; kind: 'invaller' | 'jam'; band: string; instrument: string; day: string; part: string; start?: string; event_kind?: string; place?: string;
  region: string; region_name?: string; event?: number; rules?: string; note?: string; last_minute?: boolean; answer: '' | 'kan' | 'niet'; picked?: boolean; conv?: number; as: string;
}
interface Answer { id: number; name: string; instrument: string; played_with?: boolean; knows?: { known: number; of: number }; picked?: boolean; picked_by?: string; conv?: number; space?: number }
interface Req { id: number; event: number; kind: string; instrument: string; region: string; region_name?: string; day: string; part: string; last_minute: boolean; note?: string; asked_by: string; state: 'open' | 'found'; answers: Answer[] }
interface Limits { dates: string[]; dates_max: number; last_minute: boolean }
interface BandRes { requests: Req[]; limits: Limits; can: Can; last_minute: boolean; instruments: string[]; regions: Region[]; region: string; ask_max: number; lid: boolean }
export interface JamCall { instrument: string; at: number }

/** What a free-text instrument (a card, a planner role, a jam) means in the list. */
const ALIAS: Record<string, string[]> = {
  bas: ['basgitaar', 'contrabas'], bassist: ['basgitaar'], 'bas gitaar': ['basgitaar'], drum: ['drums'], drummer: ['drums'], slagwerk: ['drums', 'percussie'],
  toetsen: ['toetsen', 'piano', 'orgel'], keys: ['toetsen'], keyboard: ['toetsen'], piano: ['piano', 'toetsen'], zang: ['zang', 'tweede stem'], zanger: ['zang'], zangeres: ['zang'],
  vocals: ['zang'], sax: ['saxofoon'], blazers: ['trompet', 'trombone', 'saxofoon', 'klarinet', 'dwarsfluit'], fluit: ['dwarsfluit'], gitarist: ['gitaar'], guitar: ['gitaar'],
};
export function listOf(word: string, list: string[]): string[] {
  const w = word.toLowerCase().trim();
  if (list.includes(w)) return [w];
  return (ALIAS[w] ?? []).filter(x => list.includes(x));
}
/** The pills the ask form shows first; the rest sit under "Ander instrument". */
const COMMON = ['zang', 'gitaar', 'basgitaar', 'drums', 'toetsen', 'percussie', 'saxofoon', 'trompet'];

const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
const isToday = (d: string) => d === new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const PART = (p: string, d: string) => isToday(d) ? (p === 'middag' ? 'vanmiddag' : 'vanavond') : p;
const av = (name: string, seed: number, s = 34) => `<span class="av" aria-hidden="true" style="--s:${s}px;--av:${avatarColor(-3000 - seed)}">${esc(initials(name))}</span>`;

const CSS = `
.ivsec{display:grid;gap:12px;border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:var(--card);max-width:560px}
.ivsec h3{margin:0;font-size:16px;display:flex;gap:8px;align-items:center}.ivsec h3 .ic{color:var(--sup)}
.ivlead{margin:0;color:var(--mut);font-size:13px;line-height:1.5}
.ivfields{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.ivfields label{display:grid;gap:4px;font-size:12.5px;font-weight:600;color:var(--mut)}
.ivfields select{width:100%;font-weight:400;color:var(--ink)}
.ivsws{list-style:none;margin:0;padding:0;display:grid;border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden}
.ivsws li+li{border-top:1px solid var(--line)}
.ivsw{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 12px;cursor:pointer;min-height:48px}
.ivsw>span{display:grid;gap:1px;min-width:0}.ivsw b{font-weight:600;font-size:14.5px}.ivsw .small{color:var(--mut);font-size:12.5px;line-height:1.35}
.ivsw.dim{cursor:default}.ivsw.dim>span{opacity:.55}
input.ivtg{appearance:none;-webkit-appearance:none;flex:none;width:44px;height:26px;margin:0;border-radius:999px;background:color-mix(in srgb,var(--mut) 38%,transparent);position:relative;cursor:pointer;transition:background .15s}
input.ivtg::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px #0004;transition:transform .15s}
input.ivtg:checked{background:var(--sup)}input.ivtg:checked::after{transform:translateX(18px)}
input.ivtg:focus-visible{outline:2px solid var(--sup);outline-offset:2px}
input.ivtg:disabled{opacity:.45;cursor:not-allowed}
.ivadd{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.ivadd select{flex:1 1 200px;max-width:280px}
.ivnote{margin:0;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--sup) 7%,var(--bg));font-size:13px;line-height:1.45;display:flex;gap:8px;align-items:flex-start}
.ivnote .ic{flex:none;width:16px;height:16px;margin-top:1px;color:var(--sup)}
.ivwarn{background:color-mix(in srgb,var(--acc) 9%,var(--bg))}.ivwarn .ic{color:var(--accent-text)}
/* the person's question card */
.ivqs{display:grid;gap:10px;max-width:560px;margin-bottom:16px}
.ivq{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px 14px;border:1px solid color-mix(in srgb,var(--sup) 40%,var(--line));border-radius:14px;padding:14px 16px;background:color-mix(in srgb,var(--sup) 5%,var(--card))}
.ivq.lm{border-color:color-mix(in srgb,var(--acc) 55%,var(--line));background:color-mix(in srgb,var(--acc) 5%,var(--card))}
.ivq.done{border-color:var(--line);background:var(--card)}
.ivqdate{display:grid;justify-items:center;align-content:center;min-width:52px;border-radius:10px;background:var(--bg);border:1px solid var(--line);padding:6px 8px;line-height:1.1;align-self:start}
.ivqdate span{font-size:11px;text-transform:uppercase;color:var(--mut);letter-spacing:.04em}.ivqdate b{font-size:22px}
.ivqbody{display:grid;gap:6px;min-width:0}
.ivkick{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--sup);display:flex;gap:6px;align-items:center}
.ivq.lm .ivkick{color:var(--accent-text)}.ivkick .ic{width:14px;height:14px}
.ivq h3{margin:0;font-size:18px;line-height:1.25}
.ivq p{margin:0}.ivwhat{font-size:14.5px}.ivfacts{font-size:13px;color:var(--mut)}
.ivquote{margin:2px 0 0;padding:6px 10px;border-left:3px solid var(--line);color:var(--ink);font-size:13.5px}
.ivqacts{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:4px}
.ivqacts button{min-width:110px}
.ivstate{display:inline-flex;gap:6px;align-items:center;font-weight:600;font-size:14px}
.ivstate.kan{color:#2b8a3e}.ivstate .ic{width:16px;height:16px}
.ivfine{font-size:12px;color:var(--mut);line-height:1.4}
@media (max-width:520px){.ivq{grid-template-columns:1fr;padding:12px}.ivqdate{grid-auto-flow:column;gap:6px;justify-self:start;padding:4px 10px}.ivqdate b{font-size:16px}.ivqacts button{flex:1}}
/* the planner slot */
.ivslot{display:grid;gap:8px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--line)}
.ivslot[hidden]{display:none}
.ivhead{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ivhead h4{margin:0;font-size:14px;display:flex;gap:6px;align-items:center}.ivhead h4 .ic{color:var(--sup);width:16px;height:16px}
.ivpill{display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:0 8px;font-size:11.5px;font-weight:700;line-height:20px;background:color-mix(in srgb,var(--sup) 12%,transparent);color:var(--sup)}
.ivpill.found{background:color-mix(in srgb,#2b8a3e 14%,transparent);color:#2b8a3e}
.ivpill.lm{background:color-mix(in srgb,var(--acc) 14%,transparent);color:var(--accent-text)}
.ivreq{display:grid;gap:6px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--bg)}
.ivppl{list-style:none;margin:0;padding:0;display:grid}
.ivp{display:flex;gap:10px;align-items:center;padding:7px 0;border-top:1px solid var(--line);flex-wrap:wrap}.ivp:first-child{border-top:0}
.ivp .who{flex:1 1 150px;min-width:0;display:grid;line-height:1.3}.ivp .who b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ivp .who .small{color:var(--mut)}
.ivhints{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}.ivhints>span{margin-left:0}
.ivp .acts{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
.ivwait{margin:0;font-size:13px;color:var(--mut);display:flex;gap:8px;align-items:center}
.ivwait .dot{width:8px;height:8px;border-radius:50%;background:var(--sup);flex:none;animation:ivp 1.6s ease-in-out infinite}
@keyframes ivp{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.ivwait .dot{animation:none}}
.ivfoot{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--mut)}.ivfoot .sp{flex:1}
.ivform{display:grid;gap:10px;border:1px solid color-mix(in srgb,var(--sup) 35%,var(--line));border-radius:12px;padding:12px;background:var(--bg)}
.ivform.lm{border-color:color-mix(in srgb,var(--acc) 50%,var(--line))}
.ivform fieldset{border:0;margin:0;padding:0;display:grid;gap:6px;min-width:0}
.ivform legend{font-size:12.5px;font-weight:600;color:var(--mut);padding:0;margin-bottom:2px}
.ivchips{display:flex;flex-wrap:wrap;gap:6px}
.ivchip{min-height:32px;padding:0 12px;border-radius:999px;font-size:13px}
.ivchips select{min-height:32px;height:32px;padding:0 28px 0 12px;border-radius:999px;font-size:13px;width:auto}
.ivform label.f{display:grid;gap:4px;font-size:12.5px;font-weight:600;color:var(--mut)}
.ivform label.f select,.ivform label.f textarea{font-weight:400;color:var(--ink);width:100%}
.ivform .row{display:flex;gap:8px;flex-wrap:wrap}
.ivopt{font-weight:400}
.ivhow{margin:0;font-size:12px;color:var(--mut);line-height:1.45}
/* the jam's Oproep */
.ivcalls{display:flex;flex-wrap:wrap;gap:6px}
.ivcalls button[disabled]{opacity:1;background:var(--card);color:var(--mut);border-style:dashed}
`;
function css() {
  if (document.getElementById('ivCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'ivCss', textContent: CSS }));
}

// ---------- Ik → Muzikantkaart: the questions ----------

function questionHtml(q: Question) {
  const d = new Date(q.day + 'T12:00');
  const jam = q.kind === 'jam';
  const kicker = jam ? `${icon('people')} Jam-oproep` : q.last_minute ? `${icon('warn')} Invallerlijn · ${esc(PART(q.part, q.day))}` : `${icon('users')} Invalvraag`;
  const title = jam ? `Speel je mee op ${esc(shortDay(q.day))}?` : `Kan jij op ${esc(shortDay(q.day))}?`;
  const what = jam ? `<b>${esc(q.band)}</b> zoekt <b>${esc(q.instrument)}</b> voor de open jam.` : `<b>${esc(q.band)}</b> zoekt een invaller: <b>${esc(q.instrument)}</b>.`;
  const facts = [jam ? 'Open jam' : q.event_kind === 'repetitie' ? 'Repetitie' : 'Optreden', `${PART(q.part, q.day)}${q.start ? ' ' + q.start : ''}`, q.place, q.region_name].filter(Boolean).map(x => esc(x)).join(' · ');
  let acts: string;
  if (q.picked) {
    acts = `<span class="ivstate kan">${icon('check')} ${esc(q.band)} koos jou.</span>${q.conv ? `<button class="sm pri" data-iv="conv" data-conv="${q.conv}">${icon('chat')} Naar jullie gesprek</button>` : ''}`;
  } else if (q.answer === 'kan') {
    acts = `<span class="ivstate kan">${icon('check')} Je zei Kan.</span><span class="ivfine">${jam ? 'Je staat bij de aanmeldingen.' : 'De band kiest; je hoort het hier en in je meldingen.'}</span>
      <button class="sm" data-iv="niet" data-q="${q.id}">Toch niet</button>${jam && q.event ? `<a class="btn sm" href="/scene/${q.event}">${icon('calendar')} De jam</a>` : ''}`;
  } else if (q.answer === 'niet') {
    acts = `<span class="ivstate">${icon('x')} Je zei Kan niet.</span><button class="sm" data-iv="kan" data-q="${q.id}">Toch wel</button>`;
  } else {
    acts = `<button class="pri" data-iv="kan" data-q="${q.id}">${icon('check')} ${jam ? 'Ik speel mee' : 'Kan'}</button><button data-iv="niet" data-q="${q.id}">${icon('x')} Kan niet</button>`;
  }
  return `<article class="ivq${q.last_minute ? ' lm' : ''}${q.picked || q.answer === 'niet' ? ' done' : ''}" data-q="${q.id}">
    <div class="ivqdate" aria-hidden="true"><span>${esc(d.toLocaleDateString('nl-NL', { weekday: 'short' }))}</span><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString('nl-NL', { month: 'short' }))}</span></div>
    <div class="ivqbody">
      <div class="ivkick">${kicker}</div>
      <h3>${title}</h3>
      <p class="ivwhat">${what}</p>
      <p class="ivfacts">${facts}</p>
      ${q.note ? `<p class="ivquote">${esc(q.note)}</p>` : ''}
      ${jam && q.rules ? `<p class="ivfacts"><b>Huisregels:</b> ${esc(q.rules)}</p>` : ''}
      <div class="ivqacts">${acts}</div>
      ${q.picked ? '' : `<p class="ivfine">Je antwoordt als ${esc(q.as)}. ${jam ? 'Met Ik speel mee meld je je aan om mee te spelen (bij een volle plek op de wachtlijst)' + (q.rules ? ' en ga je akkoord met de huisregels' : '') + '.' : 'De band ziet alleen wie Kan zegt, als naam en instrument. Niets zeggen telt als nee.'}</p>`}
    </div></article>`;
}

/** The questions on top of Ik → Muzikantkaart (empty: nothing shown). */
export async function showQuestions(el: HTMLElement) {
  css();
  const r = await api<Question[]>('GET', '/api/invaller/vragen', undefined, true);
  if (!r.ok || !r.j.length) { el.hidden = true; el.innerHTML = ''; return }
  el.hidden = false;
  el.innerHTML = `<div class="ivqs" id="ivQs">${r.j.map(questionHtml).join('')}</div>`;
  revealRequest(el, 'q');
  el.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-iv]');
    if (!b) return;
    if (b.dataset.iv === 'conv') { nav(`/overleg/${b.dataset.conv}`); return }
    const id = +b.dataset.q!, answer = b.dataset.iv as 'kan' | 'niet';
    b.closest('.ivqacts')?.querySelectorAll('button').forEach(x => (x as HTMLButtonElement).disabled = true);
    const res = await api<{ status: string }>('POST', `/api/invaller/vragen/${id}`, { answer });
    if (!res.ok) { toast(res.j?.message ?? (res.status === 409 ? 'Deze vraag is al gesloten.' : 'Dat lukte niet.'), 4000, 'shake'); showQuestions(el); return }
    const q = r.j.find(x => x.id === id);
    toast(answer === 'niet' ? 'Doorgegeven. De band ziet niets van een nee.'
      : q?.kind === 'jam' ? (res.j.status === 'waitlist' ? 'Je staat op de wachtlijst voor de jam.' : 'Je bent aangemeld om mee te spelen.')
        : `${q?.band ?? 'De band'} ziet nu dat je kunt.`, 4000, answer === 'kan' ? 'nod' : undefined);
    showQuestions(el);
  };
}

// ---------- Ik → Muzikantkaart: the invallerlijst ----------

/** The list section under the card. cardInstruments: what the card says (free text), for suggestions. */
export async function showOptIn(el: HTMLElement, cardInstruments: string[]) {
  css();
  const r = await api<OptInRes>('GET', '/api/me/invaller', undefined, true);
  if (!r.ok) { el.hidden = true; return }
  el.hidden = false;
  const res = r.j, o = res.optin;
  const shown = new Set<string>(o.instruments);
  for (const w of cardInstruments) for (const x of listOf(w, res.instruments).slice(0, 1)) shown.add(x);
  const extra = (el.dataset.extra ?? '').split(',').filter(Boolean);
  for (const x of extra) shown.add(x);
  const rows = [...shown].sort((a, b) => res.instruments.indexOf(a) - res.instruments.indexOf(b));
  const blocked = !res.can.ok, any = o.instruments.length > 0;
  const sw = (inst: string) => `<li><label class="ivsw${blocked && !o.instruments.includes(inst) ? ' dim' : ''}"><span><b>Beschikbaar als invaller: <span class="ivinst">${esc(inst)}</span></b></span>
    <input type="checkbox" class="ivtg" role="switch" data-inst="${esc(inst)}"${o.instruments.includes(inst) ? ' checked' : ''}${blocked && !o.instruments.includes(inst) ? ' disabled' : ''} aria-label="Beschikbaar als invaller: ${esc(inst)}"></label></li>`;
  el.innerHTML = `<section class="ivsec" id="ivList" aria-labelledby="ivListH">
    <h3 id="ivListH">${icon('users')} Invallerlijst</h3>
    <p class="ivlead">Zoekt een band in je regio een invaller, dan krijg je een vraag: <i>Kan jij op 21 dec?</i> Alleen als je die dag in al je bands vrij bent; wie bezet is, wordt niet gevraagd en de band ziet daar niets van. De band ziet je pas als je Kan zegt, als naam en instrument. Standaard staat alles uit.</p>
    ${blocked ? `<p class="ivnote ivwarn" id="ivRefused">${icon('lock')}<span>${esc(res.can.message ?? 'Dat kan niet vanuit dit account.')}</span></p>` : ''}
    <div class="ivfields">
      <label>Regio<select id="ivRegion"${blocked ? ' disabled' : ''}><option value="">Kies je regio…</option>${res.regions.map(x => `<option value="${esc(x.id)}"${x.id === o.region ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      ${res.hats.length > 1 ? `<label>Je reageert als<select id="ivHat"${blocked ? ' disabled' : ''}>${res.hats.map(h => `<option value="${h.id}"${h.id === o.member ? ' selected' : ''}>${esc(h.label)}</option>`).join('')}</select></label>` : ''}
    </div>
    ${rows.length ? `<ul class="ivsws" id="ivSws">${rows.map(sw).join('')}</ul>` : ''}
    <div class="ivadd"><select id="ivAdd" aria-label="Instrument toevoegen"${blocked ? ' disabled' : ''}><option value="">${rows.length ? 'Ander instrument toevoegen…' : 'Kies een instrument…'}</option>${res.instruments.filter(x => !shown.has(x)).map(x => `<option>${esc(x)}</option>`).join('')}</select></div>
    <ul class="ivsws"><li><label class="ivsw${!any ? ' dim' : ''}"><span><b>Ook last-minute (binnen 48 uur)</b><span class="small">Voor noodgevallen: een band die vandaag of morgen nog iemand zoekt.</span></span>
      <input type="checkbox" class="ivtg" role="switch" id="ivLast"${o.last_minute ? ' checked' : ''}${!any || blocked ? ' disabled' : ''} aria-label="Ook last-minute, binnen 48 uur"></label></li></ul>
    <p class="ivfine">Per vraag worden hoogstens ${res.ask_max} muzikanten gevraagd, en een band vraagt voor hoogstens 3 dagen per week. Akkoord bewaart niet of je vrij was; je antwoorden verdwijnen als de vraag voorbij is. Uitzetten kan altijd.</p>
  </section>`;
  // From a moment card (moments.ts): /ik/muzikantkaart#invallerlijst lands here.
  if (location.hash === '#invallerlijst') { history.replaceState(null, '', location.pathname); requestAnimationFrame(() => document.getElementById('ivList')?.scrollIntoView({ block: 'start', behavior: 'smooth' })) }
  const save = async (next: Partial<OptIn>, msg: (o: OptIn) => string) => {
    const body: OptIn = { ...o, ...next };
    const s = await api<OptIn>('PUT', '/api/me/invaller', body);
    if (!s.ok) {
      toast(s.j?.message ?? 'Bewaren lukte niet.', 4000, 'shake');
      showOptIn(el, cardInstruments);
      return;
    }
    toast(msg(s.j), 3500, 'nod');
    showOptIn(el, cardInstruments);
  };
  el.onchange = e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.id === 'ivAdd' && t.value) { el.dataset.extra = [...extra, t.value].join(','); showOptIn(el, cardInstruments); return }
    if (t.id === 'ivRegion') { save({ region: t.value }, () => 'Regio bewaard.'); return }
    if (t.id === 'ivHat') { save({ member: +t.value }, () => 'Bewaard.'); return }
    if (t.id === 'ivLast') { save({ last_minute: (t as HTMLInputElement).checked }, x => x.last_minute ? 'Je krijgt ook vragen voor vandaag en morgen.' : 'Geen last-minute vragen meer.'); return }
    const inst = (t as HTMLElement).dataset.inst;
    if (!inst) return;
    const on = (t as HTMLInputElement).checked;
    if (on && !o.region && !(document.getElementById('ivRegion') as HTMLSelectElement)?.value) {
      (t as HTMLInputElement).checked = false;
      toast('Kies eerst je regio.', 3500, 'shake');
      document.getElementById('ivRegion')?.focus();
      return;
    }
    const insts = on ? [...o.instruments, inst] : o.instruments.filter(x => x !== inst);
    save({ instruments: insts, region: o.region || (document.getElementById('ivRegion') as HTMLSelectElement).value, last_minute: insts.length ? o.last_minute : false },
      () => on ? `Je staat op de invallerlijst voor ${inst}.` : insts.length ? `Niet meer voor ${inst}.` : 'Je staat niet meer op de invallerlijst.');
  };
}

// ---------- the planner: Invaller zoeken on an event ----------

/** A slot under a planner event card (bevestigd, today or later). missing: roles the day lacks. */
export function invalSlot(id: number, missing: string[] = []) {
  return `<section class="ivslot" data-inval="${id}" data-missing="${esc(missing.join(','))}" hidden></section>`;
}

const state = new Map<number, { res?: BandRes; open?: boolean; picked: Set<string>; extra: string[]; region?: string; note?: string }>();

/** Open Invaller zoeken on event id with insts on, before its slot loads (a moment card's link). */
export function presetInval(id: number, insts: string[]) {
  const st = state.get(id) ?? { picked: new Set<string>(), extra: [] };
  st.open = true;
  for (const x of insts) { st.picked.add(x); if (!COMMON.includes(x) && !st.extra.includes(x)) st.extra.push(x) }
  state.set(id, st);
}

/** Open Invaller zoeken on event id for these roles (a dashed slot's own
 *  button): the roles become the instruments to ask for, and the form shows. */
export function openInval(id: number, roles: string[]) {
  const st = state.get(id) ?? { picked: new Set<string>(), extra: [] };
  st.open = true; st.picked.clear();
  for (const r of roles) {
    const insts = st.res ? listOf(r, st.res.instruments).slice(0, 1) : [r];
    for (const x of insts) { st.picked.add(x); if (!COMMON.includes(x) && !st.extra.includes(x)) st.extra.push(x) }
  }
  state.set(id, st);
  const el = document.querySelector<HTMLElement>(`[data-inval="${id}"]`);
  if (!el) return;
  if (st.res) drawSlot(el, id);
  el.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  el.querySelector<HTMLElement>('.ivchip.on,.ivchip')?.focus({ preventScroll: true });
}

/** Fill every Invaller slot under root. */
export function fillInval(root: ParentNode) {
  css();
  for (const el of root.querySelectorAll<HTMLElement>('[data-inval]')) {
    const id = +el.dataset.inval!;
    if (!el.dataset.bound) { el.dataset.bound = '1'; el.onclick = e => slotClick(e, el, id); el.onchange = e => slotChange(e, el, id); el.onsubmit = e => slotSubmit(e, el, id) }
    const st = state.get(id);
    if (st?.res) drawSlot(el, id);
    loadSlot(el, id);
  }
}

async function loadSlot(el: HTMLElement, id: number) {
  const r = await api<BandRes>('GET', `/api/planner/events/${id}/invaller`, undefined, true);
  if (!r.ok) { el.hidden = true; return }
  const st = state.get(id) ?? { picked: new Set<string>(), extra: [] };
  st.res = r.j;
  if (!st.picked.size && !st.open) {
    const missing = (el.dataset.missing ?? '').split(',').filter(Boolean);
    for (const m of missing) for (const x of listOf(m, r.j.instruments).slice(0, 1)) st.picked.add(x);
  }
  state.set(id, st);
  drawSlot(el, id);
  revealRequest(el, 'req');
}

function answerRow(q: Req, a: Answer, res: BandRes) {
  const who = `<span class="who"><b>${esc(a.name)} · ${esc(a.instrument)}</b>${playedHint(a.played_with) || a.knows ? `<span class="ivhints">${playedHint(a.played_with)}${knowsHint(a.knows)}</span>` : ''}
    ${a.picked ? `<span class="small">Gekozen${a.picked_by ? ` door ${esc(a.picked_by)}` : ''}</span>` : ''}</span>`;
  let acts = '';
  if (a.picked) {
    acts = `${a.conv ? `<button class="sm pri" data-iv="conv" data-conv="${a.conv}">${icon('chat')} Naar het gesprek</button>` : a.space ? `<button class="sm" data-iv="space" data-space="${a.space}">${icon('space')} Naar de ruimte</button>` : ''}
      ${res.lid ? `<button class="sm" data-iv="invite" data-name="${esc(a.name)}" data-conv="${a.conv || 0}" data-tip="Een uitnodigingslink als invaller van jullie band: stuur hem in jullie gesprek">${icon('link')} Uitnodigen als invaller</button>` : ''}`;
  } else if (q.state === 'open') {
    acts = `<button class="sm pri" data-iv="pick" data-req="${q.id}" data-ask="${a.id}" data-name="${esc(a.name)}">${icon('check')} Kiezen</button>`;
  }
  return `<li class="ivp">${av(a.name, a.id)}${who}<span class="acts">${acts}</span></li>`;
}

function reqHtml(q: Req, res: BandRes) {
  const pill = q.state === 'found' ? `<span class="ivpill found">${icon('check')} Gevonden</span>` : q.last_minute ? '<span class="ivpill lm">Invallerlijn</span>' : '<span class="ivpill">Loopt</span>';
  const list = q.answers.length ? `<ul class="ivppl">${q.answers.map(a => answerRow(q, a, res)).join('')}</ul>`
    : `<p class="ivwait"><span class="dot"></span> Gevraagd in ${esc(q.region_name ?? q.region)}. Wie kan, verschijnt hier.</p>`;
  return `<div class="ivreq" data-req="${q.id}">
    <div class="ivhead"><h4>${esc(q.instrument)}</h4>${pill}</div>
    ${list}
    <div class="ivfoot"><span>Gevraagd door ${esc(q.asked_by)}${q.note ? ` · “${esc(q.note)}”` : ''}</span><span class="sp"></span>${q.state === 'open' ? `<button class="sm" data-iv="close" data-req="${q.id}">Niet meer nodig</button>` : ''}</div>
  </div>`;
}

function formHtml(id: number, res: BandRes) {
  const st = state.get(id)!, lim = res.limits;
  const taken = new Set(res.requests.filter(q => q.state === 'open').map(q => q.instrument));
  const pills = [...new Set([...COMMON, ...st.extra, ...st.picked])].filter(x => res.instruments.includes(x));
  const datesLeft = lim.dates_max - lim.dates.length;
  const lm = res.last_minute;
  return `<form class="ivform${lm ? ' lm' : ''}" data-ivform="${id}">
    ${lm ? `<p class="ivnote ivwarn">${icon('warn')}<span><b>Invallerlijn</b>: dit is binnen 48 uur. Alleen wie last-minute aanzette, krijgt de vraag. Eén keer per week.</span></p>` : ''}
    <fieldset><legend>Welk instrument missen jullie?</legend>
      <div class="ivchips" role="group">${pills.map(x => `<button type="button" data-chip="${esc(x)}" class="ivchip${st.picked.has(x) ? ' on' : ''}" aria-pressed="${st.picked.has(x)}"${taken.has(x) ? ' disabled data-tip="Hiervoor loopt al een vraag"' : ''}>${esc(x)}</button>`).join('')}
        <select data-iv="more" aria-label="Ander instrument"><option value="">Ander…</option>${res.instruments.filter(x => !pills.includes(x)).map(x => `<option>${esc(x)}</option>`).join('')}</select></div>
    </fieldset>
    <label class="f"><span>Regio</span><select name="region">${res.regions.map(x => `<option value="${esc(x.id)}"${x.id === (st.region ?? res.region) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="f"><span>Erbij zeggen <span class="ivopt">(optioneel)</span></span><textarea name="note" rows="2" maxlength="200" placeholder="bv. covers, twee sets, soundcheck 19:00">${esc(st.note ?? '')}</textarea></label>
    <p class="ivhow">We vragen alleen muzikanten op de invallerlijst voor dit instrument in deze regio die die dag vrij zijn in hun eigen planner, hoogstens ${res.ask_max} per instrument. Jullie zien alleen wie Kan zegt; nooit wie bezet is of in welke band iemand speelt.
      ${lim.dates.length ? ` Deze week nog ${Math.max(0, datesLeft)} van de ${lim.dates_max} datums.` : ` Hoogstens ${lim.dates_max} datums per week.`}</p>
    <div class="row"><button class="pri" type="submit">${icon('send')} ${lm ? 'Invallerlijn bellen' : 'Vragen'}</button><button type="button" data-iv="cancel">Annuleren</button></div>
  </form>`;
}

function drawSlot(el: HTMLElement, id: number) {
  const st = state.get(id);
  const res = st?.res;
  if (!res) return;
  el.hidden = false;
  const reqs = res.requests;
  const canAsk = res.can.ok;
  const head = `<div class="ivhead"><h4>${icon('users')} Invaller zoeken</h4>${res.last_minute ? '<span class="ivpill lm">Binnen 48 uur</span>' : ''}</div>`;
  let body = reqs.map(q => reqHtml(q, res)).join('');
  if (st!.open) body += formHtml(id, res);
  else if (canAsk) body += `<div class="row"><button class="sm" data-iv="open" data-tip="Muzikanten van de invallerlijst vragen die die dag vrij zijn">${icon('plus')} ${reqs.length ? 'Nog een instrument' : res.last_minute ? 'Invallerlijn vanavond' : 'Invaller zoeken'}</button></div>`;
  else if (!reqs.length) body += `<p class="ivfine">${esc(res.can.message ?? '')}</p>`;
  el.innerHTML = (reqs.length || st!.open ? head : '') + body;
}

async function slotClick(e: MouseEvent, el: HTMLElement, id: number) {
  const t = e.target as HTMLElement;
  const st = state.get(id);
  if (!st?.res) return;
  const chip = t.closest<HTMLElement>('[data-chip]');
  if (chip) { const x = chip.dataset.chip!; if (st.picked.has(x)) st.picked.delete(x); else st.picked.add(x); chip.setAttribute('aria-pressed', String(st.picked.has(x))); chip.classList.toggle('on', st.picked.has(x)); return }
  const b = t.closest<HTMLElement>('[data-iv]');
  if (!b || b.tagName === 'SELECT') return;
  switch (b.dataset.iv) {
    case 'open': st.open = true; drawSlot(el, id); el.querySelector<HTMLElement>('.ivchip')?.focus(); return;
    case 'cancel': st.open = false; drawSlot(el, id); return;
    case 'conv': nav(`/overleg/${b.dataset.conv}`); return;
    case 'space': nav(`/overleg/ruimte/${b.dataset.space}`); return;
    case 'invite': return offerTrial(b, b.dataset.name || '', +b.dataset.conv!);
    case 'close': arm(b, 'Echt intrekken?', async () => {
      const r = await api('POST', `/api/invaller/verzoeken/${b.dataset.req}/close`);
      toast(r.ok ? 'Ingetrokken. Wie de vraag kreeg, hoort dat het niet meer nodig is.' : 'Dat lukte niet.', 4000, r.ok ? 'nod' : 'shake');
      loadSlot(el, id);
    }); return;
    case 'pick': return pick(el, id, +b.dataset.req!, +b.dataset.ask!, b.dataset.name!);
  }
}

function slotChange(e: Event, el: HTMLElement, id: number) {
  const t = e.target as HTMLSelectElement;
  const st = state.get(id);
  if (!st) return;
  if (t.dataset.iv === 'more' && t.value) { st.extra.push(t.value); st.picked.add(t.value); keepForm(el, st); drawSlot(el, id) }
}

function keepForm(el: HTMLElement, st: { region?: string; note?: string }) {
  const f = el.querySelector<HTMLFormElement>('form.ivform');
  if (!f) return;
  st.region = (f.elements.namedItem('region') as HTMLSelectElement).value;
  st.note = (f.elements.namedItem('note') as HTMLTextAreaElement).value;
}

async function slotSubmit(e: SubmitEvent, el: HTMLElement, id: number) {
  const f = e.target as HTMLFormElement;
  if (!f.matches('.ivform')) return;
  e.preventDefault();
  const st = state.get(id)!;
  keepForm(el, st);
  const instruments = [...st.picked].filter(x => !st.res!.requests.some(q => q.state === 'open' && q.instrument === x));
  if (!instruments.length) { toast('Kies welk instrument jullie missen.', 3500, 'shake'); return }
  const btn = f.querySelector<HTMLButtonElement>('[type=submit]')!;
  btn.disabled = true;
  const r = await api('POST', `/api/planner/events/${id}/invaller`, { instruments, region: st.region, note: st.note ?? '' });
  btn.disabled = false;
  if (!r.ok) { toast(r.j?.message ?? 'Vragen lukte niet.', 6000, 'shake'); return }
  st.open = false; st.picked.clear(); st.extra = []; st.note = '';
  toast(`Gevraagd. Wie kan, zie je hier${instruments.length > 1 ? ' per instrument' : ''}.`, 4500, 'nod');
  loadSlot(el, id);
}

/** Pick someone who can: the chooser (a 1-on-1 by default) and a first message. */
function pick(el: HTMLElement, id: number, req: number, ask: number, name: string) {
  const q = state.get(id)?.res?.requests.find(x => x.id === req);
  const d = document.createElement('dialog');
  const hid = 'ivd' + uid();
  d.className = 'dlg pairdlg'; d.setAttribute('aria-labelledby', hid);
  d.innerHTML = `<form method="dialog" id="ivPick"><h2 id="${hid}">${icon('check')}<span>${esc(name)} kiezen</span></h2>
    <p class="small">Voor ${esc(q ? longDay(q.day) : 'die dag')}${q ? ` (${esc(q.instrument)})` : ''}. ${esc(name)} krijgt jullie bericht; de anderen die de vraag kregen, horen dat er al iemand gevonden is en de vraag sluit.</p>
    ${pairFields({ other: name, mine: app.me?.workspace.name ?? 'jullie band' })}
    <label class="dlgf">Eerste bericht<textarea name="text" rows="3" maxlength="500" required>Hoi ${esc(name)}! Fijn dat je kunt op ${esc(q ? longDay(q.day) : 'die dag')}. Zullen we de details doorspreken?</textarea></label>
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" value="ok">${icon('send')} Kiezen en versturen</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    const text = (f.elements.namedItem('text') as HTMLTextAreaElement).value.trim();
    if (!text) return;
    const btn = f.querySelector<HTMLButtonElement>('.pri')!;
    btn.disabled = true;
    const r = await api<PairRes>('POST', `/api/invaller/verzoeken/${req}/pick`, { ask, text, mode: pairOf(f) });
    btn.disabled = false;
    if (!r.ok) { toast(r.j?.message ?? 'Kiezen lukte niet.', 5000, 'shake'); end(); loadSlot(el, id); return }
    end();
    toast(r.j.mode === 'pair' ? `${name} is gekozen. Jullie gesprek staat onder Overleg → Gesprekken.` : `${name} is gekozen. Er is een gedeelde ruimte tussen jullie bands.`, 6000, 'nod');
    nav(pairPath(r.j));
  };
  d.showModal();
  f.querySelector<HTMLInputElement>('.pairpick input:checked')?.focus();
}

onLive(e => {
  if (e.type !== 'changed' || e.topic !== 'invaller') return;
  for (const el of document.querySelectorAll<HTMLElement>('[data-inval]')) { const st = state.get(+el.dataset.inval!); if (!st?.open) loadSlot(el, +el.dataset.inval!) }
});

// ---------- the jam's Oproep (scene.ts, the acting host) ----------

export interface JamInst { instrument: string; cap: number; going: number; waitlist: number }

/** The host's Oproep section of an open jam. callable: the jam's instruments
 *  the list can answer (server); calls: what was called (null: not offered). */
export function jamCallHtml(insts: JamInst[], callable: string[] | undefined, calls: JamCall[] | undefined, can: Can | undefined, limits: Limits | undefined) {
  if (!calls || !callable?.length) return '';
  css();
  const done = new Set(calls.map(c => c.instrument));
  const offer = insts.filter(i => callable.includes(i.instrument));
  const btn = (i: JamInst) => done.has(i.instrument)
    ? `<button class="sm" disabled data-tip="Eén oproep per instrument per jam">${icon('check')} Oproep: ${esc(i.instrument)} gedaan</button>`
    : `<button class="sm${i.cap && i.going < i.cap ? ' pri' : ''}" data-sc="call" data-inst="${esc(i.instrument)}"${can && !can.ok ? ' disabled' : ''}>${icon('send')} Oproep: ${esc(i.instrument)}${i.cap ? ` <span class="small">(${i.going}/${i.cap})</span>` : ''}</button>`;
  return `<section class="scsec" id="scCall"><h3>${icon('people')} Oproep per instrument</h3>
    <p class="small">Zes gitaristen en geen drummer? Vraag muzikanten van de invallerlijst in deze regio die die avond vrij zijn. Wie meedoet, staat bij de aanmeldingen; wie niet reageert, zie je nooit. Eén oproep per instrument${limits ? `; telt als een van jullie ${limits.dates_max} datums per week` : ''}.</p>
    ${can && !can.ok ? `<p class="ivnote ivwarn">${icon('lock')}<span>${esc(can.message ?? '')}</span></p>` : ''}
    <div class="ivcalls">${offer.map(btn).join('')}</div></section>`;
}

/** The host taps Oproep: drums. */
export async function jamCall(ev: number, inst: string): Promise<boolean> {
  const r = await api('POST', `/api/scene/events/${ev}/oproep`, { instrument: inst });
  toast(r.ok ? `Oproep verstuurd: ${inst}. Wie meedoet, komt bij de aanmeldingen.` : r.j?.message ?? 'Dat lukte niet.', 5000, r.ok ? 'nod' : 'shake');
  return r.ok;
}

/** May a planner event get the Invaller slot? (bevestigd, a gig or rehearsal, today or later; lid or invaller). */
export function invalFor(e: { state: string; kind: string; day: string }, today: string) {
  return e.state === 'bevestigd' && (e.kind === 'optreden' || e.kind === 'repetitie') && e.day >= today && tier() === 'lid'; // asking is a lid's (invalMay)
}
