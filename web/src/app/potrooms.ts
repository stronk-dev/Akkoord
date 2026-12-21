// Shared rehearsal rooms in the Pot tab (DESIGN §10.6): a room several bands
// share, joined only with a code one lid gives another; the monthly rent is
// split by agreed shares (each band's part a proposal in its own pot), and a
// booking calendar shows each band's slots with clashes marked. An invaller
// books and removes the band's slots (tierrules.go oefenruimte); the rent,
// shares, codes and leaving are band management (may('beheer')).

import { esc, api, toast, arm, copy, may } from './core.ts';
import { eventPath } from './destinations.ts';
import { icon } from './icons.ts';
import { euro, parseEuro } from './potmoney.ts';
import { fillRoomGear } from './needs.ts';

interface RoomBand { id: number; name: string; share: number; joined_by: string; mine?: boolean }
interface Booking { id: number; band: number; band_name: string; day: string; start: string; until: string; note?: string; mine?: boolean; conflicts: number[] }
interface Room { id: number; name: string; rent: number; note: string; gear?: unknown[]; gear_rev?: number; bands: RoomBand[]; bookings?: Booking[] }

const codes = new Map<number, string>();
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
let reload: () => void = () => {};

/** Draw the band's shared rooms into el (a lid's Pot tab). */
export async function drawRooms(el: HTMLElement, onChange: () => void) {
  reload = onChange;
  if (!el.dataset.bound) { el.dataset.bound = '1'; bind(el); el.addEventListener('rooms-reload', () => reload()) }
  const r = await api<Room[]>('GET', '/api/rooms');
  if (!r.ok || !el.isConnected) return;
  const q = new URLSearchParams(location.search);
  const target = location.hash === '#potRooms' && /^\d{4}-\d{2}-\d{2}$/.test(q.get('dag') || '') ? q.get('dag')! : '';
  const time = q.get('start') || '';
  const base = target ? new Date(target+'T12:00') : new Date();
  const from = new Date(base), to = new Date(base); from.setDate(from.getDate() - 7); to.setMonth(to.getMonth() + 3);
  const rooms = await Promise.all(r.j.map(async x => (await api<Room>('GET', `/api/rooms/${x.id}?from=${iso(from)}&to=${iso(to)}`)).j ?? x));
  if (!el.isConnected) return;
  el.innerHTML = `<h4>Gedeelde oefenruimte</h4>
    ${target ? `<p>Voor ${fmtDay(target)} · <a href="${eventPath(target, Number(q.get('event')))}">Terug naar de repetitie</a></p>` : ''}<a href="/scene/prikbord?soort=ruimte&weergave=kaart">Oefenruimte zoeken op de kaart</a>
    <p class="small">${may('beheer') ? 'Een ruimte die jullie met andere banden huren: de maandhuur verdeeld naar afgesproken deel, en een agenda wie wanneer speelt. Een andere band komt erbij met een code die jij aan een lid van die band geeft.'
      : 'De ruimte die jullie met andere bands delen: zet in de agenda wanneer je speelt. Huur en delen regelen de leden.'}</p>
    ${rooms.length ? `<ul class="potrooms">${rooms.map(roomHtml).join('')}</ul>` : `<p class="small" id="potNoRoom">${may('beheer') ? '' : 'Jullie band deelt nog geen oefenruimte.'}</p>`}
    ${may('beheer') ? `<div class="row">
      <details><summary>${icon('plus')} Ruimte toevoegen</summary><form id="roomNew" class="potgrid">
        <label>Naam <input name="name" maxlength="60" placeholder="De Kelder" required></label>
        <label>Huur per maand <input name="rent" inputmode="decimal" placeholder="0,00"></label>
        <div class="row"><button class="pri">Toevoegen</button></div></form></details>
      <details><summary>${icon('key')} Code van een andere band</summary><form id="roomJoin" class="row">
        <input name="code" placeholder="ABCD-EFGH" maxlength="12" aria-label="Code"><button class="pri">Meedoen</button></form></details>
    </div>` : ''}`;
  void fillRoomGear(el);
  if (target) {
    for (const f of el.querySelectorAll<HTMLFormElement>('.roomBook')) {
      f.querySelector<HTMLInputElement>('[name=day]')!.value = target;
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        f.querySelector<HTMLInputElement>('[name=start]')!.value = time;
        const end = f.querySelector<HTMLInputElement>('[name=until]')!;
        if (time >= end.value) end.value = '';
      }
    }
  }
  if (location.hash === '#potRooms' && el.dataset.opened !== location.href) {
    el.dataset.opened = location.href;
    el.scrollIntoView({block:'start'});
  } else if (location.hash !== '#potRooms') delete el.dataset.opened;
}

