// Verhuizen (Band → Instellingen → Gegevens; product V09 design §10, the
// server's moveapp.go). A lid asks to move the band to another Akkoord
// server, a second lid agrees, the admin approves; at the moment the band is
// read-only here and the admins hand the files over. On the new server a lid
// checks that everything is there (Klopt alles?), reads the code to the old
// admin, and once the band lives there makes the old links again with one
// tap each (Opnieuw delen). Only lids see this section.
import { locale, t as uiText } from './i18n.ts';
import { esc, api, toast, arm, may, app, copy } from './core.ts';
import { icon } from './icons.ts';
import { bindDateWords } from './datewords.ts';

interface Req {
  id: number; state: 'asked' | 'agreed' | 'approved' | 'fenced'; target: string; at: number; public_redirect: boolean; wipe_now: boolean;
  asked_by?: number; asked_name?: string; agreed_name?: string; lids_agreed: number; approved_at?: number; stop_asked_by?: number; stop_asked_name?: string; error?: string;
}
interface MoveView { move: string; role: 'source' | 'target'; state: string; peer: string; peer_origin: string; code?: string; code_kind?: string }
interface Preview { go: Record<string, number>; stay: Record<string, number>; blocked: Record<string, number> }
interface State { available: boolean; origin: string; lids: number; me: number; request: Req | null; move?: MoveView; intents?: number; preview?: Preview; own?: number; page_wait?: boolean }
interface Intent { id: number; kind: string; title: string; day?: string; for?: string; audience?: string; until?: number }

