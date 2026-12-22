import { t as uiText, uiAttribute, fmtDate } from './i18n.ts';
// The jam board for the night (DESIGN §7.0.3, E96): the acting host sees
// who is up now and next per instrument, the balance per instrument, and
// moves people into a round by tap (a name → that instrument's players →
// one tap), or leaves a place open for the house band. The rotation itself
// is derived (jamboard.ts): the suggested line-up per song, or, without
// songs in the pool, whoever played least goes next. A place set by hand
// is the night's (internal/server/nightplaces.go): every host's phone shows
// it; which round is Nu stays on this device.
// Walk-ins (internal/server/walkins.go): someone who walked in without
// signing up goes on the list with a name and an instrument and plays in
// the rotation after the sign-ups; from the list the host invites them for
// the next time (a musician invite on the host's own quota).
import { beginMark } from './beginhier.ts';
import { esc, api, toast, copy, arm, mascot } from './core.ts';
import { icon } from './icons.ts';
import { instSelect, instValue, wireInst, instStyle, showInst } from './instpick.ts';
import { serverProblem } from './serverproblem.ts';
import { runBoard, balance, stepKey, type BoardInput, type BoardPlayer, type Place, type Step } from './jamboard.ts';

interface Slot { instrument: string; player: number; name: string }
interface Song { song: number; title: string; slots: Slot[] }
interface Signup { id: number; category: string; status: string; instrument?: string; name: string; band: string }
export interface Offered { instrument: string; cap: number }
export interface WalkIn { id: number; name: string; instrument?: string; created: number; invited?: number; expires?: number; joined?: boolean }
export interface WalkInInvite { ok: boolean; free?: number; quota?: number; refusal?: Record<string, unknown> }
export interface WalkIns { list: WalkIn[]; invite?: WalkInInvite; places?: Place[]; host: string; redraw: () => void }

/** The highest round a place may name (store.MaxNightRound). */
const MAX_ROUND = 199;

const CSS = `
.nightwalk{border-top:1px solid var(--line);margin-top:12px;padding:10px 0 12px}
.nightwalk h4{margin:0 0 6px;font-size:15px}
.nightwalkers{list-style:none;margin:0;padding:0}
.nightwalkers li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.nightwalkers li:first-child{border-top:0}
.nightwalkers .who{flex:1 1 140px;min-width:0;overflow-wrap:anywhere}
.nightwalkers .who .small{display:block;color:var(--mut)}
.nightwalkers button{min-height:44px}
.nightwalkers .made{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.nightwalkers .made input{flex:1 1 200px;min-width:0;min-height:44px;font-size:16px}
.nightwalkadd{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
.nightwalkadd input[name=wname]{flex:1 1 140px;min-width:0;min-height:48px;font-size:16px}
.nightwalkadd .instpick{flex:1 1 160px}
.nightwalkadd select{min-height:48px;font-size:16px}
.nightwalkadd button{min-height:48px}
.nightbal{list-style:none;margin:0 0 4px;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.nightbal li{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:4px 10px;border:1px solid var(--line);border-radius:999px;font-size:15px}
.nightbal li b{font-size:17px}
.nightbal li.none{border:2px solid var(--warn);font-weight:700}
.nightbal .ic{width:16px;height:16px}
.nightcell button{display:block;width:100%;white-space:normal;min-height:48px;padding:6px 10px;text-align:left;font-size:18px;line-height:1.25;background:transparent;color:var(--ink);border:1px solid var(--line);border-radius:10px;overflow-wrap:anywhere}
.nightcell button[aria-expanded=true]{border:2px solid var(--ink)}
.nightcell button.set{border:2px dashed var(--ink)}
.nightcell button .ic{width:16px;height:16px;margin-right:6px;vertical-align:-2px}
.nightpair>.nightcell:first-child button{font-weight:700}
.nightpick{margin:6px 0 4px;padding:8px;border:2px solid var(--ink);border-radius:12px;display:grid;gap:6px}
.nightpick p{margin:0 0 2px;font-size:15px}
.nightpick button{display:flex;white-space:normal;justify-content:space-between;align-items:center;gap:10px;min-height:48px;font-size:17px;text-align:left}
.nightpick button>span:first-child{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.nightpick button>span.small{flex:none}
.nightpick button .ic{width:16px;height:16px;margin-right:6px;vertical-align:-2px}
.nightpick button .small{font-weight:400}
.nightpick button[aria-pressed=true]{font-weight:700}
@media (min-width:700px){.nightpick{grid-template-columns:repeat(2,minmax(0,1fr))}.nightpick p{grid-column:1/-1}}
`;
let styled = false;
function style() {
  if (styled) return;
  styled = true;
  instStyle();
  document.head.append(Object.assign(document.createElement('style'), { id: 'hostNightCss', textContent: CSS }));
}

