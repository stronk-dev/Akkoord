// Ik → Opnames zonder band (/ik/opnames; ownership step 5, DESIGN §9 "Without a band",
// UX "Opnames en foto's zonder band"). Recordings and photos or videos that
// are yours and belong to no band: only you see, play, rename, download or
// delete them, also when you are in no band at all. The server reaches them
// only through /api/me/recordings and /api/me/media (ownrec.go); no band
// route sees them. Own recordings made for the Muzikantkaart are listed there
// (they stay when the card is deleted). Deleting asks in the app's own
// dialog (core.modal), naming what goes.
import { api, esc, modal, toast } from './core.ts';
import { icon } from './icons.ts';
import { bytes } from './units.ts';

interface OwnRec { id: number; name: string; day: string; kind: string; size: number; duration: number; audio: string; type: string }
interface OwnItem { id: number; kind: string; name: string; day: string; thumb?: string; display?: string; poster?: string; file: string; play?: string }
interface Own { recordings: OwnRec[]; media: OwnItem[]; card: number }

const dayFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
const day = (d: string) => d ? dayFmt.format(new Date(d + 'T12:00')) : '';
const clock = (s: number) => s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '';

const CSS = `
#ikOpnames{display:grid;gap:18px;max-width:880px}
#ikOpnames h2{margin:0;font-size:22px}
#ikOpnames .onote{margin:0;color:var(--muted);font-size:15px;max-width:60ch}
#ikOpnames .orecs{display:grid;gap:10px;margin:0;padding:0;list-style:none}
#ikOpnames .orec{display:grid;gap:6px;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card, transparent)}
#ikOpnames .orec header{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
#ikOpnames .orec header b{font-weight:700}
#ikOpnames .orec header small{color:var(--muted)}
#ikOpnames .orec audio{width:100%}
#ikOpnames .oacts{display:flex;gap:6px;flex-wrap:wrap}
#ikOpnames .oacts button,#ikOpnames .oacts a{min-height:40px;display:inline-flex;gap:6px;align-items:center}
#ikOpnames .oacts svg{width:16px;height:16px}
#ikOpnames .ogrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin:0;padding:0;list-style:none}
#ikOpnames .oitem{display:grid;gap:4px}
#ikOpnames .oitem img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;background:var(--line)}
#ikOpnames .oitem .ophold{display:grid;place-items:center;aspect-ratio:1;border-radius:8px;background:var(--line)}
#ikOpnames .oitem small{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;
let styled = false;
let turn = 0;

/** Draw Ik → Opnames zonder band into root. */
export async function showOwnRecordings(root: HTMLElement) {
  if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }
  const mine = ++turn;
  if (!root.firstChild) root.innerHTML = `<h2>Opnames zonder band</h2><p class="onote" role="status">Laden…</p>`;
  const r = await api<Own>('GET', '/api/me/recordings', undefined, true);
  if (mine !== turn || root.hidden) return;
  if (!r.ok) { root.innerHTML = `<h2>Opnames zonder band</h2><p class="onote">Dit lukt nu niet. Probeer het zo opnieuw.</p>`; return }
  const o = r.j;
  const recs = o.recordings.map(x => `<li class="orec" data-rec="${x.id}">
      <header><b>${esc(x.name || 'Opname')}</b> <small>${esc([day(x.day), clock(x.duration), bytes(x.size)].filter(Boolean).join(' · '))}</small></header>
      <audio controls preload="none" src="${esc(x.audio)}"></audio>
      <div class="oacts">
        <button type="button" class="sm" data-rename="${x.id}">${icon('pencil')} Naam</button>
        <a class="btn sm" href="${esc(x.audio.replace('?v=proxy', ''))}" download>${icon('download')} Downloaden</a>
        <button type="button" class="sm" data-drop-rec="${x.id}">${icon('x')} Verwijderen</button>
      </div></li>`).join('');
  const items = o.media.map(x => `<li class="oitem" data-item="${x.id}">
      <a href="${esc(x.play ?? x.display ?? x.file)}" target="_blank" rel="noopener">${x.thumb || x.poster ? `<img src="${esc(x.thumb ?? x.poster!)}" alt="${esc(x.name)}" loading="lazy">` : `<span class="ophold">${icon(x.kind === 'video' ? 'video' : 'image')}</span>`}</a>
      <small>${esc(day(x.day))}</small>
      <div class="oacts"><a class="btn sm" href="${esc(x.file)}&dl=1">${icon('download')}<span class="vh">Downloaden</span></a>
        <button type="button" class="sm" data-drop-item="${x.id}" aria-label="Verwijderen">${icon('x')}</button></div></li>`).join('');
  const none = !o.recordings.length && !o.media.length;
  root.innerHTML = `<h2>Opnames zonder band</h2>
    <p class="onote">Alleen van jou: geen band ziet ze, ook niet als je er later weer bij komt. Hier staan opnames en foto's die bij geen band (meer) horen, zoals een eigen ronde die je nooit met de band deelde.</p>
    ${none ? `<p class="onote" id="ownNone">Nog niets zonder band.</p>` : ''}
    ${recs ? `<ul class="orecs" id="ownRecs">${recs}</ul>` : ''}
    ${items ? `<h3>Foto's en video's</h3><ul class="ogrid" id="ownMedia">${items}</ul>` : ''}
    ${o.card ? `<p class="onote">Je ${o.card === 1 ? 'eigen opname' : o.card + ' eigen opnames'} voor de Muzikantkaart ${o.card === 1 ? 'staat' : 'staan'} onder Muzikantkaart → Eigen opnames, ook als je geen kaart (meer) hebt. <a href="/ik/muzikantkaart">Naar Eigen opnames ›</a></p>` : ''}`;
  root.querySelectorAll<HTMLButtonElement>('[data-rename]').forEach(b => b.onclick = async () => {
    const x = o.recordings.find(y => y.id === +b.dataset.rename!);
    const v = await modal({ title: 'Naam van de opname', icon: 'pencil', ok: 'Bewaren', field: { label: 'Nieuwe naam', value: x?.name ?? '' } });
    const name = typeof v === 'string' ? v.trim() : '';
    if (!name || name === x?.name) return;
    const d = await api('PUT', `/api/me/recordings/${b.dataset.rename}`, { name });
    toast(d.ok ? 'Naam bewaard.' : 'Opslaan lukte niet.', 3000, d.ok ? 'nod' : 'shake');
    if (d.ok) void showOwnRecordings(root);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-drop-rec]').forEach(b => b.onclick = async () => {
    const x = o.recordings.find(y => y.id === +b.dataset.dropRec!);
    const what = x ? [day(x.day), clock(x.duration)].filter(Boolean).join(', ') : '';
    if (!await modal({ title: `${x?.name || 'Opname'} verwijderen?`, icon: 'warn', ok: 'Opname verwijderen',
      note: `De opname${what ? ` (${esc(what)})` : ''} gaat weg, voor altijd: geen band heeft een kopie. Dit kan niet ongedaan.${x ? ` <a href="${esc(x.audio.replace('?v=proxy', ''))}" download>Eerst downloaden</a>` : ''}` })) return;
    const d = await api('DELETE', `/api/me/recordings/${b.dataset.dropRec}`);
    toast(d.ok ? 'Opname verwijderd.' : 'Verwijderen lukte niet.', 3000, d.ok ? 'nod' : 'shake');
    if (d.ok) void showOwnRecordings(root);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-drop-item]').forEach(b => b.onclick = async () => {
    const x = o.media.find(y => y.id === +b.dataset.dropItem!);
    const kind = x?.kind === 'video' ? 'video' : 'foto';
    if (!await modal({ title: `Deze ${kind} verwijderen?`, icon: 'warn', ok: 'Verwijderen',
      note: `De ${kind}${x?.day ? ` van ${esc(day(x.day))}` : ''} gaat weg, voor altijd: geen band heeft een kopie. Dit kan niet ongedaan.${x ? ` <a href="${esc(x.file)}&dl=1" download>Eerst downloaden</a>` : ''}` })) return;
    const d = await api('DELETE', `/api/me/media/${b.dataset.dropItem}`);
    toast(d.ok ? 'Verwijderd.' : 'Verwijderen lukte niet.', 3000, d.ok ? 'nod' : 'shake');
    if (d.ok) void showOwnRecordings(root);
  });
}
