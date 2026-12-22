import { t as uiText, uiAttribute, fmtDate } from './i18n.ts';
// The acting host follows the suggested running order on one phone. With no
// songs in the pool, rotate confirmed players in sign-up order instead.
// Walk-ins (DESIGN §7.0.3, internal/server/walkins.go): someone who walked
// in without signing up goes on the list with a name and an instrument and
// plays in the rotation after the sign-ups; from the list the host invites
// them for the next time (a musician invite on the host's own quota).
import { beginMark } from './beginhier.ts';
import { esc, api, toast, copy, arm, mascot } from './core.ts';
import { icon } from './icons.ts';
import { instSelect, instValue, wireInst, instStyle, showInst } from './instpick.ts';
import { serverProblem } from './serverproblem.ts';

interface Slot { instrument: string; name: string }
interface Song { song: number; title: string; slots: Slot[] }
interface Signup { category: string; status: string; instrument?: string; name: string; band: string }
export interface WalkIn { id: number; name: string; instrument?: string; created: number; invited?: number; expires?: number; joined?: boolean }
export interface WalkInInvite { ok: boolean; free?: number; quota?: number; refusal?: Record<string, unknown> }
export interface WalkIns { list: WalkIn[]; invite?: WalkInInvite; host: string; redraw: () => void }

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

export function hostNight(panel: HTMLDetailsElement, event: number, offered: string[], songs: Song[], signups: Signup[], walk?: WalkIns) {
  style();
  const walkins = walk?.list ?? [];
  const players = new Map<string, string[]>();
  const play = (instrument: string, name: string) => {
    const queue = players.get(instrument) ?? [];
    queue.push(name);
    players.set(instrument, queue);
  };
  for (const r of signups) {
    if (r.category !== 'meespelen' || r.status !== 'going' || !r.instrument) continue;
    play(r.instrument, r.name + ' · ' + r.band);
  }
  // Walk-ins play after the sign-ups, as in the server's line-up.
  for (const w of walkins) if (w.instrument) play(w.instrument, w.name);
  const instruments = [...new Set([...offered, ...players.keys(), ...songs.flatMap(r => r.slots.map(s => s.instrument))])];
  // Store only the pool item id or round number. Re-read names from the
  // authorised event on every refresh, including removals and promotions.
  const key = 'ak.jam.' + event + (songs.length ? '.song' : '.round');
  let saved = 0;
  try { saved = Number(sessionStorage.getItem(key)) } catch {}
  let index = songs.length ? Math.max(0, songs.findIndex(row => row.song === saved)) :
    Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
  const title = (at: number) => songs.length ? songs[at]?.title ?? uiText('firstday.end') : uiText('walkin.round', { n: at + 1 });
  function name(at: number, instrument: string) {
    if (songs.length) {
      if (!songs[at]) return '—';
      return songs[at].slots.find(s => s.instrument === instrument)?.name || uiText('firstday.open');
    }
    const queue = players.get(instrument);
    return queue ? queue[at % queue.length] : uiText('firstday.open');
  }
  panel.innerHTML = `<summary>${uiText('uiAgenda.avondlijst')}</summary>
    <div class="nightrows" aria-live="polite" aria-atomic="true"></div>
    <div class="nightsteps"><button type="button" data-step="-1">${uiText('firstmovie.prev')}</button><button type="button" class="pri" data-step="1">${uiText('firstmovie.next')}</button></div>
    <p class="small">${songs.length ? uiText('uiAgenda.volgensDeVoorgesteldeBezetting') : uiText('uiAgenda.opVolgordeVanAanmelden')} ${uiText('uiAgenda.alleenJijBladertOpDit')}</p>
    ${walk ? walkHtml(event, walk) : ''}`;
  // Begin hier for an organiser: Kijk hoe de avondlijst werkt (startbegin.go).
  panel.addEventListener('toggle', () => { if ((panel as HTMLDetailsElement).open) beginMark('list') });
  const back = panel.querySelector<HTMLButtonElement>('[data-step="-1"]')!;
  const next = panel.querySelector<HTMLButtonElement>('[data-step="1"]')!;
  function render() {
    back.disabled = index === 0;
    next.disabled = songs.length ? index >= songs.length - 1 : !players.size;
    panel.querySelector<HTMLElement>('.nightrows')!.innerHTML = `<div class="nightpair"><div>${uiText('firstday.now')}<strong>${esc(title(index))}</strong></div><div>${uiText('firstday.next')}<strong>${esc(title(index+1))}</strong></div></div>
      ${instruments.map(i => `<div class="nightpart"><b>${esc(i)}</b><div class="nightpair"><span>${esc(name(index, i))}</span><span>${esc(name(index+1, i))}</span></div></div>`).join('') || `<p>${uiText('uiAgenda.nogGeenInstrumenten')}</p>`}`;
  }
  for (const button of [back, next]) button.onclick = () => {
    index += Number(button.dataset.step);
    try { sessionStorage.setItem(key, String(songs[index]?.song ?? index)) } catch {}
    render();
  };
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
