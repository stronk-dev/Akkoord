// Akkoord app shell: rail, views, inspector, invite/share links.

import '../../brand/akkoord-mascot.js';
import { $, esc, api, app, emit, on, applyTheme, closeInspector, toast, mascot, initTips, setNetHook, dragWidth, ctxMenu, type Me } from './core.ts';
import { initSongs, showSongs } from './songs.ts';
import { fillIcons, icon } from './icons.ts';
import { initOffline, noteNet } from './offline.ts';
import { initLive } from './live.ts';
import { initInk } from './ink.ts';
import { initGrepen, showGrepen, addCollection } from './grepen.ts';
import { initBand, showBand } from './band.ts';
import { initSets, showSets } from './setlists.ts';
import { initPlanner, showPlanner } from './planner.ts';
import { initPractice, showPractice } from './practice.ts';
import { initRecordings, showRecordings, leaveEditor } from './recordings.ts';
import { clean, dec2 } from '../music/share.ts';
import { showScat } from './scat.ts';
import { initIk, showIk, whoMenu, type IkTab } from './ik.ts';
import { initPrefs } from './prefs.ts';
import { avatar, rememberAvatars } from './avatar.ts';

type View = 'liedjes' | 'setlijsten' | 'planner' | 'oefenen' | 'opnames' | 'repetitie' | 'grepen' | 'band' | 'overleg' | 'ik';
const VIEWS: Record<View, string> = { liedjes: 'vSongs', setlijsten: 'vSets', planner: 'vPlan', oefenen: 'vPrac', opnames: 'vRec', repetitie: 'vReh', grepen: 'vGrepen', band: 'vBand', overleg: 'vTalk', ik: 'vIk' };
import { initRehearsal, showRehearsal } from './repetitie.ts';
import { initOverleg } from './overleg.ts';
import { initTalk, showTalk, spaceInvite } from './talkview.ts';
import { initSearch } from './search.ts';
import { initPills } from './takepills.ts';

async function route() {
  const p = location.pathname;
  let v: View = 'liedjes', id: number | null = null, m: RegExpExecArray | null, month: string | null = null, sub = '', edit = false, batch = 0;
  if ((m = /^\/(?:liedjes|songs)(?:\/(\d+))?\/?$/.exec(p))) id = m[1] ? +m[1] : null;
  else if ((m = /^\/setlijsten(?:\/(\d+))?\/?$/.exec(p))) { v = 'setlijsten'; id = m[1] ? +m[1] : null }
  else if ((m = /^\/planner(?:\/(\d{4}-\d{2}))?\/?$/.exec(p))) { v = 'planner'; month = m[1] ?? null }
  else if (/^\/oefenen\/?$/.test(p)) v = 'oefenen';
  else if ((m = /^\/opnames(?:\/(\d+)(\/bewerken)?)?\/?$/.exec(p))) { v = 'opnames'; id = m[1] ? +m[1] : null; edit = !!m[2] }
  else if ((m = /^\/opnames\/sessie\/(\d+)\/?$/.exec(p))) { v = 'opnames'; id = null; batch = +m[1] }
  else if ((m = /^\/repetitie\/(\d+)\/?$/.exec(p))) { v = 'repetitie'; id = +m[1] }
  else if (/^\/grepen\/?$/.test(p)) v = 'grepen';
  else if ((m = /^\/band(?:\/(statistiek|leden|instellingen))?\/?$/.exec(p))) { v = 'band'; sub = m[1] ?? 'profiel' }
  else if ((m = /^\/ik(?:\/(instellingen|account))?\/?$/.exec(p))) { v = 'ik'; sub = m[1] ?? 'profiel' }
  else if (/^\/overleg(?:\/.*)?$/.test(p)) v = 'overleg';
  if (/^\/songs/.test(p)) history.replaceState(null, '', p.replace(/^\/songs/, '/liedjes'));
  for (const [k, el] of Object.entries(VIEWS)) $(el).classList.toggle('active', k === v);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-nav]')) {
    if (a.classList.toggle('on', a.dataset.nav === (v === 'repetitie' ? 'planner' : v))) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('railMore').classList.toggle('on', ['oefenen','overleg','grepen','band'].includes(v));
  closeInspector();
  if (v === 'liedjes') await showSongs(id);
  if (v === 'setlijsten') await showSets(id);
  if (v === 'planner') await showPlanner(month);
  if (v === 'oefenen') await showPractice();
  if (v !== 'opnames') leaveEditor(false);
  if (v === 'opnames') await showRecordings(id, edit, batch);
  if (v === 'repetitie') await showRehearsal(id!);
  if (v === 'grepen') { showGrepen(); document.title = 'Grepen · Akkoord' }
  if (v === 'band') showBand(sub as Parameters<typeof showBand>[0]);
  if (v === 'ik') showIk(sub as IkTab);
  if (v === 'overleg') await showTalk();
}

