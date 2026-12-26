import { serverProblem } from './serverproblem.ts';
import { locale, t as uiText, uiAttribute } from './i18n.ts';
import { t as tx } from './i18n.ts';
// "Nog eens spelen?" (DESIGN §7.0.3, UX §4n): the quiet card on a
// jam's page the day after, for the people who played, and the "Speelde al
// met je" hint wherever people are listed. Ticks are private: the server
// answers the same about someone else whether or not they ticked, until both
// did (internal/server/samen.go). This file only draws and sends.

import { coffeeButton } from './coffee.ts';
import { esc, api, toast, inspector, closeInspector, band, here } from './core.ts';
import { icon } from './icons.ts';
import { avatarColor, initials } from './avatar.ts';
import { switchTo } from './bands.ts';
import { pairFields, pairOf, pairPath, type PairRes } from './gesprek.ts';
import { knowsHint, type Knows } from './repertoire.ts';

export interface SamenPerson { member: number; name: string; band: string; my_band?: string; instrument?: string; ticked: boolean; mutual: boolean; hidden?: boolean; space?: number; conv?: number; knows?: Knows }
export interface Samen { open: boolean; closes?: string; people: SamenPerson[] }

const CSS = `
.smcard{border-color:color-mix(in srgb,var(--sup) 35%,var(--line));background:color-mix(in srgb,var(--sup) 5%,var(--card))}
.smcard h3 .ic{color:var(--sup)}
.smlead{margin:0;color:var(--mut);font-size:13px;line-height:1.45;max-width:62ch}
.smlist{list-style:none;margin:0;padding:0;display:grid;gap:0}
.smrow{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap}
.smrow:first-child{border-top:0}
.smrow .av{flex:none}
.smwho{flex:1 1 160px;min-width:0;display:grid;line-height:1.3}
.smwho b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.smwho .small{color:var(--mut)}
.smknows{display:flex;margin-top:3px}.smknows .rphint{margin-left:0}
.smacts{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-left:auto}
.smtick{display:inline-flex;align-items:center;gap:6px}
.smtick .box{width:16px;height:16px;border:1.5px solid var(--mut);border-radius:4px;display:inline-grid;place-items:center;flex:none}
.smtick .box .ic{width:12px;height:12px;stroke-width:3;opacity:0}
.smtick[aria-pressed=true]{border-color:var(--sup);color:var(--sup);background:color-mix(in srgb,var(--sup) 8%,transparent)}
.smtick[aria-pressed=true] .box{background:var(--sup);border-color:var(--sup);color:#fff}
.smtick[aria-pressed=true] .box .ic{opacity:1}
.smboth{display:inline-flex;align-items:center;gap:5px;color:var(--sup);font-weight:600;font-size:13px}
.smlink{background:none;border:0;padding:2px 4px;color:var(--mut);font-size:12px;text-decoration:underline;cursor:pointer}
.smhint{display:inline-flex;align-items:center;gap:3px;margin-left:6px;color:var(--sup);background:color-mix(in srgb,var(--sup) 10%,transparent);border-radius:999px;padding:0 7px 0 5px;font-size:11.5px;font-weight:600;white-space:nowrap;vertical-align:middle;line-height:18px}
.scppl .scpill:has(.smhint){display:inline-flex;align-items:center;padding-right:3px}
.smhint .ic{width:12px;height:12px}
.smfoot{margin:0;font-size:12px;color:var(--mut)}
@media (max-width:520px){.smacts{margin-left:46px}}
`;
export function samenCss() {
  if (document.getElementById('samenCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'samenCss', textContent: CSS }));
}

/** The "Speelde al met je" hint next to a name (only for a mutual pair; the server says which). */
export function playedHint(on: boolean | undefined) {
  if (!on) return '';
  samenCss();
  return `<span class="smhint" title="${esc(tx('firstguide.playAgain'))}">${icon('note')}${tx('firstguide.played')}</span>`;
}

const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });

function row(p: SamenPerson, open: boolean, jam: number) {
  const av = `<span class="av" aria-hidden="true" style="--s:36px;--av:${avatarColor(-2000 - p.member)}">${esc(initials(p.name))}</span>`;
  const who = `<span class="smwho"><b>${esc(p.name)}</b><span class="small">${esc(p.band)}${p.instrument ? ` · ${esc(p.instrument)}` : ''}</span>${p.knows ? `<span class="smknows">${knowsHint(p.knows, true)}</span>` : ''}</span>`;
  let acts: string;
  if (p.mutual) {
    acts = `<span class="smboth">${icon('check')} ${uiText('uiShell.jullieAllebei')}</span>
      <button class="sm${p.space || p.conv ? '' : ' pri'}" data-sm="contact" data-m="${p.member}">${icon(p.space && !p.conv ? 'space' : 'chat')} ${p.conv ? uiText('firstsub.chat') : p.space ? uiText('firstsub.space') : uiText('uiShell.contactOpnemen')}</button>
      <button class="smlink" data-sm="hide" data-m="${p.member}" data-on="${p.hidden ? 0 : 1}" title="${esc(uiText(p.hidden ? 'uiShell.toonHintBij' : 'uiShell.verbergHintBij', { name: p.name }))}">${p.hidden ? uiText('uiShell.hintTonen') : uiText('uiShell.hintVerbergen')}</button>`;
  } else {
    acts = `<button class="sm smtick" data-sm="tick" data-m="${p.member}" aria-pressed="${p.ticked}"${open ? '' : ' disabled'}><span class="box">${icon('check')}</span>${tx('chatlabels.tick')}</button>`;
  }
  return `<li class="smrow" data-member="${p.member}">${av}${who}<span class="smacts">${coffeeButton(p.name, { jam, together: p.member })}${acts}</span></li>`;
}

