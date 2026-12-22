import { api, copy, esc, modal, nav, toast, arm } from './core.ts';
import { icon } from './icons.ts';
import { t, locale } from './i18n.ts';
import { euro, parseEuro } from './potmoney.ts';
import { billOrder, billChanges, BRINGS, type Bill, type BillLine, type BillTimes } from './doublebillpure.ts';
// One evening, two bands (E80, DESIGN §10.14b, UX §4ba): the agreement card
// of a double bill on the gig's afspraak page. Each band confirms its own
// line; a time change asks both again. The card shows the other band's
// Kom je? in one word, never who; costs and revenue split into each band's
// Geld as a proposal; the venue gets one link; the stream follows the
// consent of the set that plays. Server: internal/server/doublebill.go.

export type { Bill };
interface Option { band: number; name: string; reaction?: number; event?: number; day?: string }
interface Result extends Bill { venue_url?: string }

const fmtDay = (day: string, o: Intl.DateTimeFormatOptions) => new Date(day + 'T12:00').toLocaleDateString(locale(), o);
const short = (day: string) => fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' });


// Literal keys (the i18n test reads them from the source).
const BRING: Record<string, string> = { drumstel: 'bill.bringDrums', basversterker: 'bill.bringBassAmp', gitaarversterker: 'bill.bringGuitarAmp', pa: 'bill.bringPa', toetsen: 'bill.bringKeys', monitors: 'bill.bringMonitors', licht: 'bill.bringLight' };
const LIVE: Record<string, string> = { nee: 'bill.liveNo', leden: 'bill.liveMembers', openbaar: 'bill.livePublic' };
const REPLAY: Record<string, string> = { none: 'bill.replayNone', '30d': 'bill.replay30', always: 'bill.replayAlways' };
const AVAIL: Record<string, string> = { compleet: 'bill.availFull', open: 'bill.availOpen' };
const ORDER: Record<string, string> = { load: 'bill.oLoad', sound: 'bill.oSound', doors: 'bill.oDoors', set: 'bill.oSet', changeover: 'bill.oChangeover', end: 'bill.oEnd' };
const COST_STATE: Record<string, string> = { voorstel: 'bill.costProposal', geaccepteerd: 'bill.costAccepted', afgewezen: 'bill.costDeclined' };
const SPLIT: Record<string, string> = { band: 'bill.splitBand', players: 'bill.splitPlayers', shares: 'bill.splitFixed' };
const CHANGE: Record<string, string> = { set: 'bill.chgSet', brings: 'bill.chgBrings', contact: 'bill.chgContact', live: 'bill.chgLive', load_in: 'bill.chgLoad', soundcheck: 'bill.chgSound',
  doors: 'bill.chgDoors', start: 'bill.chgStart', end: 'bill.chgEnd', changeover: 'bill.chgChangeover', first: 'bill.chgFirst', day: 'bill.chgDay', cost: 'bill.chgCost' };

let editing = '', seq = 0;

/** The card of event's shared evening into host (a section on the afspraak page). */
export async function mountBill(host: HTMLElement, event: number, reload: () => void) {
  const my = ++seq;
  const r = await api<Bill>('GET', '/api/samen?event=' + event, undefined, true);
  if (my !== seq || !host.isConnected) return;
  if (!r.ok) { host.hidden = true; return }
  host.hidden = false;
  draw(host, r.j, reload);
}

/** The start button on the host's own gig: bands that reacted to its call, then bands it shares a space with. */
export async function mountBillStart(host: HTMLElement, event: number, reload: () => void) {
  const r = await api<Option[]>('GET', '/api/samen/options?event=' + event, undefined, true);
  if (!host.isConnected || !r.ok || !r.j.length) { host.hidden = true; return }
  host.hidden = false;
  host.innerHTML = `<button type="button" class="sm" data-bill-start>${icon('users')} ${t('bill.start')}</button>
    <span class="small">${esc(t('bill.startHint'))}</span>`;
  host.querySelector<HTMLButtonElement>('[data-bill-start]')!.onclick = async () => {
    if (await startBill(event, r.j)) reload();
  };
}

