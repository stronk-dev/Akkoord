// Akkoord app shell: rail, views, inspector, invite/share links.

import '../../brand/akkoord-mascot.js';
import { $, esc, api, app, emit, on, applyTheme, closeInspector, toast, mascot, type Me } from './core.ts';
import { initSongs, showSongs } from './songs.ts';
import { initGrepen, showGrepen, addCollection } from './grepen.ts';
import { initBand, showBand } from './band.ts';
import { clean, dec2 } from '../music/share.ts';

type View = 'liedjes' | 'grepen' | 'band';
const VIEWS: Record<View, string> = { liedjes: 'vSongs', grepen: 'vGrepen', band: 'vBand' };

async function route() {
  const p = location.pathname;
  let v: View = 'liedjes', id: number | null = null, m: RegExpExecArray | null;
  if ((m = /^\/(?:liedjes|songs)(?:\/(\d+))?\/?$/.exec(p))) id = m[1] ? +m[1] : null;
  else if (/^\/grepen\/?$/.test(p)) v = 'grepen';
  else if (/^\/band\/?$/.test(p)) v = 'band';
  if (/^\/songs/.test(p)) history.replaceState(null, '', p.replace(/^\/songs/, '/liedjes'));
  for (const [k, el] of Object.entries(VIEWS)) $(el).classList.toggle('active', k === v);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-nav]')) a.classList.toggle('on', a.dataset.nav === v);
  closeInspector();
  if (v === 'liedjes') await showSongs(id);
  if (v === 'grepen') { showGrepen(); document.title = 'Grepen · Akkoord' }
  if (v === 'band') { showBand(); document.title = 'Band · Akkoord' }
}

function drawWho() {
  $('who').innerHTML = app.me ? `<b>${esc(app.me.workspace.name)}</b><span>${esc(app.me.name)}</span>` : '<span>Niet aangemeld</span>';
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

async function links(): Promise<boolean> {
  const p = location.pathname;
  let m: RegExpExecArray | null;
  if ((m = /^\/i\/([\w-]+)$/.exec(p))) {
    const tok = m[1], r = await api('GET', '/api/invites/' + tok);
    const join = async (name?: string) => {
      const j = await api<Me>('POST', '/api/join', name ? { token: tok, name } : { token: tok });
      if (!j.ok) { banner('Deze link is verlopen of al gebruikt. Vraag een nieuwe.', [['Sluiten', leave]]); return }
      app.me = j.j; emit('me'); drawWho(); leave(); toast(`Welkom${name ? ' bij ' + j.j.workspace.name : ''}, ${j.j.name}!`, 6000, 'nod');
    };
    if (r.ok && r.j.member) {
      const already = app.me && app.me.name === r.j.member && app.me.workspace.id === r.j.workspace.id;
      banner(already ? `Dit apparaat is al ingelogd als ${esc(r.j.member)}.` : `Log dit apparaat in als <b>${esc(r.j.member)}</b> (${esc(r.j.workspace.name)}).`,
        already ? [['Sluiten', leave]] : [['Inloggen', () => join()], ['Niet nu', leave]]);
    } else if (r.ok && app.me && app.me.workspace.id === r.j.workspace.id) banner(`Je bent al lid van “${esc(r.j.workspace.name)}”.`, [['Sluiten', leave]]);
    else if (r.ok) {
      const go = () => { const n = $<HTMLInputElement>('inbName').value.trim(); if (!n) { $('inbName').focus(); return } join(n) };
      $('inbName').onkeydown = e => { if (e.key === 'Enter') go() };
      banner(`Je bent uitgenodigd voor <b>${esc(r.j.workspace.name)}</b>. Hoe heet je?`, [['Meedoen', go], ['Niet nu', leave]], true);
    } else banner('Deze uitnodiging is verlopen of ongeldig. Vraag een bandlid om een nieuwe.', [['Sluiten', leave]]);
    return true;
  }
  if ((m = /^\/s\/([\w-]+)$/.exec(p))) {
    const r = await api('GET', '/api/s/' + m[1]);
    if (r.ok && r.j.kind === 'voicing_sheet') offer(clean(r.j.sheet));
    else banner('Deze deellink werkt niet (meer).', [['Sluiten', leave]]);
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
initSongs();
initGrepen();
initBand();
on('me', drawWho);
document.addEventListener('click', e => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-nav]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (location.pathname !== a.getAttribute('href')) history.pushState(null, '', a.getAttribute('href')!);
  route();
});
addEventListener('popstate', route);
$('inspX').onclick = closeInspector;
$('logo').addEventListener('click', () => mascot('nod'));
addEventListener('keydown', e => { if (e.key === 'Escape' && $('stage').hidden && !$('insp').hidden) closeInspector() });

(async () => {
  const r = await api<Me>('GET', '/api/me');
  if (r.ok) app.me = r.j;
  drawWho();
  emit('me');
  if (!(await links())) await route();
  else { for (const el of Object.values(VIEWS)) $(el).classList.remove('active'); $('vSongs').classList.add('active'); await showSongs(null) }
  document.body.dataset.ready = '1';
})();
