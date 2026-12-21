// Mijn opnames is the single management page for account uploads and
// recordings retained on departure. The card only selects a sample.
import { api, clientId, esc, modal, toast } from './core.ts';
import { icon } from './icons.ts';
import { bytes } from './units.ts';
import { t } from './i18n.ts';

interface OwnRec { release?: number; ext: string; id: number; name: string; day: string; size: number; duration: number; audio: string; upload: boolean; state: string; working?: boolean; selected: boolean; shown: boolean; shareable: boolean }
interface OwnItem { id: number; kind: string; name: string; day: string; thumb?: string; display?: string; poster?: string; file: string; play?: string }
interface Own { recordings: OwnRec[]; media: OwnItem[]; used?: number; quota?: number }

/** Upload one of the person's own recordings in chunks, like a band recording. */
async function uploadOwn(file: File, status: (t: string) => void): Promise<boolean> {
  const c = await api<{ id: number }>('POST', '/api/me/opnames', { name: file.name.replace(/\.[^.]+$/, '').slice(0, 80), size: file.size });
  if (!c.ok) {
    toast(c.j?.error === 'quota' ? 'Je ruimte voor eigen opnames is vol. Verwijder eerst een opname.' : c.status === 413 ? 'Dit bestand is te groot voor deze server.'
      : c.status === 507 ? 'De server heeft nu geen ruimte.' : 'Uploaden lukte niet.', 5000, 'shake');
    return false;
  }
  const id = c.j.id, CH = 8 << 20;
  let sent = 0;
  while (sent < file.size) {
    status(`Uploaden… ${Math.floor(sent / file.size * 100)}%`);
    let res: Response;
    try {
      res = await fetch(`/api/me/opnames/${id}/chunk?offset=${sent}`, { method: 'PUT', credentials: 'same-origin', body: file.slice(sent, Math.min(file.size, sent + CH)),
        headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'Content-Type': 'application/octet-stream' } });
    } catch { toast('Uploaden onderbroken. Probeer het opnieuw.', 5000, 'shake'); await api('DELETE', `/api/me/opnames/${id}`, undefined, true); return false }
    if (res.status === 415) { toast('Dit is geen geluidsbestand dat Akkoord kent.', 5000, 'shake'); return false }
    const j = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409) { toast('Uploaden lukte niet.', 4000, 'shake'); await api('DELETE', `/api/me/opnames/${id}`, undefined, true); return false }
    if (typeof j.received !== 'number') return false;
    sent = j.received;
  }
  const duration = await new Promise<number>(res => {
    const a = new Audio(), url = URL.createObjectURL(file);
    const done = (d: number) => { URL.revokeObjectURL(url); res(d) };
    a.preload = 'metadata'; a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : 0); a.onerror = () => done(0);
    a.src = url;
  });
  const fin = await api('POST', `/api/me/opnames/${id}/complete`, { duration: Math.round(duration * 1000) / 1000 });
  return fin.ok;
}

const dayFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
const day = (d: string) => d ? dayFmt.format(new Date(d + 'T12:00')) : '';
const clock = (s: number) => s > 0 ? `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}` : '';