function drawWho() {
  const me = app.me;
  if (me) rememberAvatars([me]);
  $('who').innerHTML = me
    ? `<button id="whoBtn" aria-haspopup="menu" data-tip="Mijn profiel, instellingen en account" aria-label="Ik: ${esc(me.name)} (menu)"><span class="whot"><b>${esc(me.workspace.name)}</b><span>${esc(me.name)}</span></span>${avatar(me, 30)}</button>`
    : `<button id="whoBtn" aria-haspopup="menu" data-tip="Instellingen en account herstellen" aria-label="Niet aangemeld (menu)"><span class="whot"><span>Niet aangemeld</span></span><span class="av" aria-hidden="true" style="--s:30px;--av:#6b645c">${icon('user')}</span></button>`;
}

// ---------- links: /i/<token> (invite / device), /s/<token> (shared collectie), #ak2… (code) ----------
function banner(textHtml: string, buttons: [string, () => void][], input = false) {
  $('inbT').innerHTML = textHtml;
  $('inbName').hidden = !input;
  $('inbA').replaceChildren(...buttons.map(([l, f], i) => { const b = document.createElement('button'); b.textContent = l; if (i === 0) b.className = 'pri'; b.onclick = f; return b }));
  $('inbox').hidden = false;
  if (input) $('inbName').focus();
}
const closeBanner = () => { $('inbox').hidden = true };
function leave() { closeBanner(); history.replaceState(null, '', '/liedjes'); route() }

interface Pending { ticket: string; check: string; expires: number; device: boolean }
const waitingKey = 'akkoord.pending';
function welcome(me: Me) {
  app.me = me; emit('me'); leave();
  toast(`Welkom bij ${me.workspace.name}, ${me.name}!`, 6000, 'nod');
}

// Keep the random claim ticket out of the URL and scope it to this tab.
// The four digits on the screen only help people compare requests.
function waitForApproval(p: Pending) {
  history.replaceState(null, '', '/band');
  try { sessionStorage.setItem(waitingKey, JSON.stringify(p)) } catch { /* private tab */ }
  let stopped = false;
  function clear() {
    stopped = true;
    try { sessionStorage.removeItem(waitingKey) } catch { /* private tab */ }
  }
  const cancel = async () => {
    clear();
    await api('POST', '/api/claim', { ticket: p.ticket, cancel: true });
    leave();
  };
  const time = new Date(p.expires * 1000).toLocaleTimeString('nl-NL', {hour:'2-digit', minute:'2-digit'});
  const hint = p.device ? 'Bevestig op je ingelogde apparaat onder Account (je foto rechtsboven).' : 'Vraag een bandlid om dit nummer onder Band → Leden te bevestigen.';
  banner(`<strong class="plate">${esc(p.check)}</strong> · ${hint} Laat deze pagina open tot de bevestiging. Geldig tot ${time}.`,
    [['Annuleren', cancel]]);
  async function poll() {
    if (stopped) return;
    const r = await api<Me>('POST', '/api/claim', { ticket: p.ticket }, true);
    if (stopped) return;
    if (r.status === 202 || r.status === 0 || r.status >= 500 || r.status === 429) {
      window.setTimeout(poll, r.status === 202 ? 2200 : r.status === 429 ? 60000 : 6000);
      return;
    }
    clear();
    if (r.ok) welcome(r.j);
    else banner('De aanvraag is geweigerd, ingetrokken of verlopen.', [['Sluiten', leave]]);
  }
  poll();
}

const problem = (status: number) => status === 429 ? 'Te veel pogingen. Wacht een minuut en probeer opnieuw.'
  : !status || status >= 500 ? 'Geen verbinding. Probeer het zo opnieuw.' : 'De link is verlopen, ingetrokken of ongeldig.';