const when = (s: number) => new Date(s * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hostOf = (o: string) => { try { return new URL(o).host } catch { return o } };
const bandName = () => app.me?.workspace?.name ?? '';

// The preview's counts, in the server's order, each with its line.
const GO: Record<string, string> = { songs: 'mvp.go_songs', versions: 'mvp.go_versions', setlists: 'mvp.go_setlists', recordings: 'mvp.go_recordings',
  photos: 'mvp.go_photos', videos: 'mvp.go_videos', events: 'mvp.go_events', people: 'mvp.go_people' };
const STAY: Record<string, string> = { private_recordings: 'mvp.stay_private_recordings', unshared_media: 'mvp.stay_unshared_media', personal: 'mvp.stay_personal',
  active_links: 'mvp.stay_active_links', public_surfaces: 'mvp.stay_public_surfaces', cross_band: 'mvp.stay_cross_band', left_out: 'mvp.stay_left_out' };
const BLOCK: Record<string, string> = { missing: 'mvp.block_missing', unsupported: 'mvp.block_unsupported', departures: 'mvp.block_departures', reclaims: 'mvp.block_reclaims',
  closures: 'mvp.block_closures', tier_changes: 'mvp.block_tier_changes', uploads: 'mvp.block_uploads', jobs: 'mvp.block_jobs' };

/** Why a request could not start at its moment, in words (the server keeps
 * "blocked: missing 2, uploads 1", "update: there" or a packing error). */
export function blockedText(err: string, host: string): string {
  if (err === 'update: there') return uiText('mvp.updateThere', { host });
  if (err === 'update: here') return uiText('mvp.updateHere');
  if (err.startsWith('blocked: ')) return err.slice(9).split(', ').map(kv => { const [k, n] = kv.split(' '); return BLOCK[k] ? uiText(BLOCK[k], { n: n ?? '' }) : '' }).filter(Boolean).join(' · ');
  return uiText('mvp.blockedOther');
}

function counts(keys: Record<string, string>, m: Record<string, number> | undefined): string {
  return Object.keys(keys).filter(k => (m?.[k] ?? 0) > 0).map(k => `<li data-count="${k}">${esc(uiText(keys[k], { n: String(m![k]) }))}</li>`).join('');
}

/** A local date and time for the datetime-local field, an hour from now by default. */
function localInput(s: number): string {
  const d = new Date(s * 1000), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function codeBox(code: string, host: string, kind: string): string {
  return `<div class="mvCode" id="mvCode"><span class="small">${esc(uiText(kind === 'ontvangstcode' ? 'mvp.readReceipt' : 'mvp.readOffer', { host }))}</span>
    <b class="mono" id="mvCodeVal">${code.split('-').map(esc).join('-<wbr>')}</b></div>`;
}

export async function movePane(box: HTMLElement | null) {
  // Je gegevens, where the section lives, is drawn only for a lid (setGroups).
  if (!box) return;
  if (!may('beheer')) { box.innerHTML = ''; return }
  if (!document.getElementById('moveCSS')) { const st = document.createElement('style'); st.id = 'moveCSS'; st.textContent = moveCSS; document.head.append(st) }
  const r = await api<State>('GET', '/api/band/verhuizen', undefined, true);
  if (!r.ok) { box.innerHTML = ''; return }
  const s = r.j, q = s.request, mv = s.move;
  let body = '';
  if (mv?.role === 'target' && mv.state === 'received') {
    body = `<div class="mvCard" id="mvKlopt"><p><b>${esc(uiText('mvp.checkHead'))}</b> ${esc(uiText('mvp.checkLine'))}</p>
      <div class="row"><button class="pri" id="mvYes">${icon('check')} ${esc(uiText('mvp.yes'))}</button><button id="mvNo">${icon('undo')} ${esc(uiText('mvp.no'))}</button></div>
      <form id="mvNoForm" hidden><p class="small">${esc(uiText('mvp.noWhat'))}</p>
        <label><input type="radio" name="mvWhy" value="incomplete" checked> ${esc(uiText('mvp.why_incomplete'))}</label>
        <label><input type="radio" name="mvWhy" value="wrong"> ${esc(uiText('mvp.why_wrong'))}</label>
        <label><input type="radio" name="mvWhy" value="band_said_no"> ${esc(uiText('mvp.why_band_said_no'))}</label>
        <label class="mvField"><span class="small">${esc(uiText('mvp.noLine'))}</span><input id="mvNoLine" maxlength="200"></label>
        <p class="small">${esc(uiText('mvp.noStays', { host: mv.peer }))}</p>
        <div class="row"><button class="danger" id="mvNoGo" type="button">${icon('undo')} ${esc(uiText('mvp.noGo'))}</button></div></form></div>`;
  } else if (mv?.role === 'target' && mv.state === 'accepted') {
    body = `${mv.code ? codeBox(mv.code, mv.peer, 'ontvangstcode') : ''}<p class="small" id="mvState">${esc(uiText('moved.waitOld', { host: mv.peer }))}</p>`;
  } else if (mv?.role === 'target' && mv.state === 'home' && (s.intents ?? 0) > 0) {
    body = `<p id="mvState"><b>${esc(uiText('mvp.homeHead', { band: bandName() }))}</b> ${esc(uiText('mvp.homeLine', { host: mv.peer }))}</p>
      <h4>${esc(uiText('mvp.relinkHead'))}</h4><ul class="mvIntents" id="mvIntents"><li class="small">…</li></ul>
      ${left(mv.peer)}`;
  } else if (mv?.role === 'source' && mv.state === 'fenced') {
    body = `<p id="mvState">${esc(uiText('mvp.fenced', { host: mv.peer }))}</p>
      ${mv.code ? codeBox(mv.code, mv.peer, 'verhuiscode') : `<p class="small">${esc(uiText('mvp.packing'))}</p>`}
      ${q?.stop_asked_by ? `<p class="small" id="mvStopAsked">${esc(uiText('mvp.stopAsked', { name: q.stop_asked_name || '?' }))}</p>`
        : `<div class="row"><button id="mvStop">${icon('x')} ${esc(uiText('mvp.askStop'))}</button></div>`}`;
  } else if (q && q.state === 'asked') {
    const mine = q.asked_by === s.me;
    body = `<p id="mvState">${esc(uiText('mvp.askedBy', { name: q.asked_name || '?', band: bandName(), host: hostOf(q.target), when: when(q.at) }))}</p>
      ${terms(q)}
      <div class="row">${mine ? `<span class="small">${esc(uiText('mvp.waitSecond'))}</span><button id="mvOff">${icon('x')} ${esc(uiText('mvp.off'))}</button>`
        : `<button class="pri" id="mvAgree">${icon('check')} ${esc(uiText('mvp.agree'))}</button><button id="mvOff">${icon('x')} ${esc(uiText('mvp.notNow'))}</button>`}</div>
      ${preview(s)}`;
  } else if (q) {
    body = `<p id="mvState">${esc(uiText(q.state === 'approved' ? 'mvp.approved' : 'mvp.agreed', { band: bandName(), host: hostOf(q.target), when: when(q.at) }))}</p>
      ${terms(q)}${q.error ? `<p class="small warn" id="mvErr">${esc(uiText('mvp.blockedNow'))} ${esc(blockedText(q.error, hostOf(q.target)))}</p>` : ''}
      <div class="row"><button id="mvOff">${icon('x')} ${esc(uiText('mvp.stop'))}</button></div>`;
  } else if (!s.available) {
    body = `<p class="small" id="mvState">${esc(uiText('mvp.unavailable'))}</p>`;
  } else {
    const blocked = counts(BLOCK, s.preview?.blocked);
    body = `<p class="small">${esc(uiText('mvp.intro', { band: bandName() }))}</p>
      <form id="mvAsk" class="mvForm">
        <label class="mvField"><span>${esc(uiText('mvp.to'))}</span><input id="mvTarget" required placeholder="nieuw.example" autocomplete="off" spellcheck="false" inputmode="url"></label>
        ${preview(s)}
        <div class="mvField"><label for="mvAt">${esc(uiText('mvp.when'))}</label><input id="mvAt" type="datetime-local" required aria-describedby="mvAtWords" value="${localInput(Math.ceil(Date.now() / 3600000 + 1) * 3600)}"><span class="small mvWords" id="mvAtWords"></span></div>
        <label><input type="checkbox" id="mvRedirect" checked> ${esc(uiText('mvp.redirect'))}</label>
        <label><input type="checkbox" id="mvWipe"> ${esc(uiText('mvp.wipeNow'))}</label>
        ${blocked ? `<div class="mvBlocked" id="mvBlocked"><b>${esc(uiText('mvp.blockedHead'))}</b><ul class="small">${blocked}</ul></div>` : ''}
        <p class="small">${esc(uiText('mvp.after'))}${s.lids > 1 ? ' ' + esc(uiText('mvp.secondLid')) : ''}</p>
        <div class="row"><button class="pri" id="mvGo" type="submit">${icon('move')} ${esc(uiText('mvp.ask'))}</button></div></form>`;
  }
  // Moved here: the old server's followers get their last mail once the band page is public here.
  const wait = s.page_wait && mv ? `<p class="mvWait" id="mvPageWait">${esc(uiText('mvp.pageWait', { band: bandName(), host: mv.peer }))}
    <a class="btn sm" href="/band/bandpagina">${icon('globe')} ${esc(uiText('mvp.pageWaitGo'))}</a></p>` : '';
  box.innerHTML = `<section id="verhuizen"><h3 id="mvH">${esc(uiText('mvp.title'))}</h3>${wait}${body}</section>`;
  if (document.getElementById('mvIntents')) void drawIntents(box);
  const done = (msg: string) => { toast(msg, 6000, 'nod'); void movePane(box) };
  const fail = (j: any) => toast(j?.error === 'resting' ? uiText('mvp.err_resting') : j?.error?.includes?.('this server') ? uiText('mvp.err_self') : uiText('firstsub.failed'), 5000, 'shake');
  const ask = box.querySelector<HTMLFormElement>('#mvAsk');
  bindDateWords(box.querySelector<HTMLInputElement>('#mvAt'), box.querySelector<HTMLElement>('#mvAtWords'));
  if (ask) ask.onsubmit = e => {
    e.preventDefault();
    const b = $b('mvGo');
    arm(b, uiText('mvp.askSure'), async () => {
      const at = Math.round(new Date((box.querySelector('#mvAt') as HTMLInputElement).value).getTime() / 1000);
      const res = await api('POST', '/api/band/verhuizen', { target: (box.querySelector('#mvTarget') as HTMLInputElement).value, at,
        public_redirect: (box.querySelector('#mvRedirect') as HTMLInputElement).checked, wipe_now: (box.querySelector('#mvWipe') as HTMLInputElement).checked }, true);
      if (!res.ok) { fail(res.j); return }
      done(res.j.request?.state === 'asked' ? uiText('mvp.askedToast') : uiText('mvp.agreedToast'));
    });
  };
  const on = (id: string, f: (b: HTMLButtonElement) => void) => { const b = box.querySelector<HTMLButtonElement>('#' + id); if (b) b.onclick = () => f(b) };
  on('mvAgree', b => arm(b, uiText('mvp.agreeSure'), async () => {
    const res = await api('POST', '/api/band/verhuizen/akkoord', undefined, true);
    if (!res.ok) { fail(res.j); return }
    done(uiText('mvp.agreedToast'));
  }));
  on('mvOff', b => arm(b, uiText('uiBand.echtNiet'), async () => {
    const res = await api('DELETE', '/api/band/verhuizen', undefined, true);
    if (!res.ok) { fail(res.j); return }
    done(uiText('mvp.offToast'));
  }));
  on('mvStop', b => arm(b, uiText('mvp.askStopSure'), async () => {
    const res = await api('DELETE', '/api/band/verhuizen', undefined, true);
    if (!res.ok) { fail(res.j); return }
    done(uiText('mvp.stopAskedToast'));
  }));
  on('mvYes', b => arm(b, uiText('mvp.yesSure'), async () => {
    const res = await api('POST', '/api/band/verhuizen/klopt', undefined, true);
    if (!res.ok) { fail(res.j); return }
    done(uiText('mvp.yesToast'));
  }));
  on('mvNo', () => { const f = box.querySelector<HTMLElement>('#mvNoForm')!; f.hidden = !f.hidden });
  on('mvNoGo', b => arm(b, uiText('mvp.noSure'), async () => {
    const reason = (box.querySelector('input[name=mvWhy]:checked') as HTMLInputElement)?.value || 'incomplete';
    const res = await api('POST', '/api/band/verhuizen/klopt-niet', { reason, line: (box.querySelector('#mvNoLine') as HTMLInputElement).value }, true);
    if (!res.ok) { fail(res.j); return }
    toast(uiText('mvp.noToast', { host: mv?.peer ?? '' }), 8000, 'nod');
    setTimeout(() => location.reload(), 900);
  }));
  function $b(id: string) { return box.querySelector<HTMLButtonElement>('#' + id)! }
}

function terms(q: Req): string {
  const parts = [q.public_redirect ? uiText('mvp.redirectOn') : uiText('mvp.redirectOff'), q.wipe_now ? uiText('mvp.wipeOn') : uiText('mvp.wipeLater')];
  return `<p class="small" id="mvTerms">${parts.map(esc).join(' · ')}</p>`;
}

function preview(s: State): string {
  const p = s.preview;
  if (!p) return '';
  const go = counts(GO, p.go), stay = counts(STAY, p.stay);
  return `<div class="mvPreview" id="mvPreview"><div><b>${esc(uiText('mvp.goes'))}</b><ul class="small">${go || `<li>${esc(uiText('mvp.nothing'))}</li>`}</ul></div>
    <div><b>${esc(uiText('mvp.stays'))}</b><ul class="small">${stay || `<li>${esc(uiText('mvp.nothing'))}</li>`}</ul>
    ${s.own ? `<p class="small">${esc(uiText('mvp.ownGo', { n: String(s.own) }))}</p>` : ''}</div></div>`;
}

/** What stayed on the old server, for the new home. */
function left(host: string): string {
  return `<details class="mvLeft" id="mvLeft"><summary>${esc(uiText('mvp.leftHead'))}</summary><p class="small">${esc(uiText('mvp.leftLine', { host }))}</p></details>`;
}

const KIND: Record<string, string> = { song: 'mvp.kind_song', grips: 'mvp.kind_grips', setlist: 'mvp.kind_setlist', lesbrief: 'mvp.kind_lesbrief', gigbrief: 'mvp.kind_gigbrief', podiumplan: 'mvp.kind_podiumplan', kijklink: 'mvp.kind_kijklink' };

async function drawIntents(box: HTMLElement) {
  const ul = box.querySelector<HTMLElement>('#mvIntents');
  if (!ul) return;
  const r = await api<{ intents: Intent[] }>('GET', '/api/band/opnieuw-delen', undefined, true);
  if (!r.ok) { ul.innerHTML = `<li class="small">${esc(uiText('firstsub.failed'))}</li>`; return }
  if (!r.j.intents.length) { void movePane(box); return }
  ul.innerHTML = r.j.intents.map(x => `<li data-intent="${x.id}"><span class="grow"><b>${esc(uiText(KIND[x.kind] ?? x.kind))}</b> · ${esc(x.title || x.day || '')}${x.for ? ` · ${esc(uiText('mvp.for', { name: x.for }))}` : ''}</span>
    <button class="sm pri" data-reshare="${x.id}">${icon('link')} ${esc(uiText('mvp.reshare'))}</button><button class="sm" data-drop="${x.id}">${esc(uiText('mvp.drop'))}</button></li>`).join('');
  ul.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const li = b.closest<HTMLElement>('li')!;
    if (b.dataset.reshare) {
      b.disabled = true;
      const res = await api<{ path: string; url?: string }>('POST', `/api/band/opnieuw-delen/${b.dataset.reshare}`, undefined, true);
      if (!res.ok) { b.disabled = false; toast(uiText('firstsub.failed'), 4000, 'shake'); return }
      const url = res.j.url || location.origin + res.j.path;
      li.innerHTML = `<span class="grow">${li.querySelector('span')!.innerHTML}<br><span class="small mono mvNew">${esc(url)}</span></span><button class="sm" data-copy="${esc(url)}">${icon('copy')} ${esc(uiText('moved.copy'))}</button>`;
      li.dataset.made = '1';
      return;
    }
    if (b.dataset.copy) { b.innerHTML = esc(await copy(b.dataset.copy) ? uiText('moved.copied') : uiText('moved.copyFailed')); return }
    if (b.dataset.drop) arm(b, uiText('mvp.dropSure'), async () => {
      const res = await api('DELETE', `/api/band/opnieuw-delen/${b.dataset.drop}`, undefined, true);
      if (!res.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); return }
      li.remove();
      if (!ul.querySelector('li')) void movePane(box);
    });
  };
}