/** The card on the event page (null from the server: nothing to show). */
export function samenHtml(s: Samen | undefined, host: string, jam: number) {
  if (!s?.people.length) return '';
  samenCss();
  const title = s.open ? tx('chatlabels.play') : tx('chatlabels.mutual');
  const lead = s.open
    ? `${uiText('uiShell.metDezeMensenStondJe')} ${esc(host)}${uiText('uiShell.vinkAanMetWieJe')}`
    : uiText('uiShell.jullieVinktenElkaarAllebeiAan');
  return `<section class="scsec smcard" id="scSamen"><h3>${icon('note')} ${title}</h3>
    <p class="smlead">${lead}</p>
    <ul class="smlist">${s.people.map(p => row(p, s.open, jam)).join('')}</ul>
    ${s.open && s.closes ? `<p class="smfoot">${uiText('uiShell.aanvinkenKanTotEnMet')} ${esc(longDay(s.closes))}.</p>` : ''}
  </section>`;
}

const go = (path: string) => { if (here() !== path) history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };

/** A tick and its withdrawal go out one after the other per person (two quick taps could otherwise
 *  reach the server in the other order and leave the tick standing). */
const ticking = new Map<string, Promise<unknown>>();

/** Clicks inside the card. ev: the event id; redraw: reload the page. */
export async function samenClick(t: HTMLElement, ev: number, s: Samen | undefined, redraw: () => void): Promise<boolean> {
  const b = t.closest<HTMLElement>('[data-sm]');
  if (!b || !s) return false;
  const m = +b.dataset.m!, p = s.people.find(x => x.member === m);
  if (!p) return true;
  const path = `/api/scene/events/${ev}/samen/${m}`;
  switch (b.dataset.sm) {
    case 'tick': {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      const job = (ticking.get(path) ?? Promise.resolve()).catch(() => {}).then(() => api<SamenPerson>('PUT', path, { tick: on }));
      ticking.set(path, job);
      const r = await job;
      if (ticking.get(path) === job) ticking.delete(path);
      if (!r.ok) {
        b.setAttribute('aria-pressed', String(!on));
        toast(r.j?.closed ? uiText('uiShell.aanvinkenKanNietMeerDe') : uiText('firstsub.failed'), 4000, 'shake');
        return true;
      }
      if (r.j.mutual) { toast(tx('chatlabels.mutualWith', {name:p.name}), 5000, 'sing'); redraw() }
      else Object.assign(p, r.j);
      return true;
    }
    case 'hide': {
      const r = await api('PUT', path, { hidden: b.dataset.on === '1' });
      if (!r.ok) { toast(uiText('firstsub.failed'), 3000, 'shake'); return true }
      toast(b.dataset.on === '1' ? uiText('copy.hidePast', {name: p.name}) : uiText('uiShell.deHintStaatWeerAan'), 4000, 'nod');
      redraw();
      return true;
    }
    case 'contact': {
      if (p.space || p.conv) { await contact(ev, p, '', 'pair'); return true }
      const box = inspector(uiText('socialMsg.contact', {name:p.name}));
      box.innerHTML = `<form class="form" id="smContact">
        <p class="small">${uiText('uiShell.jullieVinktenElkaarAllebeiAan2')}</p>
        ${pairFields({ other: `${p.name} · ${p.band}`, mine: p.my_band || uiText('request.yourBand'), theirs: p.band })}
        <label class="field">${uiText('firstcard.message')} <textarea name="text" rows="4" maxlength="500" required>${uiText('uiShell.leukGespeeldBijDeJam')}</textarea></label>
        <div class="actions"><button class="pri" type="submit">${icon('send')} ${uiText('firstcard.send')}</button></div></form>`;
      const f = box.querySelector<HTMLFormElement>('#smContact')!;
      f.onsubmit = async e => {
        e.preventDefault();
        const text = (f.elements.namedItem('text') as HTMLTextAreaElement).value.trim();
        if (!text) return;
        await contact(ev, p, text, pairOf(f));
      };
      return true;
    }
  }
  return true;
}

async function contact(ev: number, p: SamenPerson, text: string, mode: 'pair' | 'bands') {
  const r = await api<PairRes & { band: string }>('POST', `/api/scene/events/${ev}/samen/${p.member}/contact`, { text: text || 'Hoi!', mode });
  if (!r.ok) {
    toast(serverProblem(r.j) ?? uiText('firstsub.failed'), 5000, 'shake');
    return;
  }
  closeInspector();
  const to = r.j.mode === 'bands' && r.j.conv ? `/overleg/${r.j.conv}` : pairPath(r.j); // a space: straight into its Algemeen
  if (r.j.band && r.j.band !== band()) switchTo(r.j.band, to);
  else go(to);
}
