// A Leerlijst from one gig (E91, UX §4q, DESIGN §10.2b): in the gig page's
// set block a lid puts exactly this set's songs, in set order, on someone's
// werklijst (an invaller first), and sees how far each list made for this
// date is: a count only when its owner shares it, never plays. When the set
// changed since, the line says so and Bijwerken remakes it (ticks kept).

import { t, locale } from './i18n.ts';
import { isoLocal } from './quorum.ts';
import { esc, api, app, arm, toast, may } from './core.ts';
import { icon } from './icons.ts';
import { learnCandidates, learnPick, gigLists, learnAction, type GigList, type LearnMember } from './learngigpure.ts';

interface GigEv { id: number; day: string; kind: string; state?: string; setlist?: number }

const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const today = () => isoLocal(new Date());

/** May this gig offer it? A lid, an event with a set, not cancelled, not past. */
export const learnFromGigShown = (e: GigEv) => may('beheer') && !!e.setlist && e.state !== 'geschrapt' && e.day >= today();

/** Fill host (inside the set block) for event e. */
export async function learnFromGig(host: HTMLElement, e: GigEv) {
  if (!learnFromGigShown(e)) { host.hidden = true; host.innerHTML = ''; return }
  const [mr, lr] = await Promise.all([api<LearnMember[]>('GET', '/api/members', undefined, true), api<GigList[]>('GET', '/api/leerlijsten', undefined, true)]);
  if (!host.isConnected) return;
  if (!mr.ok || !lr.ok) { host.hidden = true; return }
  const lists = lr.j, cands = learnCandidates(mr.j, lists, app.me?.id ?? 0);
  if (!cands.length) { host.hidden = true; return }
  const pick = +(host.querySelector<HTMLSelectElement>('#afLearnWho')?.value ?? 0) || learnPick(cands, e.id);
  const here = gigLists(lists, e.id);
  // A newcomer who takes over a former member's place learns from that member's parts
  // (M54: the giving moved here from Band → Leden, with its predecessor choice).
  const formers = mr.j.filter(m => m.tier === 'oud-lid');
  const count = (l: GigList) => l.done !== undefined ? t('learn.checked', { done: l.done, total: l.total }) : t('learn.gigPrivate', { total: l.total });
  const label = (id: number) => {
    const c = cands.find(x => x.id === id), a = learnAction(c, e.id);
    return a === 'update' ? t('learn.gigUpdate') : t('learn.gigMake');
  };
  host.hidden = false;
  host.innerHTML = `<h4>${icon('flag')} ${esc(t('learn.gigHead'))}</h4>
    ${here.length ? `<ul class="aflearn" id="afLearnLists">${here.map(l => `<li data-learn-of="${l.member}"><span><b>${esc(l.name)}</b> <span class="small">${esc(count(l))}</span></span>
      ${l.changed ? `<span class="small afchanged">${icon('warn')} ${esc(t('learn.gigChanged'))}</span><button type="button" class="sm" data-learn-update="${l.member}">${esc(t('learn.gigUpdate'))}</button>` : ''}</li>`).join('')}</ul>` : ''}
    <p class="small">${esc(t('learn.gigHint'))}</p>
    <form class="row aflearnf" id="afLearnMake"><label class="small" for="afLearnWho">${esc(t('copy.for'))}</label>
      <select id="afLearnWho">${cands.map(c => `<option value="${c.id}"${c.id === pick ? ' selected' : ''}>${esc(c.name)}${c.invaller ? ` (${esc(t('learn.gigInvaller'))})` : ''}</option>`).join('')}</select>
      ${formers.length ? `<span class="aflpred"><label class="small" for="afLearnPred">${esc(t('learn.gigPred'))}</label><select id="afLearnPred"><option value="0">${esc(t('learn.gigPredLast'))}</option>${formers.map(m => `<option value="${m.id}">${esc(t('learn.gigFormer', { name: m.name }))}</option>`).join('')}</select></span>` : ''}
      <button class="sm pri" id="afLearnGo">${esc(label(pick))}</button></form>`;
  const who = host.querySelector<HTMLSelectElement>('#afLearnWho')!, go = host.querySelector<HTMLButtonElement>('#afLearnGo')!;
  who.onchange = () => { go.textContent = label(+who.value); delete go.dataset.armed };
  const make = async (member: number) => {
    const predecessor = +(host.querySelector<HTMLSelectElement>('#afLearnPred')?.value ?? 0);
    const r = await api<{ name: string; total: number }>('POST', '/api/leerlijsten', { member, event: e.id, predecessor });
    if (!r.ok) { toast(r.j?.no_set ? t('learn.gigNoSet') : t('learn.gigFail'), 6000, 'shake'); return }
    toast(t('learn.gigMade', { name: r.j.name, total: r.j.total }), 5000, 'nod');
    void learnFromGig(host, e);
  };
  host.querySelector<HTMLFormElement>('#afLearnMake')!.onsubmit = ev => {
    ev.preventDefault();
    const c = cands.find(x => x.id === +who.value);
    if (!c) return;
    // A list for another date is replaced: say so once before it happens.
    if (learnAction(c, e.id) === 'replace' && c.list?.event_day) arm(go, t('learn.gigReplace', { day: longDay(c.list.event_day) }), () => void make(c.id));
    else void make(c.id);
  };
  host.querySelectorAll<HTMLButtonElement>('[data-learn-update]').forEach(b => b.onclick = () => void make(+b.dataset.learnUpdate!));
}

export const LEARN_GIG_CSS = `.aflearn{list-style:none;padding:0;margin:6px 0;display:grid;gap:6px}
.aflearn li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;justify-content:space-between;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:6px 10px;min-width:0}
.aflearn li>span{min-width:0;overflow-wrap:anywhere}.afchanged{color:var(--accent-text);display:inline-flex;align-items:center;gap:4px}
.aflearnf{flex-wrap:wrap;align-items:center;gap:6px}.aflearnf select{flex:1 1 160px;min-width:0;max-width:100%}.aflpred{display:flex;align-items:center;gap:6px;flex:1 1 260px;min-width:0}.aflpred select{min-width:min(100%,200px)}`;
