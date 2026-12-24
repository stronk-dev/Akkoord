// Ik → Eigen aantekeningen (/ik/aantekeningen, E93, leader 22 Dec, C21):
// the own kanttekeningen and private pen a former membership handed to the
// person (DESIGN §4d "When a membership ends"). By band, newest first; per
// song its title, the section and which time it comes, and the note; the pen
// as a count (strokes without the chart mean nothing; the export has them
// whole). Never a line of the song (rule 1): the server sends titles and
// section names only. Delete one item or a whole band, save as plain text
// (made here, from the same list), and put them back on the charts as own
// private notes while the person plays in that band again. Nothing is told
// to the band. Reached from Ik → Overzicht and from the Afscheid page; no
// tab of its own (like Mijn opnames).
import { api, app, arm, esc, toast } from './core.ts';
import { t, tn } from './i18n.ts';
import { icon } from './icons.ts';

import { bySong, whereOf, asText, leftDay, type Kept } from './iknotespure.ts';

const CSS = `
#ikNotes{display:grid;gap:14px;max-width:760px}
#ikNotes h2{margin:0}
#ikNotes .kn{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:grid;gap:8px}
#ikNotes .kn h3{margin:0;font-size:18px}
#ikNotes .knacts{display:flex;flex-wrap:wrap;gap:8px}
#ikNotes .knsong h4{margin:6px 0 2px;font-size:15px}
#ikNotes .knsong ul{list-style:none;margin:0;padding:0}
#ikNotes .knsong li{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:6px 0;border-top:1px solid var(--line);min-height:44px;overflow-wrap:anywhere}
#ikNotes .knsong li:first-child{border-top:0}
#ikNotes .knwhere{color:var(--muted);font-size:13px;display:block}
#ikNotes .knsong li button{flex:none;min-height:40px}
`;
let styled = false, turn = 0;

/** Draw the pane into root. */
export async function showKeptNotes(root: HTMLElement) {
  if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }
  const mine = ++turn, head = `<h2>${esc(t('keptNotes.title'))}</h2><p class="small">${esc(t('keptNotes.intro'))}</p>`;
  if (!root.firstChild) root.innerHTML = head + `<p class="small" role="status">${esc(t('common.loading'))}</p>`;
  const r = await api<Kept[]>('GET', '/api/me/aantekeningen', undefined, true);
  if (mine !== turn || root.hidden) return;
  if (!r.ok) {
    root.innerHTML = head + `<p class="small" role="alert">${esc(t('keptNotes.unavailable'))}</p><button type="button" class="sm" data-kn-retry>${esc(t('keptNotes.retry'))}</button>`;
    root.querySelector<HTMLButtonElement>('[data-kn-retry]')!.onclick = () => void showKeptNotes(root);
    return;
  }
  const all = r.j;
  root.innerHTML = head + (all.length ? all.map(k => `<section class="kn" data-kept="${k.id}">
    <div><h3>${esc(k.band)}</h3><small>${esc(t('keptNotes.left', { day: leftDay(k) }))}</small></div>
    ${k.back ? `<p class="small">${esc(t('keptNotes.backHint', { band: k.band }))}</p>` : ''}
    ${bySong(k).map(s => `<div class="knsong"><h4>${esc(s.title)}</h4><ul>
      ${s.notes.map(([n, i]) => `<li data-kn-item="note" data-i="${i}" data-at="${n.updated_at}"><span><span class="knwhere">${esc(whereOf(n))}</span>${esc(n.text)}</span>
        <button type="button" class="sm" data-kn-drop aria-label="${esc(t('keptNotes.drop') + ': ' + n.text)}">${esc(t('keptNotes.drop'))}</button></li>`).join('')}
      ${s.ink.map(([l, i]) => `<li data-kn-item="ink" data-i="${i}" data-at="${l.updated_at}"><span><span class="knwhere">${esc(t('keptNotes.pen'))}</span>${esc(tn('keptNotes.strokes', l.strokes))}</span>
        <button type="button" class="sm" data-kn-drop aria-label="${esc(t('keptNotes.drop') + ': ' + t('keptNotes.pen'))}">${esc(t('keptNotes.drop'))}</button></li>`).join('')}
    </ul></div>`).join('')}
    <div class="knacts">
      ${k.back ? `<button type="button" class="sm pri" data-kn-back>${icon('undo')} ${esc(t('keptNotes.back'))}</button>` : ''}
      <button type="button" class="sm" data-kn-text>${icon('download')} ${esc(t('keptNotes.text'))}</button>
      <button type="button" class="sm danger" data-kn-all>${esc(t('keptNotes.dropAll', { band: k.band }))}</button>
    </div></section>`).join('') : `<p class="small" id="knEmpty">${esc(t('keptNotes.empty'))}</p>${app.me && app.me.tier !== 'geen' ? `<p><a class="btn sm" href="/liedjes" id="knSongs">${icon('note')} ${esc(t('keptNotes.toSongs'))}</a></p>` : ''}`);

  const again = () => void showKeptNotes(root);
  const failed = (status: number) => { toast(status === 409 ? t('keptNotes.changed') : t('keptNotes.failed'), 4000, 'shake'); again() };
  root.querySelectorAll<HTMLElement>('.kn').forEach(sec => {
    const k = all.find(x => String(x.id) === sec.dataset.kept)!;
    sec.querySelectorAll<HTMLButtonElement>('[data-kn-drop]').forEach(b => b.onclick = () => arm(b, t('keptNotes.dropSure'), async () => {
      const li = b.closest<HTMLElement>('[data-kn-item]')!;
      const res = await api('DELETE', `/api/me/aantekeningen/${k.id}?kind=${li.dataset.knItem}&i=${li.dataset.i}&at=${li.dataset.at}`, undefined, true);
      if (!res.ok) return failed(res.status);
      toast(t('keptNotes.dropped'));
      again();
    }));
    const all_ = sec.querySelector<HTMLButtonElement>('[data-kn-all]')!;
    all_.onclick = () => arm(all_, t('keptNotes.dropAllSure'), async () => {
      const res = await api('DELETE', `/api/me/aantekeningen/${k.id}`, undefined, true);
      if (!res.ok) return failed(res.status);
      toast(t('keptNotes.dropped'));
      again();
    });
    sec.querySelector<HTMLButtonElement>('[data-kn-text]')!.onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([asText(k)], { type: 'text/plain;charset=utf-8' }));
      a.download = `${t('keptNotes.fileName')}-${k.band.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || k.id}.txt`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const back = sec.querySelector<HTMLButtonElement>('[data-kn-back]');
    if (back) back.onclick = async () => {
      back.disabled = true;
      const res = await api<{ left: number }>('POST', `/api/me/aantekeningen/${k.id}/terug`, undefined, true);
      if (!res.ok) return failed(res.status);
      toast(res.j.left ? tn('keptNotes.backSome', res.j.left) : t('keptNotes.backDone'));
      again();
    };
  });
}
