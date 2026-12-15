// Overleg: a thread per song (optionally per section) and polls ("Dit nummer
// naar Oefenen?", "Welke take?"), in the song's inspector and, for all open
// polls, on the Band page. One vote per member; a poll closes at its quorum
// (meerderheid / iedereen), at its deadline or by hand. A winning status
// option moves the song in the funnel (PATCH, and the text's Status: line in
// step as a normal revision). Unread threads get a dot in the songs list.

import { $, esc, api, app, toast, arm, inspector, on } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ago, isoLocal } from './quorum.ts';
import { STATUSES, statusFromText } from './songs.ts';
import { overlegCss } from './talkcss.ts';
import { promote, type Note } from './repetitie.ts';
import { type Poll, type PollOption, tally, votesNeeded, quorumLabel, statusResult, statusPoll, optionsFrom, sectionNames } from './agenda.ts';

interface Talk { unread: number; comments: number; polls: number }
interface SongDoc { id: number; title: string; status: string; body: string; rev: number }
type Where = 'panel' | 'band';
interface Form { where: Where; mode: 'next' | 'status' | 'vrij'; quorum: 'meerderheid' | 'iedereen' }

let counts: Record<string, Talk> = {};
let songId: number | null = null; // the band song open in the songs view
let panel: { song: SongDoc; comments: Note[]; polls: Poll[]; filter: string; editing: number; promoting: number } | null = null;
let bandPolls: Poll[] = [];
let form: Form | null = null;
let pending = false; // a live update waits until nobody is typing
const applying = new Set<number>();
const statusLabel = (s: string) => STATUSES.find(x => x[0] === s)?.[1] ?? s;
const fmtWhen = (sec: number) => new Date(sec * 1000).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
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
    const t = counts[b.dataset.k!.slice(1)], has = !!t?.unread || !!t?.polls;
    let d = b.querySelector<HTMLElement>('.udot');
    if (has && !d) { d = document.createElement('i'); d.className = 'udot'; b.append(d) }
    if (d && !has) d.remove();
    if (d) d.title = [t.unread ? `${t.unread} nieuw${t.unread === 1 ? ' bericht' : 'e berichten'}` : '', t.polls ? `${t.polls} open stemming${t.polls === 1 ? '' : 'en'}` : ''].filter(Boolean).join(', ');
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
  const t = songId ? counts[songId] : undefined, n = (t?.comments ?? 0) + (t?.polls ?? 0);
  b.innerHTML = `${icon('chat')}<span class="tkl"> Overleg</span>${n ? ` <span class="tkn">${n}</span>` : ''}`;
  b.classList.toggle('unread', !!t?.unread);
}

// ---------- polls (shared by the song panel and the Band page) ----------
function pollHtml(p: Poll, withSong: boolean) {
  const c = tally(p), me = app.me?.id, mine = p.votes.find(v => v.member === me)?.choice;
  const closed = !!p.closed_at, st = statusResult(p);
  const why = { quorum: 'quorum bereikt', deadline: 'deadline verstreken', hand: 'met de hand gesloten' }[p.closed_by ?? 'hand'];
  const voters = p.options.map((o, i) => p.votes.filter(v => v.choice === i).map(v => v.name));
  return `<div class="tkp${closed ? ' closed' : ''}" data-poll="${p.id}">
    <div class="tkq">${icon('flag')} <b>${esc(p.question)}</b>${withSong && p.song ? ` <a href="/liedjes/${p.song}">${esc(p.song_title || 'liedje')}</a>` : ''}</div>
    <div class="tkopts">${p.options.map((o, i) => `<button class="${mine === i ? 'on' : ''}${closed && p.result === i ? ' win' : ''}" data-vote="${i}" ${closed ? 'disabled' : ''} aria-pressed="${mine === i}"
      ${voters[i].length ? `data-tip="${esc(voters[i].join(', '))}"` : ''}>${esc(o.label)}${o.status ? ` <span class="small">(${esc(statusLabel(o.status))})</span>` : ''} <span class="cnt">${c[i]}</span></button>`).join('')}</div>
    ${closed ? `<p class="tkres">${p.result != null ? `${icon('check')} Besluit: <b>${esc(p.options[p.result].label)}</b>` : 'Geen winnaar (gelijk of geen stemmen)'} <span class="small">· ${why}, ${esc(fmtWhen(p.closed_at!))}${st ? (p.applied_at ? ` · status is nu ${esc(statusLabel(st))}` : ' · status wordt aangepast…') : ''}</span></p>`
      : `<p class="small">${p.votes.length} van ${p.members} gestemd · ${esc(quorumLabel(p))}${votesNeeded(p) ? ` · nog ${votesNeeded(p)} stem${votesNeeded(p) === 1 ? '' : 'men'} nodig` : ''}${p.deadline ? ` · sluit ${esc(fmtWhen(p.deadline))}` : ''}${mine === undefined ? ' · <b>jij hebt nog niet gestemd</b>' : ''}</p>`}
    <div class="row"><span class="small">door ${esc(p.creator || '?')}</span><span class="sp"></span>
      ${closed ? '' : `<button class="sm" data-a="pclose" data-tip="Nu sluiten; de optie met de meeste stemmen wint">Sluiten</button>`}
      ${p.created_by === me ? `<button class="sm" data-a="pdel">Verwijderen</button>` : ''}</div>
  </div>`;
}