function roomHtml(r: Room) {
  const bs = r.bookings ?? [];
  const byId = new Map(bs.map(b => [b.id, b]));
  const month = new Date().toISOString().slice(0, 7);
  const total = r.bands.reduce((s, b) => s + b.share, 0);
  const manage = may('beheer');
  return `<li class="potroom" data-room="${r.id}"><div class="row"><b>${esc(r.name)}</b>${manage ? `<span class="small">${r.rent ? euro(r.rent) + ' per maand' : 'geen huur ingevuld'}</span>` : `<span class="small">met ${esc(r.bands.filter(b => !b.mine).map(b => b.name).join(', ') || 'alleen jullie')}</span>`}</div>
    ${manage ? `<form class="roomShares potgrid" data-room="${r.id}">
      <label>Naam <input name="name" maxlength="60" value="${esc(r.name)}"></label>
      <label>Huur per maand <input name="rent" inputmode="decimal" value="${r.rent ? euro(r.rent).replace('€ ', '') : ''}"></label>
      ${r.bands.map(b => `<label>${esc(b.name)}${b.mine ? ' (jullie)' : ''} · deel <input type="number" min="0" max="1000" data-share="${b.id}" value="${b.share}">
        <span class="small">${total && r.rent ? '≈ ' + euro(Math.round(r.rent * b.share / total)) : ''}</span></label>`).join('')}
      <div class="row"><button class="sm">Opslaan</button></div></form>
    <div class="row">
      <form class="roomRent row" data-room="${r.id}"><label class="small">Huur van <input type="month" name="month" value="${month}"></label><button class="sm"${r.rent ? '' : ' disabled'}>Huur verdelen</button></form>
      <button class="sm" data-r="code">${icon('link')} Code voor een andere band</button>
      ${codes.has(r.id) ? `<span class="potcode" data-tip="Eén keer te gebruiken, 7 dagen geldig">${esc(codes.get(r.id))}</span>` : ''}
      <button class="sm" data-r="leave">Verlaten</button>
    </div>` : ''}
    <div class="ndRoomGear" data-room="${r.id}" data-rev="${r.gear_rev ?? 1}" data-gear="${esc(JSON.stringify(r.gear ?? []))}"></div>
    <h4>Agenda</h4>
    ${bs.length ? `<ul class="potbook">${bs.map(b => `<li data-bk="${b.id}" class="${b.conflicts.length ? 'potclash' : ''}">
      <b>${fmtDay(b.day)} ${esc(b.start)}–${esc(b.until)}</b> ${esc(b.band_name)}${b.note ? ` <span class="small">${esc(b.note)}</span>` : ''}
      ${b.conflicts.length ? `<span class="potclashtxt">${icon('warn')} Botst met ${b.conflicts.map(c => byId.get(c)).filter(Boolean).map(c => `${esc(c!.band_name)} ${esc(c!.start)}–${esc(c!.until)}`).join(', ')}</span>` : ''}
      ${b.mine && may('beheer') && b.day>=iso(new Date()) ? `<a class="btn sm" href="/band/spullen?dag=${esc(b.day)}">Spullen lenen</a>` : ''}
      ${b.mine ? '<button class="sm" data-r="unbook">Weghalen</button>' : ''}</li>`).join('')}</ul>` : '<p class="small">Nog niets gepland.</p>'}
    <form class="roomBook potgrid" data-room="${r.id}">
      <label>Dag <input type="date" name="day" required></label><label>Van <input type="time" name="start" value="19:00" required></label>
      <label>Tot <input type="time" name="until" value="22:00" required></label><label>Notitie <input name="note" maxlength="120" placeholder="alleen voor jullie"></label>
      <div class="row"><button class="sm pri">Inplannen</button></div></form></li>`;
}