/** Pick the guest band and make the card (from the afspraak page or an accepted reaction). */
export async function startBill(event: number, opts: Option[], reaction = 0): Promise<boolean> {
  let pick = opts.find(o => reaction && o.reaction === reaction) ?? opts[0];
  if (opts.length > 1 && !reaction) {
    const names = opts.map((o, i) => `${i + 1}. ${esc(o.name)}`).join('<br>');
    const v = await modal({ title: t('bill.start'), note: names, ok: t('bill.make'), field: { label: t('bill.whichBand'), value: '1', type: 'number', min: 1, max: opts.length } });
    if (typeof v !== 'string') return false;
    pick = opts[Math.max(0, Math.min(opts.length - 1, (+v || 1) - 1))];
  } else {
    const ok = await modal({ title: t('bill.start'), note: esc(t('bill.startNote', { band: pick.name })), ok: t('bill.make') });
    if (!ok) return false;
  }
  const r = await api<Result>('POST', '/api/samen', { event, reaction: pick.reaction ?? 0, guest: pick.reaction ? 0 : pick.band });
  if (!r.ok) { toast(r.status === 409 ? t('bill.exists') : t('bill.failed'), 6000, 'shake'); return false }
  toast(t('bill.made', { band: pick.name }), 5000, 'nod');
  return true;
}

function stateText(c: Bill) {
  switch (c.state) {
    case 'rond': return t('bill.rond');
    case 'gespeeld': return t('bill.played');
    case 'afgezegd': return t('bill.guestOff', { band: c.guest.name });
    case 'afgelast': return t('bill.off');
  }
  if (c.waiting === 'both') return t('bill.waitBoth');
  return t('bill.waitOn', { band: c.waiting === 'host' ? c.host.name : c.guest.name });
}

function sideLine(c: Bill, role: 'host' | 'guest') {
  const s = c[role], mine = c.role === role, open = c.state === 'wacht' || c.state === 'rond';
  const brings = s.line.brings.length ? s.line.brings.map(b => `<span class="chip">${esc(t(BRING[b]))}</span>`).join(' ') : `<span class="small">${t('bill.bringsNone')}</span>`;
  const status = s.cancelled_at ? `<span class="wait">${t('bill.cancelled')}</span>`
    : s.confirmed_at ? `<span class="ok">${icon('check')} ${t('bill.confirmed')}${s.confirmed_by ? ' · ' + esc(s.confirmed_by) : ''}</span>`
    : `<span class="wait">${t('bill.waits')}</span>`;
  const changes = s.changed ? billChanges(s.changed).map(ch => t(CHANGE[ch.field] ?? 'bill.chgOther', { from: ch.from, to: ch.to })).join(' · ') : '';
  const confirm = mine && c.can_edit && open && !s.confirmed_at ? `<button class="sm pri" data-bill="confirm">${icon('check')} ${esc(t('bill.confirmFor', { band: s.name }))}</button>
      <span class="small">${esc(role === 'guest' ? t('bill.confirmGuest', { day: short(c.day), band: s.name }) : t('bill.confirmOwn'))}</span>`
    : !mine && open && !s.confirmed_at && !s.cancelled_at ? `<span class="small">${esc(t('bill.onlyThem', { band: s.name }))}</span>` : '';
  return `<div class="afline${mine ? ' mine' : ''}${s.cancelled_at ? ' gone' : ''}" data-side="${role}">
    <div><b>${esc(s.name)}</b><span class="small">${role === 'host' ? t('bill.host') : t('bill.guest')}${s.avail && !mine ? ' · ' + esc(t(AVAIL[s.avail] ?? 'bill.availOpen')) : ''}</span></div>
    <div><b>${s.set_start ? esc(s.set_start + '–' + s.set_end) : '–'}</b><span class="small">${esc(t('bill.minutes', { n: s.line.set_min }))}</span></div>
    <div class="blinfo"><span class="small">${t('bill.brings')}</span> ${brings}
      ${s.line.contact ? `<span class="small">${t('bill.contact')}: ${esc(s.line.contact)}</span>` : ''}
      <span class="small">${t('bill.liveOwn')}: <b>${esc(t(LIVE[s.line.live] ?? 'bill.liveNo'))}</b></span>
      ${mine && c.can_edit && open ? `<button class="sm" data-bill="edit-line">${icon('pencil')} ${t('bill.editLine')}</button>` : ''}</div>
    <div class="afst">${status}${confirm}</div>
    ${changes ? `<p class="afchg">${icon('warn')} ${esc(t('bill.changed'))} ${esc(changes)}</p>` : ''}
  </div>`;
}

