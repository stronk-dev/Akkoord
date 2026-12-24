import { t as uiText, uiAttribute } from './i18n.ts';
// Mijn opnames is the single management page for account uploads and
// recordings retained on departure. The card only selects a sample.
import { api, app, arm, clientId, esc, here, modal, nav, on, toast } from './core.ts';
import { previewHtml } from './preview.ts';
import { recoverAudio } from './broadcastpersonal.ts';
import { icon } from './icons.ts';
import { mountVideos } from './videos.ts';
import { bytes } from './units.ts';
import { t } from './i18n.ts';
import { coverHtml, planned, releaseDialog, startRelease, type Release, type TakeRef } from './releases.ts';
import type { MyChannel } from './cardpublish.ts';
import { listensLine } from './cijfers.ts';
import { day, libraryPage, type Place } from './ownlibrary.ts';

interface OwnRec { release?: number; peaks?: number[]; ext: string; id: number; name: string; day: string; size: number; duration: number; audio: string; upload: boolean; state: string; working?: boolean; selected: boolean; shown: boolean; shareable: boolean }
interface OwnItem { id: number; kind: string; name: string; day: string; thumb?: string; display?: string; poster?: string; file: string; play?: string }
interface Own { recordings: OwnRec[]; media: OwnItem[]; used?: number; quota?: number }

/** Upload one of the person's own recordings in chunks, like a band recording. */
export async function uploadOwn(file: File, status: (t: string) => void, expected_account?:number): Promise<number | false> {
  const c = await api<{ id: number }>('POST', '/api/me/opnames', { name: file.name.replace(/\.[^.]+$/, '').slice(0, 80), size: file.size, expected_account });
  if (!c.ok) {
    toast(c.j?.error === 'quota' ? uiText('uiIk.jeRuimteVoorEigenOpnames') : c.status === 413 ? uiText('uiIk.ditBestandIsTeGroot')
      : c.status === 507 ? uiText('uiIk.deServerHeeftNuGeen') : uiText('uiLiedjes.uploadenLukteNiet'), 5000, 'shake');
    return false;
  }
  const id = c.j.id, CH = 8 << 20;
  let sent = 0;
  while (sent < file.size) {
    status(t('rs.upload',{n:Math.floor(sent / file.size * 100)}));
    let res: Response;
    try {
      res = await fetch(`/api/me/opnames/${id}/chunk?offset=${sent}`, { method: 'PUT', credentials: 'same-origin', body: file.slice(sent, Math.min(file.size, sent + CH)),
        headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'Content-Type': 'application/octet-stream' } });
    } catch { toast(uiText('uiIk.uploadenOnderbrokenProbeerHetOpnieuw'), 5000, 'shake'); await api('DELETE', `/api/me/opnames/${id}`, undefined, true); return false }
    if (res.status === 415) { toast(uiText('uiIk.ditIsGeenGeluidsbestandDat'), 5000, 'shake'); return false }
    const j = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409) { toast(uiText('uiLiedjes.uploadenLukteNiet'), 4000, 'shake'); await api('DELETE', `/api/me/opnames/${id}`, undefined, true); return false }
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
  return fin.ok ? id : false;
}

// A personal file with embedded tags may need a listening copy before
// it can be released. Keep the upload private if processing fails.
export async function uploadDemo(file:File,status:(text:string)=>void,account:number|undefined,signal:AbortSignal,onPeaks?:(peaks:number[])=>void):Promise<number|false> {
  if(!account||signal.aborted)return false;
  const id=await uploadOwn(file,status,account);
  if(!id)return false;
  for(let i=0;i<30&&account===app.me?.account&&!signal.aborted;i++){
    const r=await api<Own>('GET','/api/me/opnames',undefined,true);
    if(!r.ok||account!==app.me?.account||signal.aborted)return false;
    const rec=r.j.recordings.find(x=>x.id===id);
    // WAV and MP3 can already be shared while the server is measuring
    // them. Give short demos a chance to include their waveform on the
    // first visit without holding up a large file or a busy server.
    if(rec?.shareable&&(!rec.working||i>=4)){
      if(rec.peaks?.length)onPeaks?.(rec.peaks);
      return id;
    }
    if(!rec?.working)return false;
    status(t('uiLanding.luisterversieMaken'));
    await new Promise(resolve=>setTimeout(resolve,rec.shareable?500:2000));
  }
  return false;
}