async function links(): Promise<boolean> {
  const p = location.pathname;
  let m: RegExpExecArray | null;
  if (p === '/band') {
    try {
      const pending = JSON.parse(sessionStorage.getItem(waitingKey) || 'null');
      if (pending?.ticket) { waitForApproval(pending); return true }
    } catch { /* storage disabled */ }
  }
  if ((m = /^\/(?:i\/((?:[\w-]+\/)?[\w-]+)|d\/([\w-]+))\/?$/.exec(p))) {
    const tok = m[1] || m[2], r = await api('GET', '/api/invites/' + tok);
    let sending = false;
    const join = async (name?: string, force = false) => {
      if (sending) return;
      sending = true;
      const j = await api('POST', '/api/join', { token: tok, name, force });
      sending = false;
      if (j.status === 409 && j.j?.name_taken) { // probably them, on a new device
        banner(`Ben jij ${esc(name)}? Log dan in via je andere apparaat (Account → Op ander apparaat inloggen).`,
          [['Toch als nieuw lid', () => join(name, true)], ['Niet nu', leave]]);
        return;
      }
      if (!j.ok) { banner(problem(j.status), [['Sluiten', leave]]); return }
      if (j.status === 202) waitForApproval({ ...j.j, device: !!r.j.device });
      else welcome(j.j);
    };
    if (!r.ok) banner(problem(r.status), [['Sluiten', leave]]);
    else if (r.j.device && r.j.approval) {
      banner('Dit apparaat koppelen? Je bevestigt straks een nummer op je ingelogde apparaat.',
        [['Koppelen', () => join()], ['Niet nu', leave]]);
    } else if (r.j.member) {
      const already = app.me && app.me.name === r.j.member && app.me.workspace.id === r.j.workspace.id;
      banner(already ? `Dit apparaat is al ingelogd als ${esc(r.j.member)}.` : `Log dit apparaat in als <b>${esc(r.j.member)}</b> (${esc(r.j.workspace.name)}).`,
        already ? [['Sluiten', leave]] : [['Inloggen', () => join()], ['Niet nu', leave]]);
    } else if (app.me && app.me.workspace.id === r.j.workspace.id) banner(`Je bent al lid van “${esc(r.j.workspace.name)}”.`, [['Sluiten', leave]]);
    else {
      const go = () => { const n = $<HTMLInputElement>('inbName').value.trim(); if (!n) { $('inbName').focus(); return } join(n) };
      $('inbName').onkeydown = e => { if (e.key === 'Enter') go() };
      banner(`Je bent uitgenodigd voor <b>${esc(r.j.workspace.name)}</b>. Hoe heet je?`, [[r.j.approval ? 'Toegang vragen' : 'Meedoen', go], ['Niet nu', leave]], true);
    }
    return true;
  }
  if ((m = /^\/ruimte\/([\w-]+)\/?$/.exec(p))) { await spaceInvite(m[1], banner, leave); return true }
  if ((m = /^\/s\/([\w-]+)$/.exec(p))) {
    const r = await api('GET', '/api/s/' + m[1]);
    if (r.ok && r.j.kind === 'voicing_sheet') offer(clean(r.j.sheet));
    else if (r.ok && r.j.kind === 'scat') showScat(r.j, leave);
    else banner(problem(r.status), [['Sluiten', leave]]);
    return true;
  }
  const h = decodeURIComponent(location.hash.slice(1));
  if (/^(ak2|AK1)/.test(h)) {
    try { offer(clean(await dec2(h))); return true } catch { /* not a code */ }
  }
  return false;
}
function offer(s: any) {
  banner(`Er is een collectie met je gedeeld: “${esc(s.name)}” (${s.chords.length} akkoorden).`, [
    ['Importeren', () => { addCollection(s); closeBanner(); history.replaceState(null, '', '/grepen'); route(); mascot('nod') }],
    ['Negeren', leave]]);
}

// ---------- start ----------
applyTheme();
initTips();
setNetHook(noteNet);
initOffline();
initLive();
initInk();
for (const l of document.querySelectorAll<HTMLElement>('.slist')) dragWidth(l, '--lw', 270, 180, 520, 'right', 'Sleep om de lijst breder of smaller te maken', l.parentElement!);
dragWidth($('insp'), '--iw', 400, 300, 760, 'left', 'Sleep om het paneel breder of smaller te maken');
fillIcons();
initSongs();
initSets();
initPlanner();
initPractice();
initRecordings();
initRehearsal();
initOverleg();
initTalk();
initSearch();
initPills();
initGrepen();
initBand();
initIk();
initPrefs();
on('me', drawWho);
on('profile', drawWho);
// Your picture in the header opens the Ik menu (click, right click or long press).
$('who').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('#whoBtn'); if (b) whoMenu(b) });
$('who').addEventListener('contextmenu', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('#whoBtn'); if (b) { e.preventDefault(); whoMenu(b, { x: e.clientX, y: e.clientY }) } });
document.addEventListener('click', e => {
  // Rail links and in-app links (/liedjes/3 from a setlist) stay in the app.
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-nav],a[href^="/liedjes"],a[href^="/setlijsten"],a[href^="/oefenen"],a[href^="/opnames"],a[href^="/planner"],a[href^="/repetitie"],a[href^="/overleg"],a[href^="/band"],a[href^="/ik"]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (location.pathname !== a.getAttribute('href')) history.pushState(null, '', a.getAttribute('href')!);
  route();
});
addEventListener('popstate', route);
$('inspX').onclick = closeInspector;
$('railMore').onclick = () => {
  const b = $('railMore'), rect = b.getBoundingClientRect();
  const links = [...document.querySelectorAll<HTMLAnchorElement>('nav.rail [data-nav]')].filter(a => !a.offsetWidth);
  ctxMenu(rect.left, rect.top, links.map(a => ({
    label: [a.querySelector('svg')?.nextSibling?.textContent, a.querySelector('span:not([hidden])')?.textContent].filter(Boolean).join(' ') || a.dataset.nav!, on: a.classList.contains('on'), run: () => a.click()
  })));
};
$('logo').addEventListener('click', () => mascot('nod'));
addEventListener('keydown', e => { if (!e.defaultPrevented && !document.querySelector('dialog[open]') && e.key === 'Escape' && $('stage').hidden && !$('insp').hidden) closeInspector() });

(async () => {
  const r = await api<Me>('GET', '/api/me');
  if (r.ok) app.me = r.j;
  drawWho();
  emit('me');
  if (!(await links())) await route();
  else { for (const el of Object.values(VIEWS)) $(el).classList.remove('active'); $('vSongs').classList.add('active'); await showSongs(null) }
  document.body.dataset.ready = '1';
})();
