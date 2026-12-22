// Band labels on songs (E87; UX §4 Liedjes, "Filters and labels"; DESIGN §4
// "Labels and filters"). The band's own words for a song (vloervuller,
// rustig, jaren 80): saved for the band at once, never in the song text, so
// no revision. Two surfaces: the labels of one song (row menu or Liedacties
// → Labels) and Labels beheren (from the filter panel): every label with its
// count, and per label a searchable checklist of all songs, a rename and
// "van alle liedjes halen". A label exists only on songs: one nobody uses
// is gone by itself (rule 7).

import { esc, api, formDialog } from './core.ts';
import { icon } from './icons.ts';
import { t as tr, tn } from './i18n.ts';
import { facets, foldTag, normTag, tagMatch } from './songfilter.ts';

export interface TagSong { id: number; title: string; artist: string; tags?: string[] }
interface Ctx { songs: () => TagSong[]; changed: () => void }

const STYLE = `
#tagDlg,#tagMgr{width:min(560px,100vw - 24px)}
.tgBody{display:grid;gap:12px;padding:4px 18px 18px}
.tgBody .tgLead{margin:0;color:var(--mut);font-size:13px;line-height:1.45}
.tgChips{display:flex;flex-wrap:wrap;gap:6px}
.tgChips button{min-height:36px;padding:0 12px;border-radius:999px;font-size:13.5px;gap:4px}
.tgChips button[aria-pressed=true]{background:color-mix(in srgb,var(--sup) 16%,var(--bg));border-color:var(--sup)}
.tgChips button .small{color:var(--mut)}
:is(#tagDlg,#tagMgr) .tgForm{display:flex;gap:8px;padding:0}.tgForm input{flex:1;min-width:0}
.tgStatus{margin:0;font-size:12.5px;color:var(--mut);min-height:1.2em}
.tgList{list-style:none;margin:0;padding:0;display:grid;border:1px solid var(--line);border-radius:12px;background:var(--bg);max-height:min(52vh,420px);overflow:auto}
.tgList li+li{border-top:1px solid var(--line)}
.tgList li[hidden]{display:none}
.tgList label,.tgList button{display:flex;gap:10px;align-items:center;width:100%;padding:8px 12px;min-height:44px;font-size:14px;cursor:pointer;border:0;border-radius:0;background:none;text-align:left;justify-content:flex-start}
.tgList .t{flex:1;min-width:0;display:grid;line-height:1.3}.tgList .t b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tgList .t span{font-size:12.5px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tgRow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.tgRow h3{margin:0;font-size:16px;flex:1}
.tgDanger{color:var(--danger,#b42318)}`;
const css = () => { if (!document.getElementById('tgCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'tgCss', textContent: STYLE })) };

function errText(status: number) { return tr(status === 400 ? 'songtags.invalid' : 'songtags.failed') }

/** The labels of one song: toggle the band's labels, type a new one. */
export function openSongTags(id: number, ctx: Ctx) {
  css();
  document.getElementById('tagDlg')?.remove();
  const song = ctx.songs().find(s => s.id === id);
  if (!song) return;
  const { dialog: d, show } = formDialog('panel');
  d.id = 'tagDlg';
  d.innerHTML = `<h2>${esc(tr('songtags.title', { title: song.title || tr('songs.untitled') }))}</h2>
    <div class="tgBody"><p class="tgLead">${tr('songtags.lead')}</p>
    <div class="tgChips" id="tagChips"></div>
    <form class="tgForm" id="tagForm"><input id="tagNew" maxlength="30" autocomplete="off" placeholder="${esc(tr('songtags.new'))}" aria-label="${esc(tr('songtags.new'))}"><button class="sm">${icon('plus')} ${tr('songtags.add')}</button></form>
    <p class="tgStatus" id="tagSaved" role="status" aria-live="polite"></p></div>`;
  document.body.append(d);
  show({ dirty: () => false });
  d.addEventListener('close', () => d.remove());
  let mine = [...(song.tags ?? [])];
  const draw = () => {
    const all = facets(ctx.songs()).tags.map(([g]) => g);
    for (const t of mine) if (!all.some(g => tagMatch(g, t))) all.push(t);
    all.sort((a, b) => foldTag(a).localeCompare(foldTag(b)));
    d.querySelector('#tagChips')!.innerHTML = all.map(g => `<button type="button" data-tg="${esc(g)}" aria-pressed="${mine.some(t => tagMatch(t, g))}">${mine.some(t => tagMatch(t, g)) ? icon('check') : ''}${esc(g)}</button>`).join('');
  };
  draw();
  const status = d.querySelector<HTMLElement>('#tagSaved')!;
  const put = async (next: string[]) => {
    status.textContent = '…';
    const r = await api<{ tags: string[] }>('PUT', `/api/songs/${id}/tags`, { tags: next });
    if (!r.ok) { status.textContent = errText(r.status); return false }
    mine = r.j.tags;
    const s = ctx.songs().find(x => x.id === id);
    if (s) s.tags = [...mine];
    status.textContent = tr('songtags.saved');
    draw(); ctx.changed();
    return true;
  };
  d.querySelector('#tagChips')!.addEventListener('click', e => {
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-tg]')?.dataset.tg;
    if (!g) return;
    void put(mine.some(t => tagMatch(t, g)) ? mine.filter(t => !tagMatch(t, g)) : [...mine, g]).then(ok => { if (ok) d.querySelector<HTMLElement>(`[data-tg="${CSS.escape(g)}"]`)?.focus() });
  });
  d.querySelector<HTMLFormElement>('#tagForm')!.addEventListener('submit', e => {
    e.preventDefault();
    const inp = d.querySelector<HTMLInputElement>('#tagNew')!, t = normTag(inp.value);
    if (!t) return;
    // A label the band already has keeps the band's spelling (the server does the same).
    const known = facets(ctx.songs()).tags.find(([g]) => tagMatch(g, t))?.[0] ?? t;
    void put(mine.some(x => tagMatch(x, t)) ? mine : [...mine, known]).then(ok => { if (ok) { inp.value = ''; inp.focus() } });
  });
  requestAnimationFrame(() => d.querySelector<HTMLElement>('#tagNew')?.focus());
}

/** Labels beheren: every label with its count; per label, tick songs, rename or take it off every song. */
export function openTagManager(ctx: Ctx) {
  css();
  document.getElementById('tagMgr')?.remove();
  const { dialog: d, show } = formDialog('panel');
  d.id = 'tagMgr';
  d.innerHTML = `<h2>${tr('songfilter.manage')}</h2><div class="tgBody" id="tagMgrBody"></div>`;
  document.body.append(d);
  show({ dirty: () => false });
  d.addEventListener('close', () => d.remove());
  const body = d.querySelector<HTMLElement>('#tagMgrBody')!;
  let label = '', confirmDelete = false, renaming = false, query = '';

  function list() {
    label = ''; renaming = false; confirmDelete = false;
    const tags = facets(ctx.songs()).tags;
    body.innerHTML = `<p class="tgLead">${tr('songtags.manageLead')}</p>
      <form class="tgForm" id="tagMgrForm"><input id="tagMgrNew" maxlength="30" autocomplete="off" placeholder="${esc(tr('songtags.new'))}" aria-label="${esc(tr('songtags.new'))}"><button class="sm">${icon('plus')} ${tr('songtags.add')}</button></form>
      ${tags.length ? `<ul class="tgList">${tags.map(([g, n]) => `<li><button type="button" data-tm="${esc(g)}"><span class="t"><b>${esc(g)}</b><span>${tn('songtags.songs', n)}</span></span>${icon('right')}</button></li>`).join('')}</ul>` : `<p class="tgLead">${tr('songfilter.noLabels')}</p>`}
      <p class="tgStatus" id="tagMgrStatus" role="status" aria-live="polite"></p>`;
  }
  function one(g: string) {
    label = g;
    const songs = ctx.songs();
    const on = (s: TagSong) => (s.tags ?? []).some(t => tagMatch(t, label));
    const sorted = [...songs].sort((a, b) => Number(on(b)) - Number(on(a)) || (a.title || '').localeCompare(b.title || ''));
    const n = songs.filter(on).length;
    body.innerHTML = `<div class="tgRow"><button type="button" class="sm" data-ta="back">${icon('left')} ${tr('songtags.back')}</button></div>
      <div class="tgRow"><h3>${esc(label)}</h3><span class="small" id="tagMgrCount">${tr('songtags.ticked', { n })}</span></div>
      ${renaming
        ? `<form class="tgForm" id="tagRenameForm"><input id="tagRename" maxlength="30" autocomplete="off" value="${esc(label)}" aria-label="${esc(tr('songtags.renameTo'))}"><button class="sm">${tr('songtags.rename')}</button></form>`
        : `<div class="tgRow"><button type="button" class="sm" data-ta="rename">${icon('pencil')} ${tr('songtags.rename')}</button>${n ? `<button type="button" class="sm tgDanger" data-ta="delete">${icon('x')} ${confirmDelete ? tr('songtags.deleteConfirm', { n }) : tr('songtags.delete')}</button>` : ''}</div>`}
      <input id="tagFind" type="search" autocomplete="off" placeholder="${esc(tr('songtags.find'))}" aria-label="${esc(tr('songtags.find'))}" value="${esc(query)}">
      <ul class="tgList">${sorted.map(s => `<li data-id="${s.id}"><label><input type="checkbox"${on(s) ? ' checked' : ''}><span class="t"><b>${esc(s.title || tr('songs.untitled'))}</b><span>${esc(s.artist || '')}</span></span></label></li>`).join('')}</ul>
      <p class="tgStatus" id="tagMgrStatus" role="status" aria-live="polite"></p>`;
    filter();
    if (renaming) requestAnimationFrame(() => { const i = body.querySelector<HTMLInputElement>('#tagRename'); i?.focus(); i?.select() });
  }
  function filter() {
    const q = query.trim().toLowerCase();
    for (const li of body.querySelectorAll<HTMLElement>('.tgList li[data-id]')) li.hidden = !!q && !li.textContent!.toLowerCase().includes(q);
  }
  const say = (t: string) => { const s = body.querySelector('#tagMgrStatus'); if (s) s.textContent = t };
  list();

  body.addEventListener('input', e => { if ((e.target as HTMLElement).id === 'tagFind') { query = (e.target as HTMLInputElement).value; filter() } });
  body.addEventListener('change', async e => {
    const box = e.target as HTMLInputElement, li = box.closest<HTMLElement>('li[data-id]');
    if (!li || box.type !== 'checkbox' || !label) return;
    const id = +li.dataset.id!, add = box.checked;
    const r = await api('POST', '/api/songs/tags', { tag: label, add: add ? [id] : [], remove: add ? [] : [id] });
    if (!r.ok) { box.checked = !add; say(errText(r.status)); return }
    const s = ctx.songs().find(x => x.id === id);
    if (s) s.tags = add ? [...(s.tags ?? []).filter(t => !tagMatch(t, label)), label] : (s.tags ?? []).filter(t => !tagMatch(t, label));
    const n = ctx.songs().filter(x => (x.tags ?? []).some(t => tagMatch(t, label))).length;
    const c = body.querySelector('#tagMgrCount'); if (c) c.textContent = tr('songtags.ticked', { n });
    say(tr('songtags.saved'));
    ctx.changed();
  });
  body.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    if (form.id === 'tagMgrForm') {
      const t = normTag(body.querySelector<HTMLInputElement>('#tagMgrNew')!.value);
      if (!t) return;
      if ([...t].length > 30) { say(tr('songtags.invalid')); return }
      query = '';
      one(facets(ctx.songs()).tags.find(([g]) => tagMatch(g, t))?.[0] ?? t);
      requestAnimationFrame(() => body.querySelector<HTMLElement>('#tagFind')?.focus());
    } else if (form.id === 'tagRenameForm') {
      const to = normTag(body.querySelector<HTMLInputElement>('#tagRename')!.value);
      if (!to || to === label) { renaming = false; one(label); return }
      const r = await api<{ songs: number }>('POST', '/api/songs/tags/rename', { from: label, to });
      if (!r.ok) { say(errText(r.status)); return }
      const known = facets(ctx.songs()).tags.find(([g]) => tagMatch(g, to) && !tagMatch(g, label))?.[0] ?? to;
      for (const s of ctx.songs()) if ((s.tags ?? []).some(t => tagMatch(t, label))) s.tags = [...(s.tags ?? []).filter(t => !tagMatch(t, label) && !tagMatch(t, known)), known];
      renaming = false; one(known); say(tr('songtags.renamed')); ctx.changed();
    }
  });
  body.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.tm) { query = ''; one(b.dataset.tm); return }
    const a = b.dataset.ta;
    if (a === 'back') { list(); return }
    if (a === 'rename') { renaming = true; one(label); return }
    if (a === 'delete') {
      if (!confirmDelete) { confirmDelete = true; one(label); return }
      const r = await api('POST', '/api/songs/tags/rename', { from: label, to: '' });
      if (!r.ok) { say(errText(r.status)); return }
      for (const s of ctx.songs()) s.tags = (s.tags ?? []).filter(t => !tagMatch(t, label));
      ctx.changed(); list(); say(tr('songtags.deleted'));
    }
  });
}