const CSS = `
#vIk .pagewrap:has(> #ikOpnames:not([hidden])){max-width:none;grid-template-columns:minmax(0,1fr)}
#ikOpnames{display:grid;gap:18px;grid-template-columns:minmax(0,1fr);container-type:inline-size}
#ikOpnames h2{margin:0;font-size:22px}
#ikOpnames .onote{margin:0;color:var(--mut);font-size:15px;max-width:60ch}
#ikOpnames .orecs{display:grid;gap:10px;margin:0;padding:0;list-style:none}
#ikOpnames .orec{display:grid;gap:6px;grid-template-columns:minmax(0,1fr);padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card, transparent)}
#ikOpnames .orec header{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
#ikOpnames .orec header b{font-weight:700;overflow-wrap:anywhere}
#ikOpnames .orec header small{color:var(--mut)}
#ikOpnames .orec audio{width:100%;min-width:0;height:40px}
#ikOpnames .oacts{display:flex;gap:6px;flex-wrap:wrap}
#ikOpnames .oacts button,#ikOpnames .oacts a{min-height:44px;display:inline-flex;gap:6px;align-items:center}
#ikOpnames .oacts svg{width:16px;height:16px}
#ikOpnames .ogrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin:0;padding:0;list-style:none}
#ikOpnames .oitem{display:grid;gap:4px}
#ikOpnames .oitem img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;background:var(--line)}
#ikOpnames .oitem .ophold{display:grid;place-items:center;aspect-ratio:1;border-radius:8px;background:var(--line)}
#ikOpnames .oitem small{color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ikOpnames .otop{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
#ikOpnames .otop small{display:block;color:var(--mut);margin-top:5px}
#ikOpnames #ownAdd{position:relative;overflow:hidden;min-height:44px;display:inline-flex;align-items:center;gap:8px;cursor:pointer}
#ikOpnames #ownAdd:focus-within{outline:2px solid var(--acc);outline-offset:3px}
#ikOpnames #ownAdd input{position:absolute;inset:0;opacity:0;cursor:pointer}
#ikOpnames #ownFind{max-width:100%;width:26rem}
@container (min-width:880px){
  #ikOpnames .orec{grid-template-columns:minmax(0,1fr) minmax(230px,1.25fr) auto;gap:18px;align-items:center}
  #ikOpnames .orec header{display:grid;gap:3px}
  #ikOpnames .orec .oacts{grid-column:3}
}
`;
let styled = false;
let turn = 0;
const endpoint = (x: OwnRec) => `/api/me/${x.upload ? 'opnames' : 'recordings'}/${x.id}`;
const download = (x: OwnRec) => endpoint(x) + '/audio?dl=1';

function recordingRow(x: OwnRec) {
  const ready = x.state === 'ready';
  const status = !ready ? 'Upload onderbroken' : x.release ? 'Uitgebracht via je Muzikantkaart' : x.shown ? 'Op je Muzikantkaart' : x.selected ? 'Kaart staat uit' : 'Privé';
  const hint = x.working ? 'Wordt klaargemaakt…' : ready && !x.shareable ? 'Geen luisterversie voor de kaart' : '';
  return `<li class="orec" data-rec="${x.id}" data-upload="${x.upload}">
      <header><b>${esc(x.name || 'Opname')}</b><small>${esc([day(x.day), clock(x.duration), bytes(x.size)].filter(Boolean).join(' · '))}</small>
        <small>${[status, hint].filter(Boolean).join(' · ')}</small></header>
      ${ready ? `<audio controls preload="none" aria-label="${esc(x.name || 'Opname')}" src="${esc(x.audio)}"></audio>` : ''}
      <div class="oacts">
        ${x.upload && x.shareable ? `<a class="btn sm" href="/ik/muzikantkaart#mkChannel-${x.id}">${icon('send')} ${x.release ? 'Uitgave beheren' : 'Uitbrengen…'}</a>` : ''}
        ${ready ? `<button type="button" class="sm" data-rename="${x.id}">${icon('pencil')} Naam</button>
        <a class="btn sm" href="${esc(download(x))}" download="${esc(x.name + '.' + x.ext)}">${icon('download')} Downloaden</a>` : ''}
        <button type="button" class="sm" data-drop-rec="${x.id}">${icon('x')} Verwijderen</button>
      </div></li>`;
}