const clock = (s: number) => s > 0 ? `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}` : '';

const CSS = `
#ikOpnames{display:grid;gap:18px;grid-template-columns:minmax(0,1fr);container-type:inline-size}
#ikOpnames h2{margin:0;font-size:22px}
#ikOpnames .onote{margin:0;color:var(--mut);font-size:15px;max-width:60ch}
#ikOpnames .orecs{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin:0;padding:0;list-style:none}
#ikOpnames .orec{display:grid;gap:6px;grid-template-columns:minmax(0,1fr);padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card, transparent)}
#ikOpnames .orec header{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
#ikOpnames .orec header b{font-weight:700;overflow-wrap:anywhere}
#ikOpnames .orec header small{color:var(--mut)}
#ikOpnames .orec ak-preview{width:100%;min-width:0}#ikOpnames .orec ak-preview button[data-listen]{min-height:44px}
#ikOpnames .oacts{display:flex;gap:6px;flex-wrap:wrap}
#ikOpnames .oacts button,#ikOpnames .oacts a{min-height:44px;display:inline-flex;gap:6px;align-items:center}
#ikOpnames .oacts svg{width:16px;height:16px}
#ikOpnames .ogrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin:0;padding:0;list-style:none}
#ikOpnames .oitem{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
#ikOpnames .oitem b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ikOpnames .oitem .oacts a{min-width:44px;justify-content:center}
#ikOpnames .oitem img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;background:var(--line)}
#ikOpnames .oitem .ophold{display:grid;place-items:center;aspect-ratio:1;border-radius:8px;background:var(--line)}
#ikOpnames .oitem small{color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ikOpnames .otop{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
#ikOpnames .otop small{display:block;color:var(--mut);margin-top:5px}
#ikOpnames #ownAdd{position:relative;overflow:hidden;min-height:44px;display:inline-flex;align-items:center;gap:8px;cursor:pointer}
#ikOpnames #ownAdd:focus-within{outline:2px solid var(--acc);outline-offset:3px}
#ikOpnames #ownAdd input{position:absolute;inset:0;opacity:0;cursor:pointer}
#ikOpnames .obrowse,#ikOpnames .otypes,#ikOpnames .onavigate{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
#ikOpnames .obrowse{justify-content:space-between}
#ikOpnames .otypes button,#ikOpnames .onavigate button,#ikOpnames .onavigate select,#ikOpnames #ownFind,#ikOpnames #ownClear{min-height:44px}
#ikOpnames .onavigate button{min-width:44px;justify-content:center}
#ikOpnames .onavigate select{width:auto}
#ikOpnames .onavigate:last-child{justify-content:center}
#ikOpnames #ownFind{max-width:100%;width:26rem}
#ikOpnames #ownResults{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
#ikOpnames #ownClear{justify-self:start}
#ikOpnames #releases{border-block:1px solid var(--line);padding-block:14px;display:grid;gap:12px}
#ikOpnames #releases :is(h3,ul){margin:0;padding:0}
#ikOpnames #releases li{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 0;overflow-wrap:anywhere;scroll-margin-block:50px}
#ikOpnames #releases li+li{border-top:1px solid var(--line)}
#ikOpnames #releases li:is(:focus,:target),#ikOpnames .orec:target{outline:2px solid var(--acc);outline-offset:2px}
#ikOpnames #releases small{display:block;color:var(--mut)}
#ikOpnames #releases .oacts,#ikOpnames .otop .oacts{align-items:center}
@container (max-width:530px){
  #ikOpnames #releases li{grid-template-columns:44px minmax(0,1fr)}
  #ikOpnames #releases .oacts{grid-column:1/-1}
}
@container (min-width:880px){
  #ikOpnames .orec{grid-template-columns:minmax(0,1fr) minmax(230px,1.25fr) auto;gap:18px;align-items:center}
  #ikOpnames .orec header{display:grid;gap:3px}
  #ikOpnames .orec .oacts{grid-column:3}
}
`;
let styled = false;
let turn = 0;
// Private search terms stay in memory, scoped to this account and tab.
const owner = () => app.me?.account ?? app.me?.id;
let account: number | undefined;
const place: Place = { query: '', media: false, page: 1 };
let scroll = 0, restoring = false;
function resetPlace() {
  place.query = ''; place.media = false; place.page = 1; scroll = 0;
}
function checkOwner() {
  if (account === owner()) return;
  account = owner();
  turn++;
  resetPlace();
  document.getElementById('ikOpnames')?.replaceChildren();
}
on('me', checkOwner);
const endpoint = (x: OwnRec) => `/api/me/${x.upload ? 'opnames' : 'recordings'}/${x.id}`;
const download = (x: OwnRec) => endpoint(x) + '/audio?dl=1';