// A link just made: its code is shown only now (per walk-in, until reload).
const made = new Map<number, string>();
// What the host was typing, kept across the page's live redraws.
const draft = new Map<number, { name: string; inst: string }>();

// The place being chosen (survives the page's live redraws).
let picking: { event: number; at: number; inst: string } | null = null;

export function hostNight(panel: HTMLDetailsElement, event: number, offered: Offered[], songs: Song[], signups: Signup[], walk?: WalkIns) {
  style();
  const walkins = walk?.list ?? [];
  const players = new Map<string, BoardPlayer[]>();
  const play = (instrument: string, p: BoardPlayer) => {
    const queue = players.get(instrument) ?? [];
    queue.push(p);
    players.set(instrument, queue);
  };
  for (const r of signups) {
    if (r.category !== 'meespelen' || r.status !== 'going' || !r.instrument) continue;
    play(r.instrument, { id: r.id, name: r.name + ' · ' + r.band });
  }
  // Walk-ins play after the sign-ups, as in the server's line-up.
  for (const w of walkins) if (w.instrument) play(w.instrument, { id: -w.id, name: w.name });
  const instruments = [...new Set([...offered.map(o => o.instrument), ...players.keys(), ...songs.flatMap(r => r.slots.map(s => s.instrument))])];
  const input: BoardInput = { instruments, players, songs, places: [...(walk?.places ?? [])] };
  const caps = new Map(offered.map(o => [o.instrument, o.cap]));
  // Store only the pool item id or round number. Re-read names from the
  // authorised event on every refresh, including removals and promotions.
  const key = 'ak.jam.' + event + (songs.length ? '.song' : '.round');
  let saved = 0;
  try { saved = Number(sessionStorage.getItem(key)) } catch {}
  let index = songs.length ? Math.max(0, songs.findIndex(row => row.song === saved)) :
    Number.isSafeInteger(saved) && saved > 0 ? Math.min(saved, MAX_ROUND) : 0;
  if (picking && picking.event !== event) picking = null;
  const title = (at: number) => songs.length ? songs[at]?.title ?? uiText('firstday.end') : uiText('walkin.round', { n: at + 1 });
  const exists = (at: number) => songs.length ? !!songs[at] : at <= MAX_ROUND;
  panel.innerHTML = `<summary>${uiText('uiAgenda.avondlijst')}</summary>
    <ul class="nightbal" aria-label="${uiAttribute('board.balance')}"></ul>
    <div class="nightrows" aria-live="polite"></div>
    <div class="nightsteps"><button type="button" data-step="-1">${uiText('firstmovie.prev')}</button><button type="button" class="pri" data-step="1">${uiText('firstmovie.next')}</button></div>
    <p class="small">${songs.length ? uiText('uiAgenda.volgensDeVoorgesteldeBezetting') : uiText('board.fair')} ${uiText('board.tapHint')} ${uiText('uiAgenda.alleenJijBladertOpDit')}</p>
    ${walk ? walkHtml(event, walk) : ''}`;
  // Begin hier for an organiser: Kijk hoe de avondlijst werkt (startbegin.go).
  panel.addEventListener('toggle', () => { if ((panel as HTMLDetailsElement).open) beginMark('list') });
  const back = panel.querySelector<HTMLButtonElement>('[data-step="-1"]')!;
  const next = panel.querySelector<HTMLButtonElement>('[data-step="1"]')!;
  const rows = panel.querySelector<HTMLElement>('.nightrows')!;
  panel.querySelector<HTMLElement>('.nightbal')!.innerHTML = balance(input, caps).map(b => b.players
    ? `<li data-bal="${esc(b.instrument)}">${esc(showInst(b.instrument))} <b>${b.cap ? `${b.players}/${b.cap}` : b.players}</b></li>`
    : `<li class="none" data-bal="${esc(b.instrument)}">${icon('warn')} ${esc(showInst(b.instrument))}: ${uiText('board.nobody')}</li>`).join('');
  let board: Step[] = [];
  function cellHtml(at: number, inst: string) {
    if (!exists(index + at)) return `<span class="nightcell">—</span>`;
    const c = board[index + at].get(inst)!;
    const shown = c.player === 0 ? uiText('board.house') : c.player === null ? uiText('firstday.open') : c.name;
    const open = picking?.at === at && picking.inst === inst;
    const label = `${at ? uiText('firstday.next') : uiText('firstday.now')} · ${showInst(inst)}: ${shown}${c.manual ? ' · ' + uiText('board.setByHand') : ''}`;
    return `<span class="nightcell"><button type="button" data-cell="${at}" data-inst="${esc(inst)}" aria-expanded="${open}" aria-label="${esc(label)}"${c.manual ? ' class="set"' : ''}>${c.manual ? icon('marker') : ''}${esc(shown)}</button></span>`;
  }
  function pickHtml(at: number, inst: string) {
    const c = board[index + at].get(inst)!, turns = board[index].turns;
    const list = players.get(inst) ?? [];
    const step = at ? uiText('board.pickNext', { step: title(index + at) }) : uiText('board.pickNow', { step: title(index) });
    return `<div class="nightpick" role="group" data-pick="${esc(inst)}" aria-label="${esc(step)}"><p><b>${esc(step)}</b> · ${esc(showInst(inst))}</p>
      ${list.map(p => {
        const n = turns.get(p.id) ?? 0;
        return `<button type="button" data-place="${p.id}" aria-pressed="${c.player === p.id}"><span>${c.player === p.id ? icon('check') : ''}${esc(p.name)}</span><span class="small">${n ? uiText('board.turns', { n }) : uiText('board.turns0')}</span></button>`;
      }).join('') || `<p class="small">${uiText('board.noneYet')}</p>`}
      <button type="button" data-place="0" aria-pressed="${c.player === 0}"><span>${c.player === 0 ? icon('check') : ''}${uiText('board.leaveOpen')}</span></button>
      ${c.manual ? `<button type="button" data-place="auto"><span>${icon('auto')}${uiText('board.auto')}</span></button>` : ''}</div>`;
  }
  function render() {
    board = runBoard(input, index + 1);
    back.disabled = index === 0;
    next.disabled = songs.length ? index >= songs.length - 1 : !players.size || index >= MAX_ROUND;
    if (picking && (!instruments.includes(picking.inst) || !exists(index + picking.at))) picking = null;
    rows.innerHTML = `<div class="nightpair"><div>${uiText('firstday.now')}<strong>${esc(title(index))}</strong></div><div>${uiText('firstday.next')}<strong>${esc(title(index+1))}</strong></div></div>
      ${instruments.map(i => `<div class="nightpart"><b>${esc(i)}</b><div class="nightpair">${cellHtml(0, i)}${cellHtml(1, i)}</div></div>${picking?.inst === i ? pickHtml(picking.at, i) : ''}`).join('') || `<p>${uiText('uiAgenda.nogGeenInstrumenten')}</p>`}`;
  }
  for (const button of [back, next]) button.onclick = () => {
    index += Number(button.dataset.step);
    picking = null;
    try { sessionStorage.setItem(key, String(songs[index]?.song ?? index)) } catch {}
    render();
  };
  const cellOf = (at: number, inst: string) => [...rows.querySelectorAll<HTMLButtonElement>(`[data-cell="${at}"]`)].find(b => b.dataset.inst === inst);
  let busy = false;
  rows.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const cell = t.closest<HTMLButtonElement>('[data-cell]');
    if (cell) {
      e.stopPropagation();
      const at = Number(cell.dataset.cell), inst = cell.dataset.inst!;
      picking = picking?.at === at && picking.inst === inst ? null : { event, at, inst };
      render();
      (picking ? rows.querySelector<HTMLButtonElement>('.nightpick button') : cellOf(at, inst))?.focus();
      return;
    }
    const pick = t.closest<HTMLButtonElement>('[data-place]');
    if (!pick || !picking || busy) return;
    e.stopPropagation();
    const { at, inst } = picking, step = stepKey(input, index + at), choice = pick.dataset.place!;
    busy = true;
    const r = choice === 'auto'
      ? await api('DELETE', `/api/scene/events/${event}/places?step=${encodeURIComponent(step)}&instrument=${encodeURIComponent(inst)}`)
      : await api<{ places: Place[] }>('PUT', `/api/scene/events/${event}/places`, { step, instrument: inst, player: Number(choice) });
    busy = false;
    if (!r.ok) { toast(uiText('board.placeFailed'), 5000, 'shake'); walk?.redraw(); return }
    input.places = choice === 'auto' ? input.places.filter(p => !(p.step === step && p.instrument === inst)) : (r.j as { places: Place[] }).places;
    picking = null;
    mascot('nod');
    render();
    cellOf(at, inst)?.focus();
  });
  render();
  if (walk) wireWalk(panel, event, walk);
}