export const moveCSS = `
#verhuizen .row{margin:8px 0}
#verhuizen .mvForm{display:grid;gap:10px}
#verhuizen .mvField{display:grid;gap:4px}
#verhuizen .mvField input{width:100%}
#verhuizen .mvWords{color:var(--mut);min-height:1.3em}
#verhuizen .mvPreview{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
#verhuizen .mvPreview ul,#verhuizen .mvBlocked ul{margin:4px 0 0;padding-left:18px}
#verhuizen .mvBlocked{border-left:3px solid var(--warn,#c80);padding:4px 10px}
#verhuizen .mvWait{border-left:3px solid var(--acc,#954627);padding:4px 10px;display:grid;gap:8px;justify-items:start}
#verhuizen .mvCode{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;margin:8px 0}
#verhuizen .mvCode b{font-size:1.15em;letter-spacing:.04em}
#verhuizen .mvCard{padding:12px;border:1px solid var(--line);border-radius:12px;display:grid;gap:8px}
#verhuizen #mvNoForm{display:grid;gap:6px}
#verhuizen #mvNoForm[hidden]{display:none}
#verhuizen .mvIntents{list-style:none;padding:0;display:grid;gap:6px}
#verhuizen .mvIntents li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#verhuizen .mvIntents .grow{flex:1 1 200px;min-width:0}
#verhuizen .mvNew{word-break:break-all}
`;