function recordingRow(x: OwnRec) {
  const ready = x.state === 'ready';
  const status = !ready ? uiText('uiIk.uploadOnderbroken') : x.release ? uiText('uiIk.uitgebrachtViaJeMuzikantkaart') : x.shown ? uiText('uiIk.opJeMuzikantkaart') : x.selected ? uiText('uiIk.kaartStaatUit') : uiText('talk.directs');
  const hint = x.working ? x.upload && !x.shareable ? t('firstchannel.wait') : uiText('uiIk.wordtKlaargemaakt') : ready && !x.shareable ? uiText('uiIk.geenLuisterversieVoorDeKaart') : '';
  return `<li class="orec"${x.upload ? ` id="upload-${x.id}" tabindex="-1"` : ''} data-rec="${x.id}" data-upload="${x.upload}">
      <header><b>${esc(x.name || uiText('firstcard.recording'))}</b><small>${esc([day(x.day), clock(x.duration), bytes(x.size)].filter(Boolean).join(' · '))}</small>
        <small>${[status, hint].filter(Boolean).join(' · ')}</small></header>
      ${ready ? previewHtml(x.audio, x.name || uiText('firstcard.recording'), uiText('firstcard.recordings'), x.duration || 0, true) : ''}
      <div class="oacts">
        ${x.upload && x.release ? `<a class="btn sm" href="/ik/opnames#release-${x.release}">${icon('send')} ${t('publish.manage')}</a>`
          : x.upload && ready && x.shareable ? `<button class="sm" type="button" data-publish="${x.id}">${icon('send')} ${t('uiIk.uitbrengen')}</button>` : ''}
        ${ready ? `<button type="button" class="sm" data-rename="${x.id}">${icon('pencil')} ${uiText('set.name')}</button>
        <a class="btn sm" href="${esc(download(x))}" download="${esc(x.name + '.' + x.ext)}">${icon('download')} ${uiText('account.download')}</a>` : ''}
        <button type="button" class="sm" data-drop-rec="${x.id}">${icon('x')} ${uiText('firstday.delete')}</button>
      </div></li>`;
}

function mediaRow(x: OwnItem) {
  return `<li class="oitem" data-item="${x.id}">
      <a href="${esc(x.play ?? x.display ?? x.file)}" target="_blank" rel="noopener" aria-label="${esc(x.name || (x.kind === 'video' ? uiText('uiLiedjes.video') : uiText('set.photo')))}">${x.thumb || x.poster ? `<img src="${esc(x.thumb ?? x.poster!)}" alt="${esc(x.name)}" loading="lazy">` : `<span class="ophold">${icon(x.kind === 'video' ? 'video' : 'image')}</span>`}</a>
      <b title="${esc(x.name)}">${esc(x.name)}</b><small>${esc(day(x.day))}</small>
      <div class="oacts"><a class="btn sm" href="${esc(x.file)}&dl=1">${icon('download')}<span class="vh">${uiText('account.download')}</span></a>
        <button type="button" class="sm" data-drop-item="${x.id}" aria-label="${uiAttribute('firstday.delete')}">${icon('x')}</button></div></li>`;
}