/** Why the host cannot invite now, in their words ('' when they can). */
function inviteWhy(inv: WalkInInvite | undefined): string {
  if (!inv || inv.ok) return '';
  const r = inv.refusal;
  if (!r) return inv.quota !== undefined ? uiText('walkin.full') : uiText('walkin.inviteFailed');
  if (r.no_home) return uiText('uiBand.uitnodigenKanZodraJeBent');
  if (r.paused) return uiText('uiBand.nieuweUitnodigingenMakenStaatOp');
  return serverProblem(r, 'invites') ?? uiText('walkin.inviteFailed');
}

function walkHtml(event: number, walk: WalkIns): string {
  const why = inviteWhy(walk.invite), d = draft.get(event);
  const row = (w: WalkIn) => {
    const link = made.get(w.id);
    const state = w.joined ? `${icon('check')} ${uiText('walkin.joined')}`
      : w.invited ? uiText('walkin.invited', { date: esc(fmtDate(w.expires ?? 0, { day: 'numeric', month: 'long' })) }) : '';
    const act = w.joined || w.invited || why ? ''
      : `<button type="button" class="sm" data-walk="invite" data-id="${w.id}">${icon('send')} ${uiText('walkin.invite')}</button>`;
    return `<li data-walkin="${w.id}"><span class="who"><b>${esc(w.name)}</b> · ${esc(showInst(w.instrument ?? ''))}${state ? `<span class="small" data-walk-state>${state}</span>` : ''}</span>
      ${act}<button type="button" class="sm" data-walk="remove" data-id="${w.id}" aria-label="${uiAttribute('walkin.remove')}: ${esc(w.name)}">${icon('x')}</button>
      ${link && w.invited ? `<span class="made"><input readonly value="${esc(link)}" aria-label="${uiAttribute('gigsub.link')}">${'share' in navigator ? `<button type="button" class="sm pri" data-walk="share" data-id="${w.id}">${icon('share')} ${uiText('setlist.share')}</button>` : ''}<button type="button" class="sm" data-walk="copy" data-id="${w.id}">${icon('copy')} ${uiText('gigsub.copy')}</button><span class="small">${uiText('walkin.linkOnce')}</span></span>` : ''}</li>`;
  };
  return `<section class="nightwalk" id="scWalkIns"><h4>${uiText('walkin.title')}</h4>
    ${walk.list.length ? `<ul class="nightwalkers">${walk.list.map(row).join('')}</ul>` : `<p class="small">${uiText('walkin.empty')}</p>`}
    <form class="nightwalkadd" id="scWalkForm" novalidate>
      <input name="wname" maxlength="40" autocomplete="off" placeholder="${uiAttribute('walkin.name')}" aria-label="${uiAttribute('walkin.name')}" value="${esc(d?.name ?? '')}">
      ${instSelect({ name: 'winst', as: 'part', value: d?.inst ?? '', empty: uiText('walkin.instrument'), label: uiText('walkin.instrument') })}
      <button class="pri">${icon('plus')} ${uiText('walkin.add')}</button>
    </form>
    ${why && walk.list.some(w => !w.joined && !w.invited) ? `<p class="small" data-walk-why>${esc(why)}</p>` : ''}
    <p class="small">${uiText('walkin.private')}</p></section>`;
}

