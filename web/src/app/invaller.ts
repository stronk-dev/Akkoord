const yesClass = 'kan';
import { invalReason } from './invalreason.ts';
import { t as tx, tn, locale } from './i18n.ts';
import { euro, parseEuro } from './potmoney.ts';
import { dayAfter } from './lineuppure.ts';
import { offerTrial } from './trialinvite.ts';
import { formDialog, revealRequest, may } from './core.ts';
// Invaller zoeken, the invallerlijst and the jam-oproep (DESIGN §10.11,
// UX §4x, docs/SOCIAL.md §8.3 and §8.7). Four places, one module:
//
//   - Scene → Voor jou: the questions I was asked (Kan / Kan niet).
//   - Ik → Muzikantkaart: the invallerlijst: a switch per instrument, last-minute, region.
//   - The planner's event card (a bevestigd gig or rehearsal, today or
//     later): Invaller zoeken, and the people who said Kan (planner.ts).
//   - The jam's host section: Oproep per instrument (scene.ts).
//   - The bell texts live in talkview.ts.
//
// The server decides whom to ask (only the list, only free people, never
// bandmates or blocks) and trims every answer: the band
// never learns who was busy, how many were asked, or which band anyone is
// in (internal/server/invaller.go). This file only draws and sends.

import { esc, api, toast, arm, app, tier, nav, uid, owner, offTip } from './core.ts';
import { instOptions, storedInstrument } from './instpick.ts';
import { icon } from './icons.ts';
import { avatarColor, initials } from './avatar.ts';
import { playedHint } from './samen.ts';
import { pairFields, pairOf, pairPath, type PairRes } from './gesprek.ts';
import { onLive } from './live.ts';
import { knowsHint } from './repertoire.ts';
import { openPersonBrief, personalBriefs } from './brief.ts';
import { listOf } from './quorum.ts';
import { runLabel } from './freedays.ts';

interface Can { ok: boolean; code?: string; message?: string }
interface Region { id: string; name: string }
interface OptIn { instruments: string[]; last_minute: boolean; member: number; region: string }
interface FreeRange { id: number; from: string; to: string; busy: number }
interface OptInRes { optin: OptIn; instruments: string[]; regions: Region[]; hats: { id: number; label: string }[]; can: Can; ask_max: number; free?: FreeRange[]; free_max?: number; free_days?: number }
export interface Question {
  songs: number; fee?: number; load_in?: string; soundcheck?: string; set_start?: string; set_end?: string; curfew?: string;
  id: number; kind: 'invaller' | 'jam'; band: string; instrument: string; day: string; part: string; start?: string; event_kind?: string; place?: string;
  region: string; region_name?: string; event?: number; rules?: string; note?: string; last_minute?: boolean; answer: '' | 'kan' | 'niet'; picked?: boolean; conv?: number; as: string;
}
interface Answer { id: number; name: string; instrument: string; played_with?: boolean; knows?: { known: number; of: number }; picked?: boolean; picked_by?: string; conv?: number; space?: number }
interface Req { fee?: number; board_post?: number; id: number; event: number; kind: string; instrument: string; region: string; region_name?: string; day: string; part: string; last_minute: boolean; note?: string; asked_by: string; state: 'open' | 'found'; answers: Answer[] }
interface Limits { dates: string[]; dates_max: number; last_minute: boolean }
interface BandRes { event_kind: string; event_state?: string; requests: Req[]; limits: Limits; can: Can; last_minute: boolean; instruments: string[]; regions: Region[]; region: string; ask_max: number; lid: boolean }
export interface JamCall { instrument: string; at: number }

export { listOf };
/** The pills the ask form shows first; the rest sit under "Ander instrument". */
const COMMON = ['zang', 'gitaar', 'basgitaar', 'drums', 'toetsen', 'percussie', 'saxofoon', 'trompet'];

const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const isToday = (d: string) => d === new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const PART = (p: string, d: string) => isToday(d) ? (p === 'middag' ? tx('firstsub.thisAfternoon') : tx('firstsub.tonight')) : p === 'middag' ? tx('firstsub.afternoon') : p === 'avond' ? tx('firstsub.evening') : p;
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
.ivsw.dim{cursor:default}.ivsw.dim>span{color:var(--mut)}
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
/* Vrij voor invalwerk (E94) */
.ivfree{display:grid;gap:10px;border-top:1px solid var(--line);padding-top:12px}
.ivfree h4{margin:0;font-size:14.5px;display:flex;gap:6px;align-items:center}.ivfree h4 .ic{color:var(--sup);width:16px;height:16px}
.ivfreeform{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:8px 10px;align-items:end}
.ivfreeform label{display:grid;gap:4px;font-size:12.5px;font-weight:600;color:var(--mut);min-width:0}
.ivfreeform input{width:100%;min-width:0;min-height:44px;font-weight:400;color:var(--ink)}
.ivfreeform button{min-height:44px}
@media (max-width:520px){.ivfreeform{grid-template-columns:1fr 1fr}.ivfreeform button{grid-column:1/-1}}
.ivfreelist{list-style:none;margin:0;padding:0;display:grid;border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden}
.ivfreelist li{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:6px 6px 6px 12px;min-height:48px}
.ivfreelist li+li{border-top:1px solid var(--line)}
.ivfreelist li>span{display:grid;gap:1px;min-width:0}.ivfreelist b{font-weight:600;font-size:14px}
.ivfreelist .small{color:var(--mut);font-size:12.5px}
.ivfreelist button{min-width:44px;min-height:44px;border:0;background:none;color:var(--mut)}
.ivfreeacts{display:flex;justify-content:flex-end}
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
.ivp details.ivlater{flex:1 1 100%;margin:0 0 0 44px;border-top:0;padding-top:0}.ivlater summary{padding:13px 0;cursor:pointer;color:var(--mut);font-size:13px;font-weight:600}.ivlater .small{margin:0 0 6px;color:var(--mut)}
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