function pager(page: number, pages: number) {
  if (pages <= 1) return '';
  const options = Array.from({ length: pages }, (_, i) =>
    `<option value="${i + 1}" ${i + 1 === page ? 'selected' : ''}>${i + 1} ${uiText('uiBeheer.van')} ${pages}</option>`).join('');
  return `<div class="onavigate">
    <button class="sm" data-step="-1" aria-label="${uiAttribute('chart.prevPage')}" ${page === 1 ? 'disabled' : ''}>${icon('left')}</button>
    <select aria-label="${uiAttribute('places.page')}">${options}</select>
    <button class="sm" data-step="1" aria-label="${uiAttribute('chart.nextPage')}" ${page === pages ? 'disabled' : ''}>${icon('right')}</button>
  </div>`;
}

type Profile = { card: { on: boolean; id?: number; name: string } };
const channel = () => Promise.all([
  api<Profile>('GET', '/api/me/muzikantkaart', undefined, true),
  api<MyChannel>('GET', '/api/me/releases', undefined, true),
]);

// The release sheet asks separately before reactivating a hidden card.
export async function publishPersonal(take: TakeRef, active: () => boolean) {
  const [profile, page] = await channel();
  if (!active()) return null;
  if (!profile.ok || !page.ok) { toast(t('firstchannel.load')); return null }
  const card = profile.j.card;
  const existing = page.j.releases.find(x => x.mine && x.card === card.id && !x.media_id && x.recording === take.id);
  if (existing) { nav('/ik/opnames#release-' + existing.id); return null }
  return releaseDialog({ ...take, newCard: card.on || card.id ? undefined : card.name }, undefined, page.j.covers_on, page.j.public_url, true);
}

function focusOwn(el: HTMLElement, active: () => boolean) {
  const focus = () => {
    if (!active() || !el.isConnected) return;
    // The confirmation may itself open the share sheet. Defer focus
    // until the row is no longer inert behind either modal.
    const modal = document.querySelector('#relDone[open], #relShare[open]');
    if (modal) {
      modal.addEventListener('close', focus, { once: true });
      return;
    }
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
  };
  focus();
}