function formHtml(f: Form, song: SongDoc | null) {
  const next = song ? statusPoll(song.status, STATUSES) : null;
  const modes: [Form['mode'], string][] = song ? [...(next ? [['next', `Naar ${statusLabel(next.options[0].status!)}?`] as [Form['mode'], string]] : []), ['status', 'Welke status?'], ['vrij', 'Zelf kiezen']] : [['vrij', 'Vraag met opties']];
  const opts = f.mode === 'next' && next ? next.options : f.mode === 'status' ? STATUSES.map(([k, l]) => ({ label: l, status: k })) : null;
  const q = f.mode === 'next' && next ? next.question : f.mode === 'status' ? 'In welke status hoort dit nummer?' : '';
  return `<form class="tkform" data-where="${f.where}">
    ${modes.length > 1 ? `<div class="seg" role="group" aria-label="Soort stemming">${modes.map(([k, l]) => `<button type="button" data-mode="${k}" class="${f.mode === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>` : ''}
    <input name="q" maxlength="200" required placeholder="Vraag, bv. Welke take?" value="${esc(q)}" aria-label="Vraag">
    ${opts ? `<p class="small">Opties: ${opts.map(o => esc(o.label)).join(' · ')}${f.mode !== 'vrij' ? '. Wint een status, dan gaat het liedje daarheen.' : ''}</p>`
      : `<textarea name="opts" rows="3" required placeholder="Eén optie per regel (2 tot 8), bv.&#10;Take 1&#10;Take 2" aria-label="Opties"></textarea>`}
    <div class="row"><span class="small">Klaar bij</span><div class="seg" role="group" aria-label="Quorum">${(['meerderheid', 'iedereen'] as const).map(k => `<button type="button" data-quorum="${k}" class="${f.quorum === k ? 'on' : ''}"
      data-tip="${k === 'meerderheid' ? 'Sluit zodra één optie meer dan de helft van de leden heeft' : 'Sluit zodra iedereen gestemd heeft'}">${k === 'meerderheid' ? 'Meerderheid' : 'Iedereen'}</button>`).join('')}</div>
      <label class="small">Uiterlijk <input type="datetime-local" name="dl" min="${isoLocal(new Date())}T00:00" aria-label="Deadline (optioneel)"></label></div>
    <div class="row"><button class="pri">Stemming starten</button><button type="button" data-a="pcancel">Annuleren</button></div>
  </form>`;
}

async function createPoll(f: HTMLFormElement, song: SongDoc | null) {
  if (!form) return false;
  const q = (f.elements.namedItem('q') as HTMLInputElement).value.trim();
  let options: PollOption[];
  const next = song ? statusPoll(song.status, STATUSES) : null;
  if (form.mode === 'next' && next) options = next.options;
  else if (form.mode === 'status') options = STATUSES.map(([k, l]) => ({ label: l, status: k }));
  else options = optionsFrom((f.elements.namedItem('opts') as HTMLTextAreaElement).value);
  if (options.length < 2) { toast('Geef minstens twee opties.'); return false }
  const dl = (f.elements.namedItem('dl') as HTMLInputElement).value;
  const r = await api<Poll>('POST', '/api/polls', { song: song?.id ?? 0, question: q, options, quorum: form.quorum, deadline: dl ? Math.round(new Date(dl).getTime() / 1000) : 0 });
  if (!r.ok) { toast('Stemming starten lukte niet.', 5000, 'shake'); return false }
  form = null;
  toast('Stemming gestart. Iedereen kan nu stemmen.', 5000, 'nod');
  return true;
}

/** A closed poll whose winner is a status: move the song there (once, by whoever sees it first). */
async function applyResult(p: Poll) {
  const st = statusResult(p);
  if (!st || p.applied_at || applying.has(p.id) || !p.song) return;
  applying.add(p.id);
  try {
    const r = await api<SongDoc>('PATCH', `/api/songs/${p.song}`, { status: st });
    if (!r.ok) return;
    await syncStatusLine(p.song, st);
    const a = await api<Poll>('POST', `/api/polls/${p.id}/applied`);
    if (a.ok) toast(`Besloten: ${p.song_title || 'het liedje'} gaat naar ${statusLabel(st)}.`, 6000, 'nod');
    if (a.j?.id) Object.assign(p, a.j);
  } finally { applying.delete(p.id) }
}
/** Keep a "Status:" line in the song text in step, as a normal revision on its base. */
async function syncStatusLine(id: number, st: string) {
  for (let i = 0; i < 2; i++) {
    const d = await api<SongDoc>('GET', `/api/songs/${id}`);
    if (!d.ok) return;
    const m = /^(\s*(?:status|stand)\s*:\s*)(.*)$/im.exec(d.j.body);
    if (!m || statusFromText(m[2]) === st) return;
    const at = m.index + m[1].length;
    const body = d.j.body.slice(0, at) + statusLabel(st) + d.j.body.slice(at + m[2].length);
    const s = await api('PUT', `/api/songs/${id}`, { body, base: d.j.rev });
    if (s.status !== 409) return;
  }
}

/** Clicks shared by both places that show polls. */
async function pollClick(t: HTMLElement, list: Poll[], redraw: () => void, reload: () => Promise<void>, song: SongDoc | null, where: Where): Promise<boolean> {
  const mode = t.closest<HTMLElement>('[data-mode]'), quorum = t.closest<HTMLElement>('[data-quorum]');
  if (form && (mode || quorum)) {
    if (mode) form.mode = mode.dataset.mode as Form['mode'];
    if (quorum) form.quorum = quorum.dataset.quorum as Form['quorum'];
    redraw(); return true;
  }
  const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
  if (a === 'newpoll') { const next = song && statusPoll(song.status, STATUSES); form = { where, mode: song ? (next ? 'next' : 'status') : 'vrij', quorum: 'meerderheid' }; redraw(); document.querySelector<HTMLInputElement>('.tkform [name=opts],.tkform [name=q]')?.focus(); return true }
  if (a === 'pcancel') { form = null; redraw(); return true }
  const card = t.closest<HTMLElement>('[data-poll]');
  const p = card && list.find(x => x.id === +card.dataset.poll!);
  if (!p) return false;
  const v = t.closest<HTMLElement>('[data-vote]');
  if (v) {
    const r = await api<Poll>('POST', `/api/polls/${p.id}/vote`, { choice: +v.dataset.vote! });
    if (r.ok || r.status === 409) { Object.assign(p, r.ok ? r.j : r.j.current); redraw(); if (p.closed_at) { if (r.ok) toast(`Stemming gesloten: ${p.result != null ? p.options[p.result].label : 'geen winnaar'}.`, 6000, 'nod'); await applyResult(p); redraw() } }
    else toast('Stemmen lukte niet.', 5000, 'shake');
    return true;
  }
  if (a === 'pclose') { arm(t.closest('button')!, 'Echt sluiten?', async () => { const r = await api<Poll>('POST', `/api/polls/${p.id}/close`); if (r.ok) { Object.assign(p, r.j); await applyResult(p); redraw() } }); return true }
  if (a === 'pdel') { arm(t.closest('button')!, 'Echt verwijderen?', async () => { const r = await api('DELETE', `/api/polls/${p.id}`); if (r.ok) await reload(); else toast('Verwijderen lukte niet.') }); return true }
  return false;
}

// ---------- the song panel ----------
async function loadPanel(id: number) {
  const [d, c, p] = await Promise.all([
    api<SongDoc>('GET', `/api/songs/${id}`), api<Note[]>('GET', `/api/comments?song=${id}&seen=1`), api<Poll[]>('GET', `/api/polls?song=${id}`)]);
  if (!d.ok || !c.ok || !p.ok) return false;
  const same = panel?.song.id === id ? panel : null;
  panel = { song: d.j, comments: c.j, polls: p.j, filter: same?.filter ?? '', editing: same?.editing ?? 0, promoting: same?.promoting ?? 0 };
  if (counts[id]) counts[id].unread = 0;
  refreshCounts();
  for (const q of p.j) if (statusResult(q) && !q.applied_at) applyResult(q).then(drawPanel);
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
  const open = p.polls.filter(x => !x.closed_at), closed = p.polls.filter(x => x.closed_at);
  b.innerHTML = `<div class="tk">
    <h3>Stemmingen</h3>
    ${open.map(x => pollHtml(x, false)).join('') || '<p class="small">Geen open stemmingen.</p>'}
    ${form?.where === 'panel' ? formHtml(form, p.song) : `<button class="sm" data-a="newpoll" data-tip="Laat de band beslissen, bv. of dit nummer naar Oefenen gaat">${icon('plus')} Stemming</button>`}
    ${closed.length ? `<details class="tkdone"><summary>Besluiten (${closed.length})</summary>${closed.map(x => pollHtml(x, false)).join('')}</details>` : ''}
    <h3>Gesprek</h3>
    ${used.length ? `<div class="chips">${['', ...used].map(s => `<button class="sm${p.filter === s ? ' on' : ''}" data-filter="${esc(s)}">${s ? esc(s) : 'Alles'}</button>`).join('')}</div>` : ''}
    <ul class="tkc">${shown.map(commentHtml).join('') || '<li class="small">Nog geen berichten. Begin het gesprek over dit nummer.</li>'}</ul>
    <form class="tkf"><textarea name="t" rows="2" maxlength="2000" placeholder="Schrijf iets over dit nummer…" aria-label="Bericht"></textarea>
      <div class="row"><select name="sec" aria-label="Over"><option value="">Hele liedje</option>${secs.map(s => `<option${s === p.filter ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select><span class="sp"></span><button class="pri">Plaatsen</button></div></form>
  </div>`;
}

export async function openTalk(id: number) {
  overlegCss();
  if (panel?.song.id !== id) form = null;
  const b = inspector('Overleg', () => { panel = null; if (form?.where === 'panel') form = null });
  b.innerHTML = '<div class="tk"><p class="small">Laden…</p></div>';
  b.onchange = null; b.oninput = null;
  b.onclick = async e => {
    const t = e.target as HTMLElement, p = panel;
    if (!p) return;
    if (await pollClick(t, p.polls, () => drawPanel(true), async () => { await loadPanel(p.song.id); drawPanel(true) }, p.song, 'panel')) return;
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
    if (f.classList.contains('tkform')) { if (await createPoll(f, p.song)) { await loadPanel(p.song.id); drawPanel(true) } return }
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

// ---------- the Band page: all open polls, recent decisions, standalone polls ----------
let bandEl: HTMLElement | null = null;
export async function bandTalk(el: HTMLElement) {
  overlegCss();
  bandEl = el;
  const r = await api<Poll[]>('GET', '/api/polls');
  if (!r.ok || bandEl !== el) return;
  bandPolls = r.j;
  for (const q of bandPolls) if (statusResult(q) && !q.applied_at) applyResult(q).then(() => drawBand());
  if (!el.onclick) {
    el.onclick = e => pollClick(e.target as HTMLElement, bandPolls, () => drawBand(true), async () => { if (bandEl) await bandTalk(bandEl) }, null, 'band');
    el.onsubmit = async e => { e.preventDefault(); if (await createPoll(e.target as HTMLFormElement, null) && bandEl) await bandTalk(bandEl) };
  }
  drawBand(true);
}
function drawBand(force = false) {
  const el = bandEl;
  if (!el?.isConnected) return;
  if (!force && typing(el)) return;
  const open = bandPolls.filter(p => !p.closed_at), closed = bandPolls.filter(p => p.closed_at).slice(0, 5);
  el.innerHTML = `<h3>Overleg</h3>
    <p class="small">Open stemmingen van de band. Stemmen over een liedje kan ook bij het liedje zelf (Overleg).</p>
    <div class="tk">${open.map(p => pollHtml(p, true)).join('') || '<p class="small">Geen open stemmingen.</p>'}
    ${form?.where === 'band' ? formHtml(form, null) : `<button class="sm" data-a="newpoll">${icon('plus')} Stemming</button>`}
    ${closed.length ? `<details class="tkdone"><summary>Laatste besluiten</summary>${closed.map(p => pollHtml(p, true)).join('')}</details>` : ''}</div>`;
}

export function initOverleg() {
  const b = document.createElement('button');
  b.id = 'sTalk'; b.hidden = true;
  b.dataset.tip = 'Overleg over dit nummer: berichten, stemmingen en besluiten van de band';
  b.onclick = () => { if (songId) openTalk(songId) };
  $('sInfo').before(b);
  overlegCss();
  onLive(async e => {
    if (e.type !== 'changed' || !['comments', 'polls', 'agenda', 'songs'].includes(e.topic ?? '')) return;
    refreshCounts();
    if (panel && e.topic !== 'agenda' && document.querySelector('#inspB .tk')) { if (await loadPanel(panel.song.id)) drawPanel() }
    if (bandEl?.isConnected && e.topic === 'polls') {
      const r = await api<Poll[]>('GET', '/api/polls');
      if (r.ok) { bandPolls = r.j; drawBand() }
    }
  });
  on('me', () => { counts = {}; panel = null; refreshCounts() });
  setInterval(() => { if (!document.hidden) refreshCounts() }, 60000);
  addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounts() });
  refreshCounts();
}
export { refreshCounts as refreshTalk };
