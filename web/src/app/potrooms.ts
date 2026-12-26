import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Shared rehearsal rooms (DESIGN 10.6). Rent and membership are managed
// in the Pot. Members and stand-ins book the date from the rehearsal.
import { showVenue } from './venue.ts';
import { t as msg } from './i18n.ts';
import { esc, api, toast, arm, copy, may } from './core.ts';
import { icon } from './icons.ts';
import { euro, parseEuro } from './potmoney.ts';
import { fillRoomGear, showNeeds } from './needs.ts';

interface RoomBand { id: number; name: string; share: number; joined_by: string; mine?: boolean }
interface Booking { id: number; band: number; band_name: string; day: string; start: string; until: string; note?: string; mine?: boolean; conflicts: number[] }
interface Room { id: number; name: string; rent: number; note: string; gear?: unknown[]; gear_rev?: number; bands: RoomBand[]; bookings?: Booking[] }

const codes = new Map<number, string>();
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
let reload: () => void = () => {};

/** Draw the band's shared rooms into el (a lid's Pot tab). */
// The newest drawRooms call: the pot keeps the same element through a
// redraw, so an older read that answers late must not draw over a newer one.
let roomsSeq = 0;
export async function drawRooms(el: HTMLElement, onChange: () => void) {
  reload = onChange;
  if (!el.dataset.bound) { el.dataset.bound = '1'; bind(el) }
  const my = ++roomsSeq;
  const r = await api<Room[]>('GET', '/api/rooms');
  if (!r.ok || !el.isConnected || my !== roomsSeq) return;
  const rooms = r.j;
  el.innerHTML = `<h4>${uiText('uiBand.gedeeldeOefenruimte')}</h4>
    <p class="small">${uiText('uiBand.huurEnVerdelingPerBand')} <a href="/planner">${uiText('uiBand.repetitieInDeAgenda')}</a>.</p>
    ${rooms.length ? `<ul class="potrooms">${rooms.map(roomHtml).join('')}</ul>` : `<p class="small" id="potNoRoom">${may('beheer') ? '' : uiText('uiBand.jullieBandDeeltNogGeen')}</p>`}
    ${may('beheer') ? `<div class="row">
      <details><summary>${icon('plus')} ${msg('runband.room')}</summary><form id="roomNew" class="potgrid">
        <label>${uiText('set.name')} <input name="name" maxlength="60" placeholder="${uiAttribute('uiBand.deKelder')}" required></label>
        <label>${uiText('uiBand.huurPerMaand')} <input name="rent" inputmode="decimal" placeholder="0,00"></label>
        <div class="row"><button class="pri">${uiText('firstbook.add')}</button></div></form></details>
      <details><summary>${icon('key')} ${uiText('uiBand.codeVanEenAndereBand')}</summary><form id="roomJoin" class="row">
        <input name="code" placeholder="ABCD-EFGH" maxlength="12" aria-label="${uiAttribute('talk.fmtCode')}"><button class="pri">${uiText('invite.go')}</button></form></details>
    </div>` : ''}`;
  if (location.hash === '#potRooms' && el.dataset.opened !== location.href) {
    el.dataset.opened = location.href;
    el.scrollIntoView({block:'start'});
  } else if (location.hash !== '#potRooms') delete el.dataset.opened;
}

function roomHtml(r: Room) {
  const month = new Date().toISOString().slice(0, 7);
  const total = r.bands.reduce((s, b) => s + b.share, 0);
  const manage = may('beheer');
  return `<li class="potroom" data-room="${r.id}"><div class="row"><b>${esc(r.name)}</b>${manage ? `<span class="small">${r.rent ? euro(r.rent) + ` ${uiText('uiBand.perMaand2')}` : uiText('uiBand.geenHuurIngevuld')}</span>` : `<span class="small">${esc(uiText('potView.roomWith', { bands: r.bands.filter(b => !b.mine).map(b => b.name).join(', ') || uiText('uiBand.alleenJullie') }))}</span>`}</div>
    ${manage ? `<form class="roomShares potgrid" data-room="${r.id}">
      <label>${uiText('set.name')} <input name="name" maxlength="60" value="${esc(r.name)}"></label>
      <label>${uiText('uiBand.huurPerMaand')} <input name="rent" inputmode="decimal" value="${r.rent ? euro(r.rent).replace('€ ', '') : ''}"></label>
      ${r.bands.map(b => `<label>${esc(b.mine ? uiText('potView.ourBand', { band: b.name }) : b.name)} · ${uiText('potView.roomShare')} <input type="number" min="0" max="1000" data-share="${b.id}" value="${b.share}">
        <span class="small">${total && r.rent ? '≈ ' + euro(Math.round(r.rent * b.share / total)) : ''}</span></label>`).join('')}
      <div class="row"><button class="sm">${uiText('firstday.save')}</button></div></form>
    <div class="row">
      <form class="roomRent row" data-room="${r.id}"><label class="small">${uiText('uiBand.huurVan')} <input type="month" name="month" value="${month}"></label><button class="sm"${r.rent ? '' : ' disabled'}>${uiText('uiBand.huurVerdelen')}</button></form>
      <button class="sm" data-r="code">${icon('link')} ${uiText('uiBand.codeVoorEenAndereBand')}</button>
      ${codes.has(r.id) ? `<span class="potcode" data-tip="${uiAttribute('uiBand.eenKeerTeGebruiken7')}">${esc(codes.get(r.id))}</span>` : ''}
      <button class="sm" data-r="leave">${uiText('uiBand.verlaten')}</button>
    </div>` : ''}
  </li>`;
}