// The owner list includes scheduled and hidden releases. It cannot be
// reconstructed from the signed-in feed or from the current page of uploads.
async function manageOwn(el: HTMLElement, target: string, active: () => boolean, refresh: () => void) {
  const [profile, page] = await channel();
  const current = () => el.isConnected && active();
  if (!current()) return;
  const heading = el.querySelector<HTMLElement>('h3')!;
  const body = el.querySelector<HTMLElement>('[data-owner-list]')!;
  const message = (text: string) => {
    body.innerHTML = `<p class="onote" role="status">${text}</p>`;
    focusOwn(heading, current);
  };
  if (!profile.ok || !page.ok) { message(t('firstchannel.load')); return }
  const c = page.j, card = profile.j.card;
  if (!card.on && card.id) {
    message(`<a class="btn sm" href="/ik/muzikantkaart#mkPublish${target ? '-release-' + target : ''}">${t('personalMusic.resume')}</a>`);
    return;
  }
  const list = c.releases.filter(x => x.mine && !x.band && x.card === card.id);
  const index = list.findIndex(x => String(x.id) === target);
  if (target && index < 0) { message(t('publish.gone')); return }
  if (!list.length) { message(t('firstchannel.pick')); return }
  const size = 12;
  const row = (x: Release) => {
    const status = x.hidden ? t('firstchannel.hidden') : planned(x) || t(!x.audio ? 'firstchannel.hidden' : x.public_url ? 'firstchannel.everyone' : 'firstchannel.signed');
    return `<li id="release-${x.id}" data-release="${x.id}" tabindex="-1">${coverHtml(x,44)}
      <div><b>${x.hidden || !x.audio ? esc(x.title) : `<a href="${esc(x.page)}">${esc(x.title)}</a>`}</b>
      <small>${esc([status, x.media_id ? t('uiLiedjes.video') : t('firstchannel.own')].filter(Boolean).join(' · '))}</small>
      ${x.listened !== undefined ? `<small data-listened="${x.listened}">${esc(listensLine(x))}</small>` : ''}</div>
      <div class="oacts"><button type="button" class="sm" data-edit="${x.id}">${t('firstchannel.edit')}</button>
      <button type="button" class="sm" data-withdraw="${x.id}">${t('firstchannel.withdraw')}</button></div></li>`;
  };
  const render = (n: number) => {
    const rows = list.slice((n-1)*size,n*size);
    const counted = list.some(x => x.listened !== undefined);
    body.innerHTML = `${counted ? `<p class="small" id="ownListensWhy">${esc(t('listens.mine'))}</p>` : ''}<ul>${rows.map(row).join('')}</ul>${pager(n,Math.ceil(list.length/size))}`;
    const move = (p: number) => {
      const first = list[(p-1)*size];
      if (first) nav('/ik/opnames#release-' + first.id);
    };
    body.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(b => b.onclick = () => move(n+Number(b.dataset.step)));
    body.querySelector('select')?.addEventListener('change', e => move(Number((e.target as HTMLSelectElement).value)));
    for (const x of rows) {
      const edit = body.querySelector<HTMLButtonElement>(`[data-edit="${x.id}"]`)!;
      const withdraw = body.querySelector<HTMLButtonElement>(`[data-withdraw="${x.id}"]`)!;
      const id = x.media_id ?? x.recording;
      edit.disabled = !id;
      edit.onclick = async () => {
        if (!id || !current()) return;
        const saved = await releaseDialog({ id, name:x.title, day:x.day }, x, c.covers_on, c.public_url, true);
        if (!saved || !current()) return;
        history.replaceState(history.state,'','#release-'+x.id);
        refresh();
      };
      withdraw.onclick = () => arm(withdraw,t('firstchannel.really'),async () => {
        if (!current()) return;
        const r = await api('PUT', '/api/me/releases/'+x.id, { state:'withdrawn' });
        if (!current()) return;
        if (!r.ok) { toast(t('firstchannel.failed'),4000,'shake'); return }
        toast(t('firstchannel.withdrawn'),4000,'nod');
        history.replaceState(history.state,'',x.recording && !x.media_id ? '#upload-'+x.recording : '#releases');
        refresh();
      });
    }
  };
  render(index < 0 ? 1 : Math.floor(index/size)+1);
  focusOwn(body.querySelector<HTMLElement>(`#release-${target}`) ?? heading, current);
}