function lineForm(l: BillLine) {
  return `<form class="blform" data-form="line">
    <label>${t('bill.setMin')} <input name="set_min" type="number" min="5" max="600" value="${l.set_min}" required></label>
    <fieldset><legend>${t('bill.brings')}</legend>${BRINGS.map(b => `<label><input type="checkbox" name="brings" value="${b}"${l.brings.includes(b) ? ' checked' : ''}> ${esc(t(BRING[b]))}</label>`).join('')}</fieldset>
    <label>${t('bill.contact')} <input name="contact" maxlength="80" value="${esc(l.contact)}" placeholder="${esc(t('bill.contactHint'))}"></label>
    <label>${t('bill.liveOwn')} <select name="live">${['nee', 'leden', 'openbaar'].map(v => `<option value="${v}"${l.live === v ? ' selected' : ''}>${esc(t(LIVE[v]))}</option>`).join('')}</select></label>
    <label>${t('bill.replay')} <select name="replay">${['none', '30d', 'always'].map(v => `<option value="${v}"${l.replay === v ? ' selected' : ''}>${esc(t(REPLAY[v]))}</option>`).join('')}</select></label>
    <div class="row"><button class="pri">${t('bill.save')}</button><button type="button" data-bill="cancel-form">${t('common.cancel')}</button></div></form>`;
}

function timesForm(c: Bill) {
  const tm = c.times, f = (k: keyof BillTimes, label: string) => `<label>${label} <input type="time" name="${k}" value="${esc(String(tm[k] ?? ''))}"></label>`;
  return `<form class="blform" data-form="times">
    ${f('load_in', t('bill.oLoad'))}${f('soundcheck', t('bill.oSound'))}${f('doors', t('bill.oDoors'))}${f('start', t('bill.oStart'))}
    <label>${t('bill.changeover')} <input type="number" name="changeover" min="0" max="120" value="${tm.changeover}"></label>
    ${f('end', t('bill.oEnd'))}
    <label>${t('bill.first')} <select name="first"><option value="guest"${tm.first !== 'host' ? ' selected' : ''}>${esc(c.guest.name)}</option><option value="host"${tm.first === 'host' ? ' selected' : ''}>${esc(c.host.name)}</option></select></label>
    <p class="small">${t('bill.timesNote')}</p>
    <div class="row"><button class="pri">${t('bill.save')}</button><button type="button" data-bill="cancel-form">${t('common.cancel')}</button></div></form>`;
}