function bind(el: HTMLElement) {
  el.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    e.preventDefault();
    const fd = new FormData(f), room = f.dataset.room;
    let r;
    if (f.id === 'roomNew') {
      const rent = String(fd.get('rent') ?? '').trim() ? parseEuro(String(fd.get('rent'))) : 0;
      if (rent === null) { toast(uiText('uiBand.dieHuurKanIkNiet'), 4000, 'shake'); return }
      r = await api('POST', '/api/rooms', { name: String(fd.get('name')), rent });
    } else if (f.id === 'roomJoin') {
      r = await api('POST', '/api/rooms/join', { code: String(fd.get('code')) });
      if (r.status === 404) { toast(uiText('uiBand.dieCodeKennenWeNiet'), 5000, 'shake'); return }
      if (r.status === 409) { toast(msg('runband.shared'), 4000); return }
    } else if (f.classList.contains('roomShares')) {
      const rent = String(fd.get('rent') ?? '').trim() ? parseEuro(String(fd.get('rent'))) : 0;
      if (rent === null) { toast(uiText('uiBand.dieHuurKanIkNiet'), 4000, 'shake'); return }
      const shares: Record<string, number> = {};
      for (const i of f.querySelectorAll<HTMLInputElement>('[data-share]')) shares[i.dataset.share!] = +i.value;
      r = await api('PUT', `/api/rooms/${room}`, { name: String(fd.get('name')), rent, shares });
    } else if (f.classList.contains('roomRent')) {
      r = await api('POST', `/api/rooms/${room}/rent`, { month: String(fd.get('month')) });
      if (r.status === 409) { toast(uiText('uiBand.deHuurVanDieMaand'), 4000); return }
      if (r.ok) toast(uiText('uiBand.huurVerdeeldElkeBandZiet'), 5000, 'nod');
    } else return;
    if (!r.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); return }
    reload();
  });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!b) return;
    const room = +b.closest<HTMLElement>('[data-room]')!.dataset.room!;
    if (b.dataset.r === 'code') {
      const r = await api<{ code: string }>('POST', `/api/rooms/${room}/code`);
      if (!r.ok) { toast(uiText('uiBand.eenCodeMakenLukteNiet')); return }
      codes.set(room, r.j.code);
      if (await copy(r.j.code)) toast(uiText('uiBand.codeGekopieerdGeefHemAan'), 5000, 'nod');
      reload();
    } else if (b.dataset.r === 'leave') arm(b, 'Echt verlaten?', async () => { await api('POST', `/api/rooms/${room}/leave`); reload() });

  });
}

interface Rehearsal { id?:number; rev?:number; day:string; part:string; start?:string; place?:string }
const roomsOn = (day:string) => api<Room[]>('GET', '/api/rooms?day='+day, undefined, true);
const matches = (e:Rehearsal,b:Booking) => b.mine && (e.start ? b.start<=e.start && e.start<b.until : (b.start<'18:00')===(e.part==='middag'));

/** A day can have several rehearsals. Label only the booking at the
 * rehearsal time as ours, and keep the other bands' notes private. */
function summary(rooms:Room[], e:Rehearsal) {
  return rooms.flatMap(r=>(r.bookings??[]).filter(b=>matches(e,b)).map(b=>{
    const others=(r.bookings??[]).filter(other=>b.conflicts.includes(other.id));
    return `${esc(r.name)} · ${b.start}–${b.until}${others.map(x=>` · <b class="potclashtxt">${uiText('uiBand.botstMet')} ${esc(x.band_name)} ${x.start}–${x.until}</b>`).join('')}`;
  })).join('<br>');
}

export async function roomSummary(root:HTMLElement, day:string) {
  const targets=[...root.querySelectorAll<HTMLElement>('[data-room-summary]')];
  if (!targets.length) return;
  const r=await roomsOn(day);
  if (!r.ok) return;
  for (const t of targets) if (t.isConnected) {
    t.innerHTML=summary(r.j,{day,start:t.dataset.start,part:t.dataset.part!});
    t.hidden=!t.innerHTML;
  }
}