// ---------- Scene → Voor jou: the questions ----------

export function feeField(value = '') {
  return `<label class="f" data-iv-fee><span>${tx('gigsub.fee')} <span class="ivopt">${tx('firstsub.optional')}</span></span>
    <input name="fee" inputmode="decimal" maxlength="12" value="${esc(value)}"></label>`;
}

export function askFee(f: HTMLFormElement) {
  const input = f.querySelector<HTMLInputElement>('[data-iv-fee]:not([hidden]) input');
  if (!input || !input.value.trim()) return 0;
  const cents = parseEuro(input.value);
  if (cents !== null && cents > 0 && cents <= 10_000_000) return cents;
  input.focus();
  toast(tx('gigsub.invalid'), 4500, 'shake');
  return null;
}

function questionHtml(q: Question) {
  const d = new Date(q.day + 'T12:00');
  const jam = q.kind === 'jam';
  const kicker = jam ? `${icon('people')} ${tx('firstsub.jam')}` : q.last_minute ? `${icon('warn')} ${tx('firstsub.line')} · ${esc(PART(q.part, q.day))}` : `${icon('users')} ${tx('firstsub.question')}`;
  const title = jam ? tx('firstsub.play', { day: esc(shortDay(q.day)) }) : tx('firstsub.free', { day: esc(shortDay(q.day)) });
  const what = jam ? tx('firstsub.needJam', { band: esc(q.band), instrument: esc(storedInstrument(q.instrument)) }) : tx('firstsub.need', { band: esc(q.band), instrument: esc(storedInstrument(q.instrument)) });
  const facts = [jam ? tx('firstsub.open') : q.event_kind === 'repetitie' ? tx('firstsub.rehearsal') : tx('firstsub.gig'), `${PART(q.part, q.day)}${q.start ? ' ' + q.start : ''}`, q.place, q.region_name].filter(Boolean).map(x => esc(x)).join(' · ');
  const schedule = [q.load_in && tx('chart.loadIn')+' '+q.load_in, q.soundcheck && tx('chart.soundcheck')+' '+q.soundcheck,
    q.set_start && tx('chart.begin')+' '+q.set_start, q.set_end && tx('chart.agreedEnd')+' '+q.set_end,
    q.curfew && tx('chart.curfew')+' '+q.curfew].filter(Boolean).join(' · ');
  let acts: string;
  if (q.picked) {
    acts = `<span class="ivstate ${yesClass}">${icon('check')} ${tx('firstsub.chosen', { band: esc(q.band) })}</span>${q.conv ? `<button class="sm pri" data-iv="conv" data-conv="${q.conv}">${icon('chat')} ${tx('firstsub.yourChat')}</button>` : ''}`;
  } else if (q.answer === 'kan') {
    acts = `<span class="ivstate ${yesClass}">${icon('check')} ${tx('firstsub.yes')}</span><span class="ivfine">${jam ? tx('firstsub.signed') : tx('firstsub.bandPicks')}</span>
      <button class="sm" data-iv="niet" data-q="${q.id}">${tx('firstsub.noAfterAll')}</button>${jam && q.event ? `<a class="btn sm" href="/scene/${q.event}">${icon('calendar')} ${tx('firstsub.theJam')}</a>` : ''}`;
  } else if (q.answer === 'niet') {
    acts = `<span class="ivstate">${icon('x')} ${tx('firstsub.no')}</span><button class="sm" data-iv="kan" data-q="${q.id}">${tx('firstsub.yesAfterAll')}</button>`;
  } else {
    acts = `<button class="pri" data-iv="kan" data-q="${q.id}">${icon('check')} ${jam ? tx('firstsub.join') : tx('firstsub.can')}</button><button data-iv="niet" data-q="${q.id}">${icon('x')} ${tx('firstsub.cant')}</button>`;
  }
  return `<article class="ivq${q.last_minute ? ' lm' : ''}${q.picked || q.answer === 'niet' ? ' done' : ''}" data-q="${q.id}">
    <div class="ivqdate" aria-hidden="true"><span>${esc(d.toLocaleDateString(locale(), { weekday: 'short' }))}</span><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString(locale(), { month: 'short' }))}</span></div>
    <div class="ivqbody">
      <div class="ivkick">${kicker}</div>
      <h3>${title}</h3>
      <p class="ivwhat">${what}</p>
      <p class="ivfacts">${facts}</p>
      ${schedule ? `<p class="ivfacts">${esc(schedule)}</p>` : ''}
      ${!jam ? `<p class="ivwhat" data-iv-terms${q.fee?' data-iv-offer':''}>${tx('gigsub.songs', { n:q.songs })}${q.fee ? ' · '+esc(tx('gigsub.amount',{fee:euro(q.fee)})) : ''}</p>` : ''}
      ${q.note ? `<p class="ivquote">${esc(q.note)}</p>` : ''}
      ${jam && q.rules ? `<p class="ivfacts"><b>${tx('firstsub.rules')}</b> ${esc(q.rules)}</p>` : ''}
      <div class="ivqacts">${acts}</div>
      ${q.picked ? '' : `<p class="ivfine">${tx('firstsub.as', { name: esc(q.as) })} ${jam ? tx('firstsub.signUp') + (q.rules ? tx('firstsub.agree') : '') + '.' : tx('firstsub.private')}</p>`}
    </div></article>`;
}