function costForm(c: Bill) {
  return `<form class="blform" data-form="cost">
    <label class="wide">${t('bill.costWhat')} <input name="description" maxlength="120" required placeholder="${esc(t('bill.costHint'))}"></label>
    <label>${t('bill.amount')} <input name="amount" inputmode="decimal" placeholder="0,00" required></label>
    <label>${t('bill.split')} <select name="split"><option value="band">${t('bill.splitBand')}</option><option value="players">${t('bill.splitPlayers')}</option></select></label>
    <label>${t('bill.advanced')} <select name="advanced"><option value="">${t('bill.advancedNone')}</option><option value="host">${esc(c.host.name)}</option><option value="guest">${esc(c.guest.name)}</option></select></label>
    ${c.revenue_open ? `<label class="tick"><input type="checkbox" name="revenue"> ${t('bill.isRevenue')}</label>` : ''}
    <div class="row"><button class="pri">${t('bill.propose')}</button><button type="button" data-bill="cancel-form">${t('common.cancel')}</button></div></form>`;
}

function costsHtml(c: Bill) {
  const rows = c.costs.map(x => {
    const by = x.advanced ? (x.advanced === c.host.band ? c.host.name : c.guest.name) : '';
    const parts = x.bands.map(b => `${esc(b.name)} ${euro(b.amount)} <span class="small">${esc(t(COST_STATE[b.status] ?? 'bill.costProposal'))}</span>`).join(' · ');
    return `<li data-cost="${x.id}"><b>${esc(x.description)}</b>${x.revenue ? ` <span class="chip">${t('bill.revenue')}</span>` : ''} ${euro(x.amount)}
      ${by ? `<span class="small">${esc(t(x.revenue ? 'bill.receivedBy' : 'bill.paidBy', { band: by }))}</span>` : ''}
      <span class="small">${esc(t(SPLIT[x.split] ?? 'bill.splitBand'))} · ${parts}</span></li>`;
  }).join('');
  const transfers = c.transfers.map(x => `<li data-cost="${x.cost}">${esc(t('bill.transfer', { from: x.from, to: x.to }))} <b>${euro(x.amount)}</b>
    ${x.paid ? `<span class="ok">${icon('check')} ${t('bill.paid')}</span>` : c.can_edit ? `<button class="sm" data-bill="paid">${t('bill.markPaid')}</button>` : ''}</li>`).join('');
  const revenue = c.revenue_open ? '' : `<li class="small" data-revenue-later>${esc(t('bill.revenueLater', { day: short(c.day) }))}</li>`;
  return `<section class="blsec" data-sec="costs"><h4>${icon('euro')} ${t('bill.costs')}</h4>
    <ul class="bllist">${rows}${revenue}</ul>
    ${transfers ? `<ul class="bllist bltransfer">${transfers}</ul>` : ''}
    ${editing === 'cost' ? costForm(c) : c.can_edit && c.state !== 'afgelast' ? `<button class="sm" data-bill="add-cost">${icon('plus')} ${t(c.revenue_open ? 'bill.addCostOrRevenue' : 'bill.addCost')}</button>` : ''}
    <p class="small">${t('bill.costsFoot')}</p></section>`;
}

function liveHtml(c: Bill) {
  const sets = c.times.first === 'host' ? ['host', 'guest'] as const : ['guest', 'host'] as const;
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === c.day;
  return `<section class="blsec" data-sec="live"><h4>${icon('video')} ${t('bill.stream')}</h4>
    <p class="small">${t('bill.streamOne')}</p>
    <ul class="bllist">${sets.map(r => `<li data-set="${r}">${esc(c[r].name)} <span class="small">${esc(c[r].set_start)}–${esc(c[r].set_end)}</span> · <b>${esc(t(LIVE[c[r].line.live] ?? 'bill.liveNo'))}</b></li>`).join('')}</ul>
    <p class="small">${t('bill.streamAfter')}</p>
    ${today && c.can_edit && c.state === 'rond' ? `<label>${t('bill.nowPlaying')} <select data-bill="playing"><option value="">${t('bill.byClock')}</option>
      ${sets.map(r => `<option value="${r}"${c.now_playing === r ? ' selected' : ''}>${esc(c[r].name)}</option>`).join('')}<option value="none"${c.now_playing === 'none' ? ' selected' : ''}>${t('bill.nobody')}</option></select></label>` : ''}
  </section>`;
}