function bind(el: HTMLElement) {
  el.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    e.preventDefault();
    const fd = new FormData(f), room = f.dataset.room;
    let r;
    if (f.id === 'roomNew') {
      const rent = String(fd.get('rent') ?? '').trim() ? parseEuro(String(fd.get('rent'))) : 0;
      if (rent === null) { toast('Die huur kan ik niet lezen.', 4000, 'shake'); return }
      r = await api('POST', '/api/rooms', { name: String(fd.get('name')), rent });
    } else if (f.id === 'roomJoin') {
      r = await api('POST', '/api/rooms/join', { code: String(fd.get('code')) });
      if (r.status === 404) { toast('Die code kennen we niet, of hij is verlopen of al gebruikt.', 5000, 'shake'); return }
      if (r.status === 409) { toast('Jullie delen deze ruimte al.', 4000); return }
    } else if (f.classList.contains('roomShares')) {
      const rent = String(fd.get('rent') ?? '').trim() ? parseEuro(String(fd.get('rent'))) : 0;
      if (rent === null) { toast('Die huur kan ik niet lezen.', 4000, 'shake'); return }
      const shares: Record<string, number> = {};
      for (const i of f.querySelectorAll<HTMLInputElement>('[data-share]')) shares[i.dataset.share!] = +i.value;
      r = await api('PUT', `/api/rooms/${room}`, { name: String(fd.get('name')), rent, shares });
    } else if (f.classList.contains('roomRent')) {
      r = await api('POST', `/api/rooms/${room}/rent`, { month: String(fd.get('month')) });
      if (r.status === 409) { toast('De huur van die maand is al verdeeld.', 4000); return }
      if (r.ok) toast('Huur verdeeld: elke band ziet zijn deel als voorstel in de eigen pot.', 5000, 'nod');
    } else if (f.classList.contains('roomBook')) {
      r = await api<Booking>('POST', `/api/rooms/${room}/bookings`, { day: fd.get('day'), start: fd.get('start'), until: fd.get('until'), note: fd.get('note') });
      if (r.ok && r.j.conflicts.length) toast('Ingepland, maar het botst met een andere boeking. Overleg even.', 6000, 'shake');
    } else return;
    if (!r.ok) { toast('Dat lukte niet.', 4000, 'shake'); return }
    reload();
  });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!b) return;
    const room = +b.closest<HTMLElement>('[data-room]')!.dataset.room!;
    if (b.dataset.r === 'code') {
      const r = await api<{ code: string }>('POST', `/api/rooms/${room}/code`);
      if (!r.ok) { toast('Een code maken lukte niet.'); return }
      codes.set(room, r.j.code);
      if (await copy(r.j.code)) toast('Code gekopieerd. Geef hem aan een lid van de andere band.', 5000, 'nod');
      reload();
    } else if (b.dataset.r === 'leave') arm(b, 'Echt verlaten?', async () => { await api('POST', `/api/rooms/${room}/leave`); reload() });
    else if (b.dataset.r === 'unbook') { const id = b.closest<HTMLElement>('[data-bk]')!.dataset.bk; await api('DELETE', `/api/rooms/${room}/bookings/${id}`); reload() }
  });
}