export async function showOwnRecordings(root: HTMLElement) {
  checkOwner();
  const pane = document.getElementById('vIk')!;
  if (!styled) {
    styled = true;
    const s = document.createElement('style'); s.textContent = CSS; document.head.append(s);
    pane.addEventListener('scroll', () => {
      if (!restoring && !root.hidden && pane.classList.contains('active')) scroll = pane.scrollTop;
    });
  }
  restoring = true;
  const mine = ++turn, title = `<h2>${esc(t('ov.own'))}</h2>`;
  if (!root.firstChild) root.innerHTML = title + `<p class="onote" role="status">${uiText('firstguide.loading')}</p>`;
  const r = await api<Own>('GET', '/api/me/recordings?library=1', undefined, true);
  if (mine !== turn || root.hidden || account !== owner()) return;
  restoring = false;
  if (!r.ok) { root.innerHTML = title + `<p class="onote">${uiText('uiIk.ditLuktNuNietProbeer')}</p>`; return }
  const o = r.j;
  const picker = !!o.quota;
  const active = () => mine === turn && account === owner() && !root.hidden && /^\/ik\/opnames\/?$/.test(here());
  // Old publishing bookmarks identify an account upload, even if a retained
  // band recording or a video happens to have the very same numeric id.
  const source = /^#upload-(\d+)$/.exec(location.hash)?.[1];
  const index = source ? o.recordings.findIndex(x => x.upload && String(x.id) === source) : -1;
  const upload = o.recordings[index];
  if (upload?.release) history.replaceState(history.state,'','#release-'+upload.release);
  else if (upload && !libraryPage(o,place).recordings.includes(upload)) {
    resetPlace();
    place.page = 1 + Math.floor(index / libraryPage(o,place).recordings.length);
  }
  const exact = /^#release-(\d+)$/.exec(location.hash)?.[1] ?? '';
  const managing = !!exact || location.hash === '#releases';
  const unavailable = source && !upload;
  const jump = picker || o.recordings.some(x => x.release);

  root.innerHTML = `<div class="otop"><div>${title}
      <p class="onote">${uiText('copy.keepAudio')}
        ${picker ? `${uiText('uiIk.opJe')} <a href="/ik/muzikantkaart">${uiText('firstday.musician')}</a> ${uiText('uiIk.kunJeEenVoorbeeldKiezen')}` : ''}</p></div>
      <div class="oacts">${picker?`<button type="button" class="sm pri" data-release-start>${icon('send')} ${t('firstday.demo')}</button>`:''}${jump && !managing ? `<a class="btn sm" href="/ik/opnames#releases">${t('publish.myReleases')}</a>` : ''}
      ${o.quota ? `<div><label class="btn sm pri" id="ownAdd">${icon('upload')} ${uiText('uiIk.opnameToevoegen')}<input type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg" id="ownFile" aria-label="${uiAttribute('uiIk.opnameToevoegen')}"></label>
      <small id="ownUse" role="status">${uiText('uiIk.uploads')} ${bytes(o.used ?? 0)} ${uiText('uiBeheer.van')} ${bytes(o.quota)}</small></div>` : ''}</div></div>
    ${managing ? `<section id="releases" aria-labelledby="ownReleaseHeading">
      <div class="otop"><h3 id="ownReleaseHeading" tabindex="-1">${t('personalMusic.title')}</h3>
      <div class="oacts"><a class="btn sm" href="/ik/muzikantkaart#mkPosts">${t('firstday.musician')}</a>
      <a class="btn sm" href="/ik/opnames">${icon('x')} ${t('firstcard.close')}</a></div></div>
      <div data-owner-list><p role="status">${uiText('firstguide.loading')}</p></div></section>` : ''}
    ${unavailable ? `<p class="onote" tabindex="-1" role="status" id="ownUnavailable">${t('personalMusic.missing')}</p>` : ''}
    ${o.recordings.length + o.media.length > 8 || place.query ? `<input type="search" id="ownFind" value="${esc(place.query)}" aria-label="${uiAttribute('uiIk.opnamesZoeken')}" placeholder="${uiAttribute('uiIk.zoekOpNaamOfDatum')}">` : ''}
    <div id="ownAudioRecovery"></div><div id="ownResults"></div><section id="ownVideos"></section>`;
  const release=root.querySelector<HTMLButtonElement>('[data-release-start]');
  if(release)release.onclick=()=>void startRelease(release,true);
  void recoverAudio(root.querySelector<HTMLElement>('#ownAudioRecovery')!,()=>{if(mine===turn&&account===owner())void showOwnRecordings(root)});
  if (picker) mountVideos(root.querySelector<HTMLElement>('#ownVideos')!, 'card');
  const results = root.querySelector<HTMLElement>('#ownResults')!;
  const find = root.querySelector<HTMLInputElement>('#ownFind');
  const search = () => {
    place.query = find?.value ?? ''; place.page = 1;
    draw();
  };
  if (find) find.oninput = search;
  function draw() {
    const { page, pages, total, media, recCount, itemCount, recordings, items } = libraryPage(o, place);
    place.page = page; place.media = media;
    const nav = pager(page, pages);
    const types = o.media.length && o.recordings.length ? `<div class="otypes">
      <button class="sm ${!media ? 'pri' : ''}" data-kind="audio" aria-pressed="${!media}" ${recCount ? '' : 'disabled'}>${uiText('uiIk.audio')}${recCount})</button>
      <button class="sm ${media ? 'pri' : ''}" data-kind="media" aria-pressed="${media}" ${itemCount ? '' : 'disabled'}>${uiText('uiIk.fotoSEnVideoS')}${itemCount})</button>
    </div>` : `<span class="onote">${media ? uiText('adminMsg.media') : uiText('rail.opnames')} (${total})</span>`;
    if (!total) {
      results.innerHTML = place.query.trim() ? `<p class="onote" role="status">${uiText('uiIk.geenResultatenVoor')}${esc(place.query)}’.</p><button id="ownClear" class="sm">${uiText('uiIk.zoekopdrachtWissen')}</button>`
        : `<p class="onote" id="ownNone">${uiText('uiIk.nogGeenGeluidsopnames')}</p>`;
      const clear = results.querySelector<HTMLButtonElement>('#ownClear');
      if (clear && find) clear.onclick = () => { find.value = ''; search(); find.focus() };
      return;
    }
    results.innerHTML = `${nav || o.media.length || find ? `<div class="obrowse">${types}${nav}</div>` : ''}
      ${media ? `<ul class="ogrid" id="ownMedia">${items.map(mediaRow).join('')}</ul>`
        : `<ul class="orecs" id="ownRecs">${recordings.map(recordingRow).join('')}</ul>`}
      ${nav}`;
    const move = (n: number, kind = media) => {
      place.page = n; place.media = kind;
      draw();
      results.scrollIntoView({ block: 'start' });
      results.querySelector<HTMLElement>(kind === media ? 'select' : '.otypes [aria-pressed=true]')?.focus({ preventScroll: true });
    };
    results.querySelectorAll<HTMLButtonElement>('[data-kind]').forEach(b => b.onclick = () => move(1, b.dataset.kind === 'media'));
    results.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(b => b.onclick = () => move(page + Number(b.dataset.step)));
    results.querySelectorAll<HTMLSelectElement>('select').forEach(s => s.onchange = () => move(Number(s.value)));
    bindRows(root, recordings, items, active);
  }
  draw();
  if (pane.classList.contains('active')) {
    pane.scrollTop = scroll;
    // The place's Hoe werkt dit? above the tabs follows the page one frame later
    // (help.ts); scroll anchoring would then move the list. Restore once more after it.
    const want = scroll;
    if (!managing && !source) requestAnimationFrame(() => requestAnimationFrame(() => { if (active() && pane.classList.contains('active')) pane.scrollTop = want }));
  }
  if (managing) {
    void manageOwn(root.querySelector<HTMLElement>('#releases')!, exact, active, () => void showOwnRecordings(root));
  } else if (source) {
    const target = root.querySelector<HTMLElement>(unavailable ? '#ownUnavailable' : '#upload-' + source);
    if (target) focusOwn(target,active);
  }
  const file = root.querySelector<HTMLInputElement>('#ownFile');
  if (file) file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    file.disabled = true;
    const status = root.querySelector('#ownUse');
    const ok = await uploadOwn(f, t => { if (status) status.textContent = t }, app.me?.account);
    if (!active()) return;
    if (ok) { history.replaceState(history.state,'','#upload-'+ok); resetPlace(); toast(uiText('uiIk.toegevoegdAlleenJijHoortHem'), 4000, 'nod') }
    void showOwnRecordings(root);
  };
  if (o.recordings.some(x => x.working)) setTimeout(() => {
    if (active() && !document.querySelector('dialog[open]') && !file?.disabled && !find?.value &&
        (!root.matches(':focus-within') || !!root.querySelector('li.orec:focus')) &&
        !root.querySelector('ak-preview[data-current]')) void showOwnRecordings(root);
  }, 2500);
}

