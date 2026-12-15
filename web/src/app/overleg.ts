// Overleg: a thread per song (optionally per section), in the song's
// inspector. Unread threads get a dot in the songs list.

import { $, esc, api, app, toast, arm, inspector, on } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ago } from './quorum.ts';
import { overlegCss } from './talkcss.ts';
import { promote, type Note } from './repetitie.ts';
import { sectionNames } from './agenda.ts';

interface Talk { unread: number; comments: number }
interface SongDoc { id: number; title: string; status: string; body: string; rev: number }

let counts: Record<string, Talk> = {};
let songId: number | null = null; // the band song open in the songs view
let panel: { song: SongDoc; comments: Note[]; filter: string; editing: number; promoting: number } | null = null;
let pending = false; // a live update waits until nobody is typing
const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
const typing = (root: HTMLElement) => { const f = document.activeElement as HTMLInputElement | null; return !!f && root.contains(f) && f.matches('input,textarea,select') && !!f.value };

// ---------- counts: dots in the songs list, the "Overleg (n)" button ----------
async function refreshCounts() {
  if (!app.me) { counts = {}; return }
  const r = await api<Record<string, Talk>>('GET', '/api/comments/counts');
  if (!r.ok) return;
  counts = r.j;
  const list = document.getElementById('sList');
  if (list) talkDots(list);
  drawButton();
}
/** songs.ts hook: mark band songs with unread comments in the list. */
export function talkDots(list: HTMLElement) {
  for (const b of list.querySelectorAll<HTMLElement>('button[data-k^="b"]')) {
    const t = counts[b.dataset.k!.slice(1)], has = !!t?.unread;
    let d = b.querySelector<HTMLElement>('.udot');
    if (has && !d) { d = document.createElement('i'); d.className = 'udot'; b.append(d) }
    if (d && !has) d.remove();
    if (d) d.title = `${t.unread} nieuw${t.unread === 1 ? ' bericht' : 'e berichten'}`;
  }
}
/** songs.ts hook: which band song is open (null: none or a device-only song). */
export function talkSong(id: number | null) {
  songId = id;
  drawButton();
}
function drawButton() {
  const b = document.getElementById('sTalk');
  if (!b) return;
  b.hidden = !songId || !app.me;
  const t = songId ? counts[songId] : undefined, n = t?.comments ?? 0;
  b.innerHTML = `${icon('chat')}<span class="tkl"> Overleg</span>${n ? ` <span class="tkn">${n}</span>` : ''}`;
  b.classList.toggle('unread', !!t?.unread);
}

// ---------- the song panel ----------
async function loadPanel(id: number) {
  const [d, c] = await Promise.all([api<SongDoc>('GET', `/api/songs/${id}`), api<Note[]>('GET', `/api/comments?song=${id}&seen=1`)]);
  if (!d.ok || !c.ok) return false;
  const same = panel?.song.id === id ? panel : null;
  panel = { song: d.j, comments: c.j, filter: same?.filter ?? '', editing: same?.editing ?? 0, promoting: same?.promoting ?? 0 };
  if (counts[id]) counts[id].unread = 0;
  refreshCounts();
  return true;
}

function commentHtml(c: Note) {
  const mine = c.author === app.me?.id, pp = panel!;
  if (pp.editing === c.id) return `<li><form class="tkedit" data-c="${c.id}"><textarea name="t" rows="2" maxlength="2000" aria-label="Bericht">${esc(c.body)}</textarea><div class="row"><button class="sm pri">Opslaan</button><button type="button" class="sm" data-a="ccancel">Annuleren</button></div></form></li>`;
  const secs = sectionNames(pp.song.body);
  return `<li data-c="${c.id}">
    <div class="row"><b>${esc(c.author_name || '?')}</b><span class="small">${esc(ago(Date.now() - c.created_at))}${c.edited_at ? ', bewerkt' : ''}</span>
      ${c.section ? `<span class="rsec">${esc(c.section)}</span>` : ''}${c.event ? `<a class="small" href="/repetitie/${c.event}">repetitie ${esc(shortDay(c.event_day ?? ''))}</a>` : ''}</div>
    <div class="tkbody">${esc(c.body)}</div>
    <div class="row">${c.event ? (c.promoted ? `<span class="small rin">${icon('check')} in het liedje</span>` : pp.promoting === c.id
      ? `<span class="row rprom"><select aria-label="Sectie">${secs.map(s => `<option${s === c.section ? ' selected' : ''}>${esc(s)}</option>`).join('') || '<option value="">(geen secties)</option>'}</select><button class="sm pri" data-a="doprom">Invoegen</button><button class="sm" data-a="noprom">Annuleren</button></span>`
      : `<button class="sm" data-a="promote" data-tip="Zet deze notitie als '> notitie' in de tekst, bij de sectie die je kiest">Als notitie in het liedje</button>`) : ''}
      ${mine ? `<button class="sm" data-a="cedit">${icon('pencil')} Bewerken</button><button class="sm" data-a="cdel">Verwijderen</button>` : ''}</div>
  </li>`;
}