export async function showOwnRecordings(root: HTMLElement) {
  if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }
  const mine = ++turn, title = `<h2>${esc(t('ov.own'))}</h2>`;
  if (!root.firstChild) root.innerHTML = title + `<p class="onote" role="status">Laden…</p>`;
  const r = await api<Own>('GET', '/api/me/recordings?library=1', undefined, true);
  if (mine !== turn || root.hidden) return;
  if (!r.ok) { root.innerHTML = title + `<p class="onote">Dit lukt nu niet. Probeer het zo opnieuw.</p>`; return }
  const o = r.j;
  const items = o.media.map(x => `<li class="oitem" data-item="${x.id}">
      <a href="${esc(x.play ?? x.display ?? x.file)}" target="_blank" rel="noopener">${x.thumb || x.poster ? `<img src="${esc(x.thumb ?? x.poster!)}" alt="${esc(x.name)}" loading="lazy">` : `<span class="ophold">${icon(x.kind === 'video' ? 'video' : 'image')}</span>`}</a>
      <small>${esc(day(x.day))}</small>
      <div class="oacts"><a class="btn sm" href="${esc(x.file)}&dl=1">${icon('download')}<span class="vh">Downloaden</span></a>
        <button type="button" class="sm" data-drop-item="${x.id}" aria-label="Verwijderen">${icon('x')}</button></div></li>`).join('');
  const picker = !!o.quota;
  root.innerHTML = `<div class="otop"><div>${title}
      <p class="onote">Je eigen opnames blijven hier als je een band verlaat of je kaart verwijdert.
        ${picker ? `Op je <a href="/ik/muzikantkaart">Muzikantkaart</a> kun je een voorbeeld kiezen en eigen uploads uitbrengen.` : ''}</p></div>
      ${o.quota ? `<div><label class="btn sm pri" id="ownAdd">${icon('upload')} Opname toevoegen<input type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg" id="ownFile" aria-label="Opname toevoegen"></label>
      <small id="ownUse" role="status">Uploads · ${bytes(o.used ?? 0)} van ${bytes(o.quota)}</small></div>` : ''}</div>
    ${o.recordings.length > 8 ? `<input type="search" id="ownFind" aria-label="Opnames zoeken" placeholder="Zoek op naam of datum">` : ''}
    ${o.recordings.length ? `<ul class="orecs" id="ownRecs">${o.recordings.map(recordingRow).join('')}</ul>` : `<p class="onote" id="ownNone">Nog geen opnames.</p>`}
    ${items ? `<h3>Foto's en video's</h3><ul class="ogrid" id="ownMedia">${items}</ul>` : ''}`;
  const rows = root.querySelectorAll<HTMLElement>('#ownRecs .orec');
  const find = root.querySelector<HTMLInputElement>('#ownFind');
  if (find) find.oninput = () => {
    const term = find.value.trim().toLowerCase();
    rows.forEach((row, i) => { const x = o.recordings[i]; row.hidden = !`${x.name} ${x.day} ${day(x.day)}`.toLowerCase().includes(term) });
  };
  const file = root.querySelector<HTMLInputElement>('#ownFile');
  if (file) file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    file.disabled = true;
    const ok = await uploadOwn(f, t => { const u = root.querySelector('#ownUse'); if (u) u.textContent = t });
    if (ok) toast('Toegevoegd. Alleen jij hoort hem.', 4000, 'nod');
    void showOwnRecordings(root);
  };
  if (o.recordings.some(x => x.working)) setTimeout(() => {
    if (mine === turn && !root.hidden && !file?.disabled && !find?.value && !root.matches(':focus-within') &&
        Array.from(root.querySelectorAll('audio')).every(a => a.paused)) void showOwnRecordings(root);
  }, 2500);
  rows.forEach((row, i) => {
    const x = o.recordings[i];
    const rename = row.querySelector<HTMLButtonElement>('[data-rename]');
    if (rename) rename.onclick = async () => {
      const v = await modal({ title: 'Naam van de opname', icon: 'pencil', ok: 'Bewaren', field: { label: 'Nieuwe naam', value: x.name } });
      const name = typeof v === 'string' ? v.trim() : '';
      if (!name || name === x.name) return;
      if (Array.from(name).length > (x.upload ? 80 : 120)) { toast('Die naam is te lang.'); return }
      const d = await api('PUT', endpoint(x), { name });
      toast(d.ok ? 'Naam bewaard.' : 'Opslaan lukte niet.', 3000, d.ok ? 'nod' : 'shake');
      if (d.ok) void showOwnRecordings(root);
    };
    row.querySelector<HTMLButtonElement>('[data-drop-rec]')!.onclick = async () => {
      const what = [day(x.day), clock(x.duration)].filter(Boolean).join(', ');
      if (!await modal({ title: `${x.name || 'Opname'} verwijderen?`, icon: 'warn', ok: 'Opname verwijderen',
        note: `De opname${what ? ` (${esc(what)})` : ''} gaat voorgoed weg${x.selected ? ', ook van je Muzikantkaart' : ''}. ${x.release ? 'Ook je uitgave en de aankondiging verdwijnen. ' : ''}Dit kan niet ongedaan.${x.state === 'ready' ? ` <a href="${esc(download(x))}" download>Eerst downloaden</a>` : ''}` })) return;
      const d = await api('DELETE', endpoint(x));
      toast(d.ok ? 'Opname verwijderd.' : 'Verwijderen lukte niet.', 3000, d.ok ? 'nod' : 'shake');
      if (d.ok) void showOwnRecordings(root);
    };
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