function draw(host: HTMLElement, c: Bill, reload: () => void) {
  const open = c.state === 'wacht' || c.state === 'rond';
  const other = c.role === 'host' ? c.guest : c.host;
  host.innerHTML = `<article class="afcard bill" data-state="${c.state}" data-id="${c.id}" data-role="${c.role}">
    <header><h3>${esc(t('bill.title', { day: short(c.day) }))}${c.place ? ' · ' + esc(c.place) : ''}</h3><span class="afstate" data-s="${c.state}">${esc(stateText(c))}</span></header>
    ${c.moved ? `<p class="afreopen">${icon('warn')} ${esc(t('bill.moved', { from: short(c.moved), to: short(c.day) }))}</p>` : ''}
    ${c.state === 'afgezegd' ? `<p class="afreopen" data-reason>${icon('warn')} ${esc(t('bill.guestReason', { band: c.guest.name }))}${c.reason ? ': ' + esc(c.reason) : ''}</p>` : ''}
    <section class="blsec" data-sec="order"><h4>${t('bill.order')}</h4>
      <ol class="blorder">${billOrder(c).map(r => `<li><b>${esc(r.at)}</b><span>${esc(t(ORDER[r.key], r.params))}</span></li>`).join('')}</ol>
      ${c.both ? `<p class="small" data-both>${esc(t('bill.both', { n: c.both, min: c.times.changeover }))}</p>` : ''}
      ${c.also_at ? `<p class="small" data-also>${esc(t('bill.alsoAt', { band: other.name, at: c.also_at }))}</p>` : ''}
      ${editing === 'times' ? timesForm(c) : c.can_edit && open ? `<div class="row"><button class="sm" data-bill="edit-times">${icon('calendar')} ${t('bill.editTimes')}</button> <span class="small">${t('bill.timesNote')}</span></div>` : ''}
    </section>
    <section class="blsec" data-sec="lines"><h4>${t('bill.perBand')}</h4>
      ${sideLine(c, 'host')}${sideLine(c, 'guest')}
      ${editing === 'line' ? lineForm(c[c.role].line) : ''}
    </section>
    ${costsHtml(c)}
    ${liveHtml(c)}
    <section class="blsec" data-sec="public"><h4>${icon('globe')} ${t('bill.public')}</h4>
      <p><b data-listing>${esc(c.listing)}</b></p><p class="small">${esc(c.named ? t('bill.publicNamed') : t('bill.publicGuest', { band: c.guest.name }))}</p></section>
    <section class="blsec" data-sec="venue"><h4>${icon('link')} ${t('bill.venue')}</h4>
      <p class="small">${t('bill.venueNote')}</p>
      ${c.can_edit && open ? `<div class="row"><button class="sm${c.venue ? '' : ' pri'}" data-bill="venue">${icon('share')} ${t(c.venue ? 'bill.venueNew' : 'bill.venueMake')}</button>${c.venue ? `<button class="sm" data-bill="venue-off">${t('bill.venueOff')}</button>` : ''}</div>` : ''}
    </section>
    ${c.can_edit ? actions(c) : ''}
  </article>`;
  bind(host, c, reload);
}

function actions(c: Bill) {
  if (c.role === 'host' && c.state === 'afgezegd' && !c.choice) return `<div class="afactions" data-sec="choice"><b>${esc(t('bill.whatNow', { day: short(c.day) }))}</b>
    ${c.post ? `<button class="sm" data-bill="choice" data-choice="oproep">${t('bill.choiceOproep')}</button><span class="small">${t('bill.choiceOproepHint')}</span>` : ''}
    <button class="sm" data-bill="choice" data-choice="alleen">${t('bill.choiceAlleen')}</button><span class="small">${t('bill.choiceAlleenHint')}</span>
    <button class="sm" data-bill="choice" data-choice="afzeggen">${t('bill.choiceAfzeggen')}</button><span class="small">${t('bill.choiceAfzeggenHint')}</span></div>`;
  if (c.state !== 'wacht' && c.state !== 'rond') return '';
  return `<div class="afactions"><button class="sm" data-bill="cancel">${icon('x')} ${t(c.role === 'host' ? 'bill.cancelNight' : 'bill.cancelOurs')}</button></div>`;
}