function drawPanel(force = false) {
  const b = document.getElementById('inspB');
  if (!panel || !b || !b.querySelector('.tk') && !force) return;
  if (!force && typing(b)) { pending = true; return }
  pending = false;
  const p = panel, secs = sectionNames(p.song.body);
  const used = [...new Set(p.comments.map(c => c.section).filter(Boolean))] as string[];
  const shown = p.comments.filter(c => !p.filter || c.section === p.filter);
  b.innerHTML = `<div class="tk">
    <h3>Gesprek</h3>
    ${used.length ? `<div class="chips">${['', ...used].map(s => `<button class="sm${p.filter === s ? ' on' : ''}" data-filter="${esc(s)}">${s ? esc(s) : 'Alles'}</button>`).join('')}</div>` : ''}
    <ul class="tkc">${shown.map(commentHtml).join('') || '<li class="small">Nog geen berichten. Begin het gesprek over dit nummer.</li>'}</ul>
    <form class="tkf"><textarea name="t" rows="2" maxlength="2000" placeholder="Schrijf iets over dit nummer…" aria-label="Bericht"></textarea>
      <div class="row"><select name="sec" aria-label="Over"><option value="">Hele liedje</option>${secs.map(s => `<option${s === p.filter ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select><span class="sp"></span><button class="pri">Plaatsen</button></div></form>
  </div>`;
}

export async function openTalk(id: number) {
  overlegCss();
  const b = inspector('Overleg', () => { panel = null });
  b.innerHTML = '<div class="tk"><p class="small">Laden…</p></div>';
  b.onchange = null; b.oninput = null;
  b.onclick = async e => {
    const t = e.target as HTMLElement, p = panel;
    if (!p) return;
    const f = t.closest<HTMLElement>('[data-filter]');
    if (f) { p.filter = f.dataset.filter!; drawPanel(true); return }
    const btn = t.closest<HTMLElement>('[data-a]'), c = p.comments.find(x => x.id === +(t.closest<HTMLElement>('[data-c]')?.dataset.c ?? 0));
    switch (btn?.dataset.a) {
      case 'cedit': if (c) { p.editing = c.id; drawPanel(true); b.querySelector<HTMLTextAreaElement>('.tkedit textarea')?.focus() } break;
      case 'ccancel': p.editing = 0; drawPanel(true); break;
      case 'cdel': if (c) arm(btn, 'Echt verwijderen?', async () => {
        const r = await api('DELETE', `/api/comments/${c.id}`);
        if (r.ok || r.status === 404) { p.comments = p.comments.filter(x => x.id !== c.id); drawPanel(true); refreshCounts() } else toast('Verwijderen lukte niet.');
      }); break;
      case 'promote': if (c) { p.promoting = c.id; drawPanel(true) } break;
      case 'noprom': p.promoting = 0; drawPanel(true); break;
      case 'doprom': if (c) {
        const sec = btn.closest('.rprom')?.querySelector('select')?.value ?? '';
        btn.setAttribute('disabled', '');
        if (await promote(c, sec)) await loadPanel(p.song.id);
        if (panel) { panel.promoting = 0; drawPanel(true) }
      } break;
    }
  };
  b.onsubmit = async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement, p = panel;
    if (!p) return;
    const t = (f.elements.namedItem('t') as HTMLTextAreaElement).value.trim();
    if (!t) return;
    if (f.classList.contains('tkf')) {
      const r = await api<Note>('POST', '/api/comments', { song: p.song.id, section: (f.elements.namedItem('sec') as HTMLSelectElement).value, text: t });
      if (!r.ok) { toast('Plaatsen lukte niet.', 5000, 'shake'); return }
      p.comments.push(r.j); (f.elements.namedItem('t') as HTMLTextAreaElement).value = ''; drawPanel(true); refreshCounts();
    }
    if (f.classList.contains('tkedit')) {
      const r = await api<Note>('PUT', `/api/comments/${f.dataset.c}`, { text: t });
      if (!r.ok) { toast('Opslaan lukte niet.'); return }
      const c = p.comments.find(x => x.id === r.j.id); if (c) Object.assign(c, r.j);
      p.editing = 0; drawPanel(true);
    }
  };
  b.onfocusout = () => setTimeout(() => { if (pending && panel && !typing(b)) drawPanel() }, 100);
  if (await loadPanel(id)) drawPanel(true);
  else b.innerHTML = '<p class="small">Laden lukte niet.</p>';
}

/** band.ts hook: the Overleg section of the Band page (filled by the threads list). */
export function bandTalk(el: HTMLElement) { el.replaceChildren() }

export function initOverleg() {
  const b = document.createElement('button');
  b.id = 'sTalk'; b.hidden = true;
  b.dataset.tip = 'Overleg over dit nummer: berichten van de band';
  b.onclick = () => { if (songId) openTalk(songId) };
  $('sInfo').before(b);
  overlegCss();
  onLive(async e => {
    if (e.type !== 'changed' || !['comments', 'agenda', 'songs'].includes(e.topic ?? '')) return;
    refreshCounts();
    if (panel && e.topic !== 'agenda' && document.querySelector('#inspB .tk')) { if (await loadPanel(panel.song.id)) drawPanel() }
  });
  on('me', () => { counts = {}; panel = null; refreshCounts() });
  setInterval(() => { if (!document.hidden) refreshCounts() }, 60000);
  addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounts() });
  refreshCounts();
}
export { refreshCounts as refreshTalk };
