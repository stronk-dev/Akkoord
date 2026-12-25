// Ik → Mijn notities (/ik/aantekeningen; M54, A2 COH-2: one word and one list
// for the own note). First this band's own words, only ever the member's own
// (GET /api/me/notities): the own notes on the sheets, by song, and the own
// lines of an evening's kladblok, by evening (the kladblok stays the
// evening's place to type; its own lines also show here). Then, from E93
// (leader 22 Dec, C21), the own kanttekeningen and private pen a former membership handed to the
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
import { t, tn, dateFormatter } from './i18n.ts';
import { eventName } from './firstday.ts';
import { nightHref } from './mediapure.ts';
import { icon } from './icons.ts';

import { bySong, whereOf, asText, leftDay, ownBySong, ownByNight, type Kept, type OwnWords } from './iknotespure.ts';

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
#ikNotes .knsong h4 a{color:inherit}
#ikNotes h3.knhead{font-size:16px;margin:6px 0 0}
`;
let styled = false, turn = 0;

/** Draw the pane into root. */
export async function showKeptNotes(root: HTMLElement) {
  if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }
  const mine = ++turn, top = `<h2>${esc(t('keptNotes.title'))}</h2><p class="small" id="knWho">${esc(t('myNotes.intro'))}</p>`;
  if (!root.firstChild) root.innerHTML = top + `<p class="small" role="status">${esc(t('common.loading'))}</p>`;
  const inBand = !!app.me && app.me.tier !== 'geen';
  const [r, w] = await Promise.all([api<Kept[]>('GET', '/api/me/aantekeningen', undefined, true), inBand ? api<OwnWords>('GET', '/api/me/notities', undefined, true) : Promise.resolve(null)]);
  if (mine !== turn || root.hidden) return;
  const here = w?.ok ? ownHtml(w.j) : '';
  const head = top + here + (r.ok && r.j.length ? `<h3 class="knhead">${esc(t('myNotes.left'))}</h3><p class="small">${esc(t('keptNotes.intro'))}</p>` : '');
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
    </div></section>`).join('') : here ? '' : `<p class="small" id="knEmpty">${esc(t('keptNotes.empty'))}</p>${app.me && app.me.tier !== 'geen' ? `<p><a class="btn sm" href="/liedjes" id="knSongs">${icon('note')} ${esc(t('keptNotes.toSongs'))}</a></p>` : ''}`);

  const again = () => void showKeptNotes(root);
  const failed = (status: number) => { toast(status === 409 ? t('keptNotes.changed') : t('keptNotes.failed'), 4000, 'shake'); again() };
  root.querySelectorAll<HTMLElement>('.kn[data-kept]').forEach(sec => {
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

const nightDay = dateFormatter({ weekday: 'short', day: 'numeric', month: 'short' });

/** This band's own words: own sheet notes by song, own kladblok lines by evening (M54). */
function ownHtml(o: OwnWords): string {
  const songs = ownBySong(o), nights = ownByNight(o);
  return (songs.length ? `<section class="kn" id="knSongsHere"><h3>${esc(t('myNotes.songs'))}</h3>${songs.map(s => `<div class="knsong"><h4><a href="/liedjes/${s.song}">${esc(s.title)}</a></h4><ul>
      ${s.notes.map(n => `<li><span>${esc(n.text)}</span></li>`).join('')}</ul></div>`).join('')}</section>` : '')
    + (nights.length ? `<section class="kn" id="knPadHere"><h3>${esc(t('myNotes.pad'))}</h3>${nights.map(n => `<div class="knsong"><h4><a href="${esc(nightHref(n.night))}">${esc([n.kind ? eventName(n.kind) : '', nightDay.format(new Date(n.day + 'T12:00'))].filter(Boolean).join(' · '))}</a></h4><ul>
      ${n.lines.map(l => `<li><span>${esc(l.body)}</span></li>`).join('')}</ul></div>`).join('')}</section>` : '');
}