function wireWalk(panel: HTMLDetailsElement, event: number, walk: WalkIns) {
  const form = panel.querySelector<HTMLFormElement>('#scWalkForm');
  if (!form) return;
  wireInst(form);
  const nameField = form.elements.namedItem('wname') as HTMLInputElement;
  const instField = form.querySelector<HTMLSelectElement>('select[name=winst]')!;
  const keep = () => draft.set(event, { name: nameField.value, inst: instField.value });
  form.addEventListener('input', keep);
  form.addEventListener('change', keep);
  let busy = false;
  form.onsubmit = async e => {
    e.preventDefault();
    e.stopPropagation();
    const name = nameField.value.trim(), instrument = instValue(instField, 'part');
    if (!name) { toast(uiText('walkin.needName'), 4000, 'shake'); nameField.focus(); return }
    if (!instrument) { toast(uiText('walkin.needInstrument'), 4000, 'shake'); instField.focus(); return }
    if (busy) return;
    busy = true;
    const r = await api('POST', `/api/scene/events/${event}/walkins`, { name, instrument });
    busy = false;
    if (!r.ok) { toast(r.status === 409 ? uiText('walkin.tooMany') : uiText('walkin.addFailed'), 5000, 'shake'); return }
    draft.delete(event);
    mascot('nod');
    walk.redraw();
  };
  panel.querySelector('#scWalkIns')!.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-walk]');
    if (!b) return;
    e.stopPropagation();
    const id = Number(b.dataset.id), w = walk.list.find(x => x.id === id);
    if (!w) return;
    const base = `/api/scene/events/${event}/walkins/${id}`;
    switch (b.dataset.walk) {
      case 'remove':
        arm(b, uiText('walkin.removeSure'), async () => {
          const r = await api('DELETE', base);
          if (!r.ok && r.status !== 404) { toast(uiText('walkin.removeFailed'), 5000, 'shake'); return }
          made.delete(id);
          walk.redraw();
        });
        return;
      case 'invite': {
        b.disabled = true;
        const r = await api<{ path: string }>('POST', base + '/invite');
        b.disabled = false;
        if (!r.ok) {
          toast(r.status === 409 && r.j?.full ? uiText('walkin.full') : r.status === 409 ? uiText('walkin.already')
            : r.status === 429 ? uiText('uiBand.jeHebtVandaagAlVeel') : inviteWhy({ ok: false, refusal: r.j }), 7000, 'shake');
          walk.redraw();
          return;
        }
        const url = location.origin + r.j.path;
        made.set(id, url);
        mascot('nod');
        walk.redraw();
        await share(url, w.name, walk.host);
        return;
      }
      case 'share': { const url = made.get(id); if (url) await share(url, w.name, walk.host); return }
      case 'copy': { const url = made.get(id); if (url) toast(await copy(url) ? uiText('context.copied') : url); return }
    }
  });
}

async function share(url: string, name: string, host: string) {
  const text = uiText('walkin.shareText', { name, host });
  if (navigator.share) {
    try { await navigator.share({ title: 'Akkoord', text, url }); return } catch (err) { if ((err as Error).name === 'AbortError') return }
  }
  toast(await copy(url) ? uiText('context.copied') : url);
}