const eventOf = (c: Bill) => (c.role === 'host' ? c.host.event : c.guest.event) ?? 0;

function bind(host: HTMLElement, c: Bill, reload: () => void) {
  const send = async (body: Record<string, unknown>, done?: string) => {
    const r = await api<Result>('POST', '/api/samen/' + c.id, { rev: c.rev, ...body });
    if (r.status === 409) { toast(t('bill.stale'), 6000, 'shake'); editing = ''; await mountBill(host, eventOf(c), reload); return null }
    if (!r.ok) { toast(t('bill.failed'), 6000, 'shake'); return null }
    editing = '';
    if (done) toast(done, 4000, 'nod');
    draw(host, r.j, reload);
    if (['confirm', 'cancel', 'choice', 'times'].includes(String(body.action))) reload();
    return r.j;
  };
  host.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-bill]');
    if (!b || b.tagName === 'SELECT') return;
    switch (b.dataset.bill) {
      case 'confirm': await send({ action: 'confirm' }, t('bill.confirmedToast')); break;
      case 'edit-line': editing = 'line'; draw(host, c, reload); host.querySelector<HTMLElement>('[data-form=line] input')?.focus(); break;
      case 'edit-times': editing = 'times'; draw(host, c, reload); host.querySelector<HTMLElement>('[data-form=times] input')?.focus(); break;
      case 'add-cost': editing = 'cost'; draw(host, c, reload); host.querySelector<HTMLElement>('[data-form=cost] input')?.focus(); break;
      case 'cancel-form': editing = ''; draw(host, c, reload); break;
      case 'paid': await send({ action: 'paid', cost: +(b.closest<HTMLElement>('[data-cost]')?.dataset.cost ?? 0) }); break;
      case 'venue': {
        const r = await send({ action: 'venue' });
        if (!r?.venue_url) break;
        if (typeof navigator.share === 'function') { try { await navigator.share({ title: r.listing, url: r.venue_url }); break } catch (err) { if ((err as DOMException)?.name === 'AbortError') break } }
        if (await copy(r.venue_url)) toast(t('bill.venueCopied'), 6000, 'nod');
        else await modal({ title: t('bill.venue'), note: `<code>${esc(r.venue_url)}</code>`, ok: t('common.close') });
        break;
      }
      case 'venue-off': arm(b, t('bill.venueOffSure'), () => void send({ action: 'venue-off' }, t('bill.venueGone'))); break;
      case 'choice': {
        const choice = b.dataset.choice!;
        if (choice === 'afzeggen') arm(b, t('bill.sure'), () => void send({ action: 'choice', choice }));
        else await send({ action: 'choice', choice });
        break;
      }
      case 'cancel': {
        if (c.role === 'host') {
          const ok = await modal({ title: t('bill.cancelNight'), note: esc(t('bill.cancelNightNote', { band: c.guest.name })), ok: t('bill.cancelNight') });
          if (ok) await send({ action: 'cancel' }, t('bill.offToast'));
        } else {
          const v = await modal({ title: t('bill.cancelSheet', { band: c.guest.name }), note: esc(t('bill.cancelSheetNote', { band: c.host.name })), ok: t('bill.cancelOurs'),
            field: { label: t('bill.reasonFor', { band: c.host.name }), optional: true } });
          if (v !== null) await send({ action: 'cancel', reason: typeof v === 'string' ? v : '' }, t('bill.offToast'));
        }
        break;
      }
    }
  };
  host.onchange = async e => {
    const s = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-bill=playing]');
    if (s) await send({ action: 'playing', playing: s.value });
  };
  host.onsubmit = async e => {
    const f = e.target as HTMLFormElement;
    e.preventDefault();
    const fd = new FormData(f), g = (k: string) => String(fd.get(k) ?? '');
    if (f.dataset.form === 'line') {
      await send({ action: 'line', line: { set_min: +g('set_min'), brings: fd.getAll('brings').map(String), contact: g('contact'), live: g('live'), replay: g('replay') } }, t('bill.savedLine'));
    } else if (f.dataset.form === 'times') {
      await send({ action: 'times', times: { load_in: g('load_in'), soundcheck: g('soundcheck'), doors: g('doors'), start: g('start'), end: g('end'), changeover: +g('changeover') || 0, first: g('first') } }, t('bill.savedTimes'));
    } else if (f.dataset.form === 'cost') {
      const amount = parseEuro(g('amount'));
      if (!amount) { toast(t('bill.amountWrong'), 4000, 'shake'); return }
      const r = await api<Result>('POST', `/api/samen/${c.id}/costs`, { rev: c.rev, description: g('description'), amount, split: g('split'), advanced: g('advanced'), revenue: fd.get('revenue') === 'on' });
      if (!r.ok) { toast(r.status === 409 ? t('bill.stale') : t('bill.failed'), 6000, 'shake'); return }
      editing = '';
      toast(t('bill.costProposed'), 5000, 'nod');
      draw(host, r.j, reload);
    }
  };
}