/** Questions in Scene → Voor jou (empty: nothing shown). */
export async function showQuestions(el: HTMLElement, initial?: Question[]) {
  css();
  const r = initial ? { ok: true, j: initial } : await api<Question[]>('GET', '/api/invaller/vragen', undefined, true);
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
    if (!res.ok) { toast(invalReason(res.j, res.status === 409 ? tx('firstsub.closed') : tx('firstsub.failed')), 4000, 'shake'); showQuestions(el); return }
    const q = r.j.find(x => x.id === id);
    toast(answer === 'niet' ? tx('firstsub.declined')
      : q?.kind === 'jam' ? (res.j.status === 'waitlist' ? tx('firstsub.wait') : tx('firstsub.joined'))
        : tx('firstsub.answered', { band: q?.band ?? tx('firstsub.band') }), 4000, answer === 'kan' ? 'nod' : undefined);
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
  // A switch that cannot be used says so (aria-disabled), so the row never poses as a control (W27, affordance).
  const sw = (inst: string) => `<li><label class="ivsw${blocked && !o.instruments.includes(inst) ? ' dim" aria-disabled="true' : ''}"><span><b>${tx('firstsub.available')} <span class="ivinst">${esc(storedInstrument(inst))}</span></b></span>
    <input type="checkbox" class="ivtg" role="switch" data-inst="${esc(inst)}"${o.instruments.includes(inst) ? ' checked' : ''}${blocked && !o.instruments.includes(inst) ? ' disabled' : ''} aria-label="${tx('firstsub.available')} ${esc(storedInstrument(inst))}"></label></li>`;
  el.innerHTML = `<section class="ivsec" id="ivList" aria-labelledby="ivListH">
    <h3 id="ivListH">${icon('users')} ${tx('firstsub.list')}</h3>
    <p class="ivlead">${tx('firstsub.intro')}</p>
    ${blocked ? `<p class="ivnote ivwarn" id="ivRefused">${icon('lock')}<span>${esc(invalReason(res.can, tx('firstsub.forbidden')))}</span></p>` : ''}
    <div class="ivfields">
      <label>${tx('firstsub.region')}<select id="ivRegion"${blocked ? ' disabled' : ''}><option value="">${tx('firstsub.chooseRegion')}</option>${res.regions.map(x => `<option value="${esc(x.id)}"${x.id === o.region ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      ${res.hats.length > 1 ? `<label>${tx('firstsub.hat')}<select id="ivHat"${blocked ? ' disabled' : ''}>${res.hats.map(h => `<option value="${h.id}"${h.id === o.member ? ' selected' : ''}>${esc(h.label)}</option>`).join('')}</select></label>` : ''}
    </div>
    ${rows.length ? `<ul class="ivsws" id="ivSws">${rows.map(sw).join('')}</ul>` : ''}
    <div class="ivadd"><select id="ivAdd" aria-label="${esc(tx('firstsub.add'))}"${blocked ? ' disabled' : ''}><option value="">${rows.length ? tx('firstsub.more') : tx('firstsub.choose')}</option>${instOptions(res.instruments.filter(x => !shown.has(x)))}</select></div>
    <ul class="ivsws"><li><label class="ivsw${!any || blocked ? ' dim" aria-disabled="true' : ''}"><span><b>${tx('firstsub.last')}</b><span class="small">${tx('firstsub.urgent')}</span></span>
      <input type="checkbox" class="ivtg" role="switch" id="ivLast"${o.last_minute ? ' checked' : ''}${!any || blocked ? ' disabled' : ''} aria-label="${esc(tx('firstsub.lastLabel'))}"></label></li></ul>
    ${freeHtml(res, any, blocked)}
    <p class="ivfine">${tx('firstsub.privacy', { max: res.ask_max })}</p>
  </section>`;
  bindFree(el, cardInstruments);
  // From a moment card (moments.ts): /ik/muzikantkaart#invallerlijst lands here.
  if (location.hash === '#invallerlijst') { history.replaceState(null, '', location.pathname); requestAnimationFrame(() => document.getElementById('ivList')?.scrollIntoView({ block: 'start', behavior: 'smooth' })) }
  const save = async (next: Partial<OptIn>, msg: (o: OptIn) => string) => {
    const body: OptIn = { ...o, ...next };
    const s = await api<OptIn>('PUT', '/api/me/invaller', body);
    if (!s.ok) {
      toast(invalReason(s.j, tx('firstsub.saveFailed')), 4000, 'shake');
      showOptIn(el, cardInstruments);
      return;
    }
    toast(msg(s.j), 3500, 'nod');
    showOptIn(el, cardInstruments);
  };
  el.onchange = e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.id === 'ivAdd' && t.value) { el.dataset.extra = [...extra, t.value].join(','); showOptIn(el, cardInstruments); return }
    if (t.id === 'ivRegion') { save({ region: t.value }, () => tx('firstsub.regionSaved')); return }
    if (t.id === 'ivHat') { save({ member: +t.value }, () => tx('firstsub.saved')); return }
    if (t.id === 'ivLast') { save({ last_minute: (t as HTMLInputElement).checked }, x => x.last_minute ? tx('firstsub.urgentOn') : tx('firstsub.urgentOff')); return }
    const inst = (t as HTMLElement).dataset.inst;
    if (!inst) return;
    const on = (t as HTMLInputElement).checked;
    if (on && !o.region && !(document.getElementById('ivRegion') as HTMLSelectElement)?.value) {
      (t as HTMLInputElement).checked = false;
      toast(tx('firstsub.regionFirst'), 3500, 'shake');
      document.getElementById('ivRegion')?.focus();
      return;
    }
    const insts = on ? [...o.instruments, inst] : o.instruments.filter(x => x !== inst);
    save({ instruments: insts, region: o.region || (document.getElementById('ivRegion') as HTMLSelectElement).value, last_minute: insts.length ? o.last_minute : false },
      () => on ? tx('firstsub.listed', { instrument: storedInstrument(inst) }) : insts.length ? tx('firstsub.removed', { instrument: storedInstrument(inst) }) : tx('firstsub.left'));
  };
}

// ---------- Vrij voor invalwerk (E94) ----------

const localDay = (offset = 0) => {
  const t = new Date();
  t.setDate(t.getDate() + offset);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

/** The dep's own free dates, under the list's switches: off by default,
 *  locked until an instrument is on; each row says how many of its days a
 *  band claimed (they do not show), never which band. */
function freeHtml(res: OptInRes, on: boolean, blocked: boolean) {
  const free = res.free ?? [], dis = !on || blocked ? ' disabled' : '';
  const row = (r: FreeRange) => {
    const label = runLabel(r, locale());
    return `<li data-free="${r.id}"><span><b>${esc(label)}</b>${r.busy ? `<span class="small">${tn('firstsub.freeBusy', r.busy)}</span>` : ''}</span>
      <button type="button" data-free-del="${r.id}" aria-label="${esc(tx('firstsub.freeRemove', { day: label }))}">${icon('x')}</button></li>`;
  };
  return `<div class="ivfree" id="ivFree">
    <h4 id="ivFreeH">${icon('calendar')} ${tx('firstsub.freeH')}</h4>
    <p class="ivlead">${tx('firstsub.freeLead')}</p>
    ${!on && !blocked ? `<p class="ivnote" id="ivFreeOff">${icon('lock')}<span>${tx('firstsub.freeOff')}</span></p>` : ''}
    <form class="ivfreeform" id="ivFreeForm" aria-labelledby="ivFreeH">
      <label>${tx('firstsub.freeFrom')}<input type="date" name="from" id="ivFreeFrom" min="${localDay()}" max="${localDay(365)}" required${dis}></label>
      <label>${tx('firstsub.freeTo')}<input type="date" name="to" id="ivFreeTo" min="${localDay()}" max="${localDay(365)}"${dis}></label>
      <button class="pri" id="ivFreeAdd"${dis}>${icon('plus')} ${tx('firstsub.freeAdd')}</button>
    </form>
    ${free.length ? `<ul class="ivfreelist" id="ivFreeList" aria-labelledby="ivFreeH">${free.map(row).join('')}</ul>` : `<p class="small" id="ivFreeEmpty">${tx('firstsub.freeEmpty')}</p>`}
    ${free.length > 1 ? `<div class="ivfreeacts"><button type="button" class="sm" id="ivFreeClear">${tx('firstsub.freeClear')}</button></div>` : ''}
  </div>`;
}

function bindFree(el: HTMLElement, cardInstruments: string[]) {
  const f = el.querySelector<HTMLFormElement>('#ivFreeForm');
  if (!f) return;
  const from = f.elements.namedItem('from') as HTMLInputElement, to = f.elements.namedItem('to') as HTMLInputElement;
  from.onchange = () => { to.min = from.value || to.min; if (to.value && to.value < from.value) to.value = '' };
  const redraw = (focus: string) => showOptIn(el, cardInstruments).then(() => document.getElementById(focus)?.focus({ preventScroll: true }));
  f.onsubmit = async e => {
    e.preventDefault();
    if (!from.value) { from.focus(); return }
    const btn = f.querySelector<HTMLButtonElement>('#ivFreeAdd')!;
    btn.disabled = true;
    const r = await api('POST', '/api/me/invaller/vrij', { from: from.value, to: to.value });
    btn.disabled = false;
    if (!r.ok) { toast(invalReason(r.j, tx('firstsub.saveFailed')), 5000, 'shake'); return }
    toast(tx('firstsub.freeSaved'), 3500, 'nod');
    redraw('ivFreeFrom');
  };
  el.querySelector<HTMLElement>('#ivFreeList')?.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-free-del]');
    if (!b) return;
    const r = await api('DELETE', `/api/me/invaller/vrij/${b.dataset.freeDel}`);
    if (!r.ok) { toast(tx('firstsub.saveFailed'), 4000, 'shake'); return }
    toast(tx('firstsub.freeRemoved'), 3500, 'nod');
    redraw('ivFreeFrom');
  });
  const clear = el.querySelector<HTMLElement>('#ivFreeClear');
  if (clear) clear.onclick = () => arm(clear, tx('firstsub.freeClearAsk'), async () => {
    const r = await api('DELETE', '/api/me/invaller/vrij');
    if (!r.ok) { toast(tx('firstsub.saveFailed'), 4000, 'shake'); return }
    toast(tx('firstsub.freeCleared'), 3500, 'nod');
    redraw('ivFreeFrom');
  });
}

// ---------- the planner: Invaller zoeken on an event ----------

/** A slot under a planner event card (bevestigd, today or later). missing: roles the day lacks. */
export function invalSlot(id: number, missing: string[] = []) {
  return `<section class="ivslot" data-inval="${id}" data-missing="${esc(missing.join(','))}" hidden></section>`;
}

const state = new Map<number, { res?: BandRes; open?: boolean; picked: Set<string>; extra: string[]; region?: string; note?: string; fee?: string }>();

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
  const who = `<span class="who"><b>${esc(a.name)} · ${esc(storedInstrument(a.instrument))}</b>${playedHint(a.played_with) || a.knows ? `<span class="ivhints">${playedHint(a.played_with)}${knowsHint(a.knows)}</span>` : ''}
    ${a.picked ? `<span class="small">${a.picked_by ? tx('firstsub.pickedBy', { name: esc(a.picked_by) }) : tx('firstsub.picked')}</span>` : ''}</span>`;
  let acts = '';
  let later = '';
  if (a.picked) {
    // One next step after Kiezen (A2 BC-19): the person's own brief for this date; an account only when they come back.
    const brief = res.lid && !!q.event && personalBriefs({ id: q.event, day: q.day, kind: res.event_kind, state: res.event_state });
    const invite = (cls: string) => `<button class="sm${cls}" data-iv="invite" data-name="${esc(a.name)}" data-conv="${a.conv || 0}" data-ev="${q.event || 0}" data-role="${esc(q.instrument)}" data-day="${esc(q.day)}" data-tip="${esc(tx('firstsub.inviteHint'))}">${icon('link')} ${tx('firstsub.invite')}</button>`;
    acts = `${brief ? `<button class="sm pri" data-iv="brief" data-id="${q.event}" data-member="0" data-role="${esc(q.instrument)}" data-name="${esc(a.name)}" data-fee="${q.fee ?? 0}" data-tip="${esc(tx(res.event_kind === 'repetitie' ? 'pbrief.tipReh' : 'pbrief.tip'))}">${icon('link')} <span>${tx('pbrief.button')}</span></button>` : ''}
      ${a.conv ? `<button class="sm${brief ? '' : ' pri'}" data-iv="conv" data-conv="${a.conv}">${icon('chat')} ${tx('firstsub.chat')}</button>` : a.space ? `<button class="sm" data-iv="space" data-space="${a.space}">${icon('space')} ${tx('firstsub.space')}</button>` : ''}
      ${res.lid && !brief ? invite('') : ''}`;
    if (res.lid && brief) later = `<details class="ivlater"><summary>${tx('firstsub.later', { name: esc(a.name) })}</summary><p class="small">${tx('firstsub.inviteHint')}</p>${invite('')}</details>`;
  } else if (q.state === 'open') {
    acts = `<button class="sm pri" data-iv="pick" data-req="${q.id}" data-ask="${a.id}" data-name="${esc(a.name)}">${icon('check')} ${tx('firstsub.pick')}</button>`;
  }
  return `<li class="ivp">${av(a.name, a.id)}${who}<span class="acts">${acts}</span>${later}</li>`;
}

function reqHtml(q: Req, res: BandRes) {
  const pill = q.state === 'found' ? `<span class="ivpill found">${icon('check')} ${tx('firstsub.found')}</span>` : q.last_minute ? `<span class="ivpill lm">${tx('firstsub.line')}</span>` : `<span class="ivpill">${tx('firstsub.active')}</span>`;
  const list = q.answers.length ? `<ul class="ivppl">${q.answers.map(a => answerRow(q, a, res)).join('')}</ul>`
    : `<p class="ivwait"><span class="dot"></span> ${tx('firstsub.waiting', { region: esc(q.region_name ?? q.region) })}</p>`;
  return `<div class="ivreq" data-req="${q.id}">
    <div class="ivhead"><h4>${esc(storedInstrument(q.instrument))}</h4>${pill}</div>
    ${q.fee ? `<span class="ivwhat">${esc(tx('gigsub.amount',{fee:euro(q.fee)}))}</span>` : ''}
    ${list}
    ${q.board_post ? `<a class="btn sm" href="/scene/prikbord/${q.board_post}">${tx('gigsub.view')}</a>`
      : q.kind==='invaller' && q.state==='open' && !q.answers.length && res.lid && res.can.ok ? `<p class="ivnote">${esc(tx('gigsub.public',{band:app.me?.workspace.name??'',instrument:storedInstrument(q.instrument),region:q.region_name??q.region,day:longDay(q.day),part:PART(q.part,q.day)}))}</p>
      <button class="sm" data-iv="post" data-req="${q.id}">${tx('gigsub.post')}</button>` : ''}
    <div class="ivfoot"><span>${tx('firstsub.asked', { name: esc(q.asked_by) })}${q.note ? ` · “${esc(q.note)}”` : ''}</span><span class="sp"></span>${q.state === 'open' ? `<button class="sm" data-iv="close" data-req="${q.id}">${tx('firstsub.stop')}</button>` : ''}</div>
  </div>`;
}

function formHtml(id: number, res: BandRes) {
  const st = state.get(id)!, lim = res.limits;
  const taken = new Set(res.requests.filter(q => q.state === 'open').map(q => q.instrument));
  const pills = [...new Set([...COMMON, ...st.extra, ...st.picked])].filter(x => res.instruments.includes(x));
  const datesLeft = lim.dates_max - lim.dates.length;
  const lm = res.last_minute;
  return `<form class="ivform${lm ? ' lm' : ''}" data-ivform="${id}">
    ${lm ? `<p class="ivnote ivwarn">${icon('warn')}<span><b>${tx('firstsub.line')}</b>: ${tx('firstsub.soon')}</span></p>` : ''}
    <fieldset><legend>${tx('firstsub.which')}</legend>
      <div class="ivchips" role="group">${pills.map(x => `<button type="button" data-chip="${esc(x)}" class="ivchip${st.picked.has(x) ? ' on' : ''}" aria-pressed="${st.picked.has(x)}"${taken.has(x) ? `${offTip(true)} data-tip="${esc(tx('firstsub.already'))}"` : ''}>${esc(storedInstrument(x))}</button>`).join('')}
        <select data-iv="more" aria-label="${esc(tx('firstsub.other'))}"><option value="">${tx('firstsub.otherOption')}</option>${instOptions(res.instruments.filter(x => !pills.includes(x)))}</select></div>
    </fieldset>
    <label class="f"><span>${tx('firstsub.region')}</span><select name="region">${res.regions.map(x => `<option value="${esc(x.id)}"${x.id === (st.region ?? res.region) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="f"><span>${tx('firstsub.extra')} <span class="ivopt">${tx('firstsub.optional')}</span></span><textarea name="note" rows="2" maxlength="200" placeholder="${esc(tx('firstsub.note'))}">${esc(st.note ?? '')}</textarea></label>
    ${res.event_kind==='optreden'?feeField(st.fee):''}
    <p class="ivhow">${tx('firstsub.audience', { max: res.ask_max })}
      ${lim.dates.length ? tx('firstsub.leftDates', { left: Math.max(0, datesLeft), max: lim.dates_max }) : tx('firstsub.maxDates', { max: lim.dates_max })}</p>
    <div class="row"><button class="pri" type="submit">${icon('send')} ${lm ? tx('firstsub.call') : tx('firstsub.ask')}</button><button type="button" data-iv="cancel">${tx('firstsub.cancel')}</button></div>
  </form>`;
}

function drawSlot(el: HTMLElement, id: number) {
  const st = state.get(id);
  const res = st?.res;
  if (!res) return;
  el.hidden = false;
  const reqs = res.requests;
  const canAsk = res.can.ok;
  const head = `<div class="ivhead"><h4>${icon('users')} ${tx('firstsub.search')}</h4>${res.last_minute ? `<span class="ivpill lm">${tx('firstsub.soonLabel')}</span>` : ''}</div>`;
  let body = reqs.map(q => reqHtml(q, res)).join('');
  if (st!.open) body += formHtml(id, res);
  else if (canAsk) body += `<div class="row"><button class="sm" data-iv="open" data-tip="${esc(tx('firstsub.searchHint'))}">${icon('plus')} ${reqs.length ? tx('firstsub.another') : res.last_minute ? tx('firstsub.tonightCall') : tx('firstsub.search')}</button></div>`;
  else if (!reqs.length) body += `<p class="ivfine">${esc(invalReason(res.can, tx('firstsub.forbidden')))}</p>`;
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
    // For this date (K47 step 3): until the day after, on the part, with the set as leerlijst.
    case 'invite': return offerTrial(b, b.dataset.name || '', +b.dataset.conv!, +b.dataset.ev! ? { event: +b.dataset.ev!, role: b.dataset.role!, day: b.dataset.day! } : undefined);
    case 'close': arm(b, tx('firstsub.withdraw'), async () => {
      const r = await api('POST', `/api/invaller/verzoeken/${b.dataset.req}/close`);
      toast(r.ok ? tx('firstsub.withdrawn') : tx('firstsub.failed'), 4000, r.ok ? 'nod' : 'shake');
      loadSlot(el, id);
    }); return;
    case 'post': {
      b.setAttribute('disabled','');
      const r=await api<{id:number}>('POST', `/api/invaller/verzoeken/${b.dataset.req}/prikbord`, {});
      if (!el.isConnected) return;
      b.removeAttribute('disabled');
      if (r.ok) nav('/scene/prikbord/'+r.j.id);
      else {
        toast(tx(r.status===429 || r.status===409 && (r.j as {limit?:boolean})?.limit ? 'gigsub.limit':'gigsub.postFailed'),5000,'shake');
        void loadSlot(el,id);
      }
      return;
    }
    case 'pick': return pick(el, id, +b.dataset.req!, +b.dataset.ask!, b.dataset.name!);
    case 'brief': { const q = st.res.requests.find(q => q.event === +b.dataset.id!); if (q) void openPersonBrief(b, { id: q.event, day: q.day, kind: st.res.event_kind, state: st.res.event_state }); return }
  }
}

function slotChange(e: Event, el: HTMLElement, id: number) {
  const t = e.target as HTMLSelectElement;
  const st = state.get(id);
  if (!st) return;
  if (t.dataset.iv === 'more' && t.value) { st.extra.push(t.value); st.picked.add(t.value); keepForm(el, st); drawSlot(el, id) }
}

function keepForm(el: HTMLElement, st: { region?: string; note?: string; fee?: string }) {
  const f = el.querySelector<HTMLFormElement>('form.ivform');
  if (!f) return;
  st.region = (f.elements.namedItem('region') as HTMLSelectElement).value;
  st.fee = f.querySelector<HTMLInputElement>('[name=fee]')?.value;
  st.note = (f.elements.namedItem('note') as HTMLTextAreaElement).value;
}

async function slotSubmit(e: SubmitEvent, el: HTMLElement, id: number) {
  const f = e.target as HTMLFormElement;
  if (!f.matches('.ivform')) return;
  e.preventDefault();
  const st = state.get(id)!;
  keepForm(el, st);
  const fee=askFee(f);
  if (fee===null) return;
  const instruments = [...st.picked].filter(x => !st.res!.requests.some(q => q.state === 'open' && q.instrument === x));
  if (!instruments.length) { toast(tx('firstsub.select'), 3500, 'shake'); return }
  const btn = f.querySelector<HTMLButtonElement>('[type=submit]')!;
  btn.disabled = true;
  const r = await api('POST', `/api/planner/events/${id}/invaller`, { instruments, fee, region: st.region, note: st.note ?? '' });
  btn.disabled = false;
  if (!r.ok) { toast(invalReason(r.j, tx('firstsub.askFailed')), 6000, 'shake'); return }
  st.open = false; st.picked.clear(); st.extra = []; st.note = ''; st.fee='';
  toast(tx(instruments.length > 1 ? 'firstsub.sentMany' : 'firstsub.sent'), 4500, 'nod');
  loadSlot(el, id);
}

/** Pick someone who can: the chooser (a 1-on-1 by default) and a first message. */
function pick(el: HTMLElement, id: number, req: number, ask: number, name: string) {
  const res = state.get(id)?.res, member=owner();
  const q = res?.requests.find(x => x.id === req);
  // One next step after Kiezen (A2 BC-19): where the date may get a personal brief, that is it, with the name
  // and the offered fee filled in; the date invitation (an account) waits until they come back.
  const brief = res && q?.kind === 'invaller' && q.event && personalBriefs({ id: q.event, day: q.day, kind: res.event_kind, state: res.event_state }) ? q : undefined;
  const gig = !brief && res?.event_kind==='optreden' && q?.kind==='invaller' ? q : undefined;
  const { dialog: d, show: showForm } = formDialog('ask');
  const hid = 'ivd' + uid();
  d.className = 'dlg pairdlg'; d.setAttribute('aria-labelledby', hid);
  d.innerHTML = `<form method="dialog" id="ivPick"><h2 id="${hid}">${icon('check')}<span>${tx('firstsub.chooseName',{name: esc(name)})}</span></h2>
    <p class="small">${tx('firstsub.forDay',{day: esc(q ? longDay(q.day) : tx('firstsub.day'))})}${q ? ` (${esc(storedInstrument(q.instrument))})` : ''}. ${tx('firstsub.notify', { name: esc(name) })}</p>
    ${gig ? `<p class="small">${esc(tx('gigsub.approve',{day:longDay(dayAfter(gig.day))}))}</p>
    <label class="dlgf">${tx('gigsub.after')}<select name="after"><option value="aanhang">${tx('gigsub.fan')}</option><option value="oud-lid">${tx('gigsub.former')}</option></select></label>` : ''}
    ${pairFields({ other: name, mine: app.me?.workspace.name ?? tx('firstsub.yourBand') })}
    <label class="dlgf">${tx('firstsub.first')}<textarea name="text" rows="3" maxlength="500" required>${tx('firstsub.greeting', { name: esc(name), day: esc(q ? longDay(q.day) : tx('firstsub.day')) })}</textarea></label>
    <div class="dlga"><button type="button" value="">${tx('firstsub.cancel')}</button><button class="pri" value="ok">${icon('send')} ${tx(gig?'gigsub.pick':'firstsub.send')}</button></div></form>`;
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
    const after = f.querySelector<HTMLSelectElement>('[name=after]')?.value;
    const r = await api<PairRes>('POST', `/api/invaller/verzoeken/${req}/pick`, { ask, text, mode: pairOf(f) });
    btn.disabled = false;
    if (!r.ok) { toast(invalReason(r.j, tx('firstsub.pickFail')), 5000, 'shake'); end(); loadSlot(el, id); return }
    end();
    toast(r.j.mode === 'pair' ? tx('firstsub.pair', { name }) : tx('firstsub.room', { name }), 6000, 'nod');
    if (member!==owner()) return;
    nav(pairPath(r.j));
    // The chooser explicitly requested a reviewed date invite. Its bearer
    // link stays in the leader's dialog, never in the first message.
    if (gig) offerTrial(el,name,undefined,{event:gig.event,role:gig.instrument,day:gig.day,after,prepare:true});
    if (brief && res) {
      const b = document.createElement('button');
      Object.assign(b.dataset, { member: '0', role: brief.instrument, name, fee: String(brief.fee ?? 0) });
      void openPersonBrief(b, { id: brief.event, day: brief.day, kind: res.event_kind, state: res.event_state });
    }
  };
  showForm();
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
    ? `<button class="sm"${offTip(true)} data-tip="${esc(tx('firstsub.once'))}">${icon('check')} ${tx('firstsub.done', { instrument: esc(storedInstrument(i.instrument)) })}</button>`
    : `<button class="sm${i.cap && i.going < i.cap ? ' pri' : ''}" data-sc="call" data-inst="${esc(i.instrument)}"${can && !can.ok ? ' disabled' : ''}>${icon('send')} ${tx('firstsub.callLabel', { instrument: esc(storedInstrument(i.instrument)) })}${i.cap ? ` <span class="small">(${i.going}/${i.cap})</span>` : ''}</button>`;
  return `<section class="scsec" id="scCall"><h3>${icon('people')} ${tx('firstsub.calls')}</h3>
    <p class="small">${tx('firstsub.jamHow')}${limits ? tx('firstsub.counts', { max: limits.dates_max }) : tx('firstsub.limit')}.</p>
    ${can && !can.ok ? `<p class="ivnote ivwarn">${icon('lock')}<span>${esc(invalReason(can, tx('firstsub.forbidden')))}</span></p>` : ''}
    <div class="ivcalls">${offer.map(btn).join('')}</div></section>`;
}

/** The host taps Oproep: drums. */
export async function jamCall(ev: number, inst: string, personal = false): Promise<boolean> {
  const r = await api('POST', `/api/scene/${personal ? 'avonden' : 'events'}/${ev}/oproep`, { instrument: inst });
  toast(r.ok ? tx('firstsub.called', { instrument: storedInstrument(inst) }) : invalReason(r.j, tx('firstsub.failed')), 5000, r.ok ? 'nod' : 'shake');
  return r.ok;
}

/** May a planner event get the Invaller slot? (bevestigd, a gig or rehearsal, today or later; lid or invaller). */
export function invalFor(e: { state: string; kind: string; day: string }, today: string) {
  return e.state === 'bevestigd' && (e.kind === 'optreden' || e.kind === 'repetitie' || e.kind === 'studio') && e.day >= today && may('beheer'); // asking is a lid's (invalMay)
}