function bindRows(root: HTMLElement, recordings: OwnRec[], items: OwnItem[], active: () => boolean) {
  root.querySelectorAll<HTMLElement>('#ownRecs .orec').forEach((row, i) => {
    const x = recordings[i];
    const publish = row.querySelector<HTMLButtonElement>('[data-publish]');
    if (publish) publish.onclick = async () => {
      if (!active() || !x.upload || !x.shareable || x.release) return;
      publish.disabled = true;
      const current = () => active() && row.isConnected;
      try {
        const saved = await publishPersonal({id:x.id, name:x.name, day:x.day}, current);
        if (saved && current()) nav('/ik/opnames#release-'+saved.id);
      } finally { publish.disabled = false }
    };
    const rename = row.querySelector<HTMLButtonElement>('[data-rename]');
    if (rename) rename.onclick = async () => {
      const v = await modal({ title: uiText('uiOpnames.naamVanDeOpname'), icon: 'pencil', ok: uiText('firstcard.save'), field: { label: uiText('uiOverleg.nieuweNaam'), value: x.name } });
      const name = typeof v === 'string' ? v.trim() : '';
      if (!name || name === x.name) return;
      if (Array.from(name).length > (x.upload ? 80 : 120)) { toast(uiText('uiIk.dieNaamIsTeLang')); return }
      const d = await api('PUT', endpoint(x), { name });
      toast(d.ok ? uiText('uiOpnames.naamBewaard') : uiText('firstday.failedSave'), 3000, d.ok ? 'nod' : 'shake');
      if (d.ok) void showOwnRecordings(root);
    };
    row.querySelector<HTMLButtonElement>('[data-drop-rec]')!.onclick = async () => {
      const what = [day(x.day), clock(x.duration)].filter(Boolean).join(', ');
      if (!await modal({ title: `${x.name || uiText('firstcard.recording')} ${uiText('uiOpnames.verwijderen')}`, icon: 'warn', ok: uiText('uiIk.opnameVerwijderen'),
        note: `${uiText('uiIk.deOpname')}${what ? ` (${esc(what)})` : ''} gaat voorgoed weg${x.selected ? uiText('uiIk.ookVanJeMuzikantkaart') : ''}. ${x.release ? t('publish.delete')+' ' : ''}${uiText('uiIk.ditKanNietOngedaan')}${x.state === 'ready' ? ` <a href="${esc(download(x))}" download>${uiText('uiIk.eerstDownloaden')}</a>` : ''}` })) return;
      const d = await api('DELETE', endpoint(x));
      toast(d.ok ? uiText('uiOpnames.opnameVerwijderd') : uiText('uiIk.verwijderenLukteNiet'), 3000, d.ok ? 'nod' : 'shake');
      if (d.ok) void showOwnRecordings(root);
    };
  });
  root.querySelectorAll<HTMLButtonElement>('[data-drop-item]').forEach(b => b.onclick = async () => {
    const x = items.find(y => y.id === +b.dataset.dropItem!);
    const video = x?.kind === 'video';
    if (!await modal({ title: uiText(video ? 'musicMsg.dropVideo' : 'musicMsg.dropPhoto'), icon: 'warn', ok: uiText('firstday.delete'),
      note: `${uiText(video ? 'musicMsg.loseVideo' : 'musicMsg.losePhoto',{date:x?.day ? ' ' + uiText('musicMsg.dated',{day:esc(day(x.day))}) : ''})}${x ? ` <a href="${esc(x.file)}&dl=1" download>${uiText('uiIk.eerstDownloaden')}</a>` : ''}` })) return;
    const d = await api('DELETE', `/api/me/media/${b.dataset.dropItem}`);
    toast(d.ok ? uiText('musicMsg.deleted') : uiText('uiIk.verwijderenLukteNiet'), 3000, d.ok ? 'nod' : 'shake');
    if (d.ok) void showOwnRecordings(root);
  });
}