/** The planner and agenda label: "Samen met De Wolven". */
export const billLabel = (b?: { with: string; state: string }) => b && b.state !== 'afgelast' && b.state !== 'afgezegd' ? t('bill.with', { band: b.with }) : '';

/** The prikbord's accepted reaction on a support call: make one evening of it. */
export async function billFromReaction(reaction: number) {
  const r = await api<Option[]>('GET', '/api/samen/options', undefined, true);
  const o = (r.ok ? r.j : []).find(x => x.reaction === reaction);
  if (!o?.event) { toast(t('bill.noGig'), 6000, 'shake'); return }
  if (await startBill(o.event, [o], reaction)) nav(`/afspraak/${o.event}?afspraken=1`);
}

export const BILL_CSS = `
.afcard.bill{margin:0 0 14px}
.afcard.bill .blsec{padding:10px 14px;border-bottom:1px solid var(--line);display:grid;gap:8px;min-width:0}
.afcard.bill .blsec h4{margin:0;font-size:14px;display:flex;gap:6px;align-items:center}
.blorder{list-style:none;margin:0;padding:0;display:grid;gap:3px}.blorder li{display:flex;gap:12px}.blorder b{min-width:3.2em;font-variant-numeric:tabular-nums}
.bllist{list-style:none;margin:0;padding:0;display:grid;gap:6px}.bllist li{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}
.blinfo{display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;min-width:0}
.afcard.bill .chip{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:1px 8px;font-size:12px}
.blform{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px 12px;padding:8px 0}
.blform label{display:grid;gap:4px;font-size:14px}.blform .wide,.blform fieldset,.blform .row,.blform p{grid-column:1/-1}
.blform input,.blform select{min-height:44px;box-sizing:border-box;max-width:100%}
.blform fieldset{border:0;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:4px 12px}.blform fieldset label{display:flex;gap:4px;align-items:center}
.blform .tick{display:flex;gap:6px;align-items:center}
.afcard.bill button,.afcard.bill select{min-height:44px}
.afcard.bill .afactions{flex-wrap:wrap;align-items:center}
#afBillStart{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:0 0 10px}
@media(max-width:700px){.afcard.bill .afline{display:grid;grid-template-columns:minmax(0,1fr) auto}.afcard.bill .afline>.blinfo{grid-column:1/-1}}
`;