function dayRoom(r:Room,e:Rehearsal) {
  const bs = r.bookings ?? [];
  const byId = new Map(bs.map(b => [b.id, b]));

  const start=e.start || (e.part==='middag'?'14:00':'19:00');
  const until=start<'17:00'?'17:00':start<'22:00'?'22:00':'';
  return `<li class="potroom" data-room="${r.id}"><h4>${esc(r.name)} · ${fmtDay(e.day)}</h4>
    ${bs.length ? `<ul class="potbook">${bs.map(b => `<li data-bk="${b.id}" class="${b.conflicts.length ? 'potclash' : ''}">
      <b>${fmtDay(b.day)} ${esc(b.start)}–${esc(b.until)}</b> ${esc(b.band_name)}${b.note ? ` <span class="small">${esc(b.note)}</span>` : ''}
      ${b.conflicts.length ? `<span class="potclashtxt">${icon('warn')} Botst met ${b.conflicts.map(c => byId.get(c)).filter(Boolean).map(c => `${esc(c!.band_name)} ${esc(c!.start)}–${esc(c!.until)}`).join(', ')}</span>` : ''}
      ${b.mine && may('beheer') && b.day>=iso(new Date()) ? `<a class="btn sm" href="/band/spullen?dag=${esc(b.day)}">${uiText('uiBand.spullenLenen')}</a>` : ''}
      ${b.mine ? `<button class="sm" data-r="unbook">${uiText('firstbook.remove')}</button>` : ''}</li>`).join('')}</ul>` : `<p class="small">${uiText('uiBand.nogGeenBoekingenOpDeze')}</p>`}

    ${bs.some(b=>matches(e,b))?'':`<form class="roomBook" data-room="${r.id}">
      <input type="hidden" name="day" value="${e.day}">
      <label>${uiText('venue.from')} <input type="time" name="start" value="${esc(start)}" required></label>
      <label>${uiText('venue.until')} <input type="time" name="until" value="${until}" required></label>
      <label>${uiText('firstday.note')} <input name="note" maxlength="120" placeholder="${uiAttribute('uiBand.alleenVoorJullie')}"></label>
      <button class="sm pri">${uiText('uiBand.inplannen')}</button></form>`}
    <div class="ndRoomGear" data-room="${r.id}" data-rev="${r.gear_rev ?? 1}" data-gear="${esc(JSON.stringify(r.gear ?? []))}"></div>

    </li>`;
}

export async function rehearsalRooms(el:HTMLElement,e:Rehearsal) {
  const generation=el.dataset.load=String(Number(el.dataset.load??0)+1);
  const r=await roomsOn(e.day);
  if (generation!==el.dataset.load) return;
  if (!el.isConnected) return;
  const where=r.ok && summary(r.j,e);
  el.innerHTML=`<h3>${icon('calendar')} ${msg('daypanel.room')}</h3>
    <p><b>${msg('tabsheet.where')}</b> · ${where || esc(e.place) || msg('daypanel.undecided')}</p>
    ${where && e.place && !r.j.some(x=>x.name===e.place)?`<p class="small">${uiText('uiBand.plaatsInDeAgenda')} ${esc(e.place)}</p>`:''}
    ${!r.ok?`<p role="status">${uiText('uiBand.boekingenLadenLukteNiet')}</p>`:r.j.length?`<ul class="potrooms">${r.j.map(x=>dayRoom(x,e)).join('')}</ul>`:''}
    <a class="small" href="/scene/prikbord?soort=ruimte&weergave=kaart">${msg('daypanel.map')}</a><div data-venue hidden></div>`;
  if (e.id && e.rev && may('beheer')) void showVenue(el.querySelector<HTMLElement>('[data-venue]')!,{...e,id:e.id,rev:e.rev});
  const gear = fillRoomGear(el);
  if (location.hash==='#oefenruimte' && !el.dataset.opened) {el.dataset.opened='1';el.scrollIntoView({block:'start'})}
  if (el.dataset.bound) return gear;
  el.dataset.bound='1';
  const refresh=()=>{
    void rehearsalRooms(el,e);
    const needs=el.parentElement?.querySelector<HTMLElement>('.ndBox');
    if (needs) void showNeeds(needs);
  };
  el.addEventListener('rooms-reload',refresh);
  el.addEventListener('submit',async ev=>{
    const f=ev.target as HTMLFormElement;
    if (!f.matches('.roomBook')) return;
    ev.preventDefault();
    const fd=new FormData(f);
    if (String(fd.get('until'))<=String(fd.get('start'))) {toast(uiText('uiBand.kiesEenEindtijdNaDe'));return}
    const button=f.querySelector('button')!;
    if (button.disabled) return;
    button.disabled=true;
    const saved=await api<Booking>('POST',`/api/rooms/${f.dataset.room}/bookings`,{day:e.day,start:fd.get('start'),until:fd.get('until'),note:fd.get('note')});
    button.disabled=false;
    if (!saved.ok) {toast(uiText('uiBand.inplannenLukteNiet'));return}
    if (saved.j.conflicts.length) toast(uiText('uiBand.ingeplandMaarHetBotstMet'),6000,'shake');
    refresh();
  });
  el.addEventListener('click',async ev=>{
    const btn=(ev.target as Element).closest<HTMLElement>('[data-r=unbook]');
    if (!btn) return;
    const room=btn.closest<HTMLElement>('[data-room]')!.dataset.room;
    const id=btn.closest<HTMLElement>('[data-bk]')!.dataset.bk;
    const result=await api('DELETE',`/api/rooms/${room}/bookings/${id}`);
    if (result.ok) refresh(); else toast(uiText('uiBand.weghalenLukteNiet'));
  });
  return gear;
}
