// Beheer → Bands → Verhuizen and Ontvangen (product V09 design §10, the
// server's moveapp.go). Outgoing: the lids' requests to approve, the key of
// the new server to check (one GET on this tap, rule 5), the files to hand
// over and the code a lid reads out. Incoming: the bundle and verhuisbrief
// with the verhuiscode, the first seat link for the band leader, and every
// statement the other admin sends back. Nothing travels by itself.
import { locale, t as uiText } from './i18n.ts';
import { api, esc, toast, arm, copy, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';

interface Req { id: number; band: string; state: string; target: string; at: number; public_redirect: boolean; wipe_now: boolean;
  asked_name?: string; agreed_name?: string; lids_agreed: number; approved_at?: number; target_key?: string; stop_asked_name?: string; move?: string; error?: string }
interface Move { move: string; role: 'source' | 'target'; state: string; peer: string; band: string; code?: string; code_kind?: string;
  files: string[]; waiting: string; request?: Req; accept_until?: number; settle_until?: number; done_at?: number }
interface Seat { id: number; name: string; tier: string }

const when = (s: number) => new Date(s * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hostOf = (o: string) => { try { return new URL(o).host } catch { return o } };
const T = (k: string, v?: Record<string, string>) => esc(uiText(k, v));
const STATE: Record<string, string> = { active: 'mva.state_active', wiped: 'mva.state_wiped', home: 'mva.state_home', declined: 'mva.state_declined', dropped: 'mva.state_dropped' };
const CODE: Record<string, string> = { verhuiscode: 'mva.code_verhuiscode', ontvangstcode: 'mva.code_ontvangstcode', weigeringscode: 'mva.code_weigeringscode' };
const LOADED: Record<string, string> = { ontvangstbewijs: 'mva.loaded_ontvangstbewijs', weigering: 'mva.loaded_weigering', vrijgave: 'mva.loaded_vrijgave', afbreking: 'mva.loaded_afbreking' };

async function adm<J = any>(method: string, path: string, body?: unknown): Promise<ApiRes<J>> {
  let r = await api<J>(method, path, body, true);
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth()) return r;
    r = await api<J>(method, path, body, true);
  }
  return r;
}

/** A raw request (the bundle upload, a file download), with the same guard and re-sign-in. */
async function raw(method: string, path: string, body?: Blob): Promise<Response> {
  const go = () => fetch(path, { method, body, credentials: 'same-origin', headers: { 'X-Akkoord': '1', ...(body ? { 'Content-Type': 'application/zip' } : {}) } });
  let r = await go();
  if (r.status === 403) {
    const j = await r.clone().json().catch(() => null);
    if (j?.reauth && await reauth()) r = await go();
  }
  return r;
}

async function download(move: string, name: string) {
  const r = await raw('GET', `/api/admin/moves/${encodeURIComponent(move)}/files/${encodeURIComponent(name)}`);
  if (!r.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); return }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = `${move.slice(0, 8)}-${name}`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function files(m: Move): string {
  return m.files.length ? `<div class="row mvFiles">${m.files.map(f => `<button class="sm" data-file="${esc(f)}" data-move="${esc(m.move)}">${icon('download')} ${esc(f)}</button>`).join('')}</div>` : '';
}

function reqCard(q: Req): string {
  const host = hostOf(q.target);
  const who = q.lids_agreed > 1 ? T('mva.twoLids', { a: q.asked_name || '?', b: q.agreed_name || '?' }) : T('mva.oneLid', { a: q.asked_name || '?' });
  const key = q.target_key ? `<p class="small" id="mvaKey${q.id}">${icon('check')} ${T('mva.keyChecked', { host, key: q.target_key })}</p>`
    : `<button class="sm" data-key="${q.id}">${icon('key')} ${T('mva.checkKey', { host })}</button>`;
  return `<div class="admcard mvaReq" data-req="${q.id}"><h3>${esc(q.band)} <span class="small">${T('mva.to', { host })}</span></h3>
    <p class="small">${T('mva.when', { when: when(q.at) })} · ${who} · ${q.public_redirect ? T('mvp.redirectOn') : T('mvp.redirectOff')} · ${q.wipe_now ? T('mvp.wipeOn') : T('mvp.wipeLater')}</p>
    ${q.error ? `<p class="small warn">${T('mvp.blockedNow')} ${esc(q.error)}</p>` : ''}
    <div class="row">${key}
    ${q.state === 'approved' ? `<span class="small">${T('mva.approvedFor', { when: when(q.at) })}</span>` : `<button class="sm" data-approve="${q.id}">${icon('check')} ${T('mva.approve', { when: when(q.at) })}</button>`}
    <button class="sm pri" data-now="${q.id}">${icon('move')} ${T('mva.now')}</button></div></div>`;
}

function moveCard(m: Move): string {
  const host = m.peer, stop = m.request?.stop_asked_name ? `<p class="small warn">${T('mvp.stopAsked', { name: m.request.stop_asked_name })}</p>` : '';
  let line = '', acts = '';
  switch (m.waiting) {
    case 'packing': line = T('mvp.packing'); break;
    case 'receipt':
      line = T('mva.sendOffer', { host });
      acts = `<button class="sm danger" data-abort="${esc(m.move)}">${icon('x')} ${T('mva.abort')}</button>`; break;
    case 'wipe': line = T('mva.released', { host }); break;
    case 'check': line = T('mva.checking'); acts = `<button class="sm" data-seats="${esc(m.move)}">${icon('link')} ${T('mva.seats')}</button><button class="sm danger" data-decline="${esc(m.move)}">${icon('x')} ${T('mva.decline')}</button>`; break;
    case 'release': line = T('mva.sendReceipt', { host }); break;
    default: line = STATE[m.state] ? T(STATE[m.state], { host }) : esc(m.state);
  }
  const code = m.code ? `<p class="mvaCode"><span class="small">${T(CODE[m.code_kind || ''] ?? 'mva.code')}</span> <b class="mono">${esc(m.code)}</b></p>` : '';
  return `<div class="admcard mvaMove" data-move-card="${esc(m.move)}" data-role="${m.role}" data-state="${esc(m.state)}"><h3>${esc(m.band || '?')} <span class="small">${T(m.role === 'source' ? 'mva.to' : 'mva.from', { host })}</span></h3>
    <p class="small">${line}</p>${stop}${code}${files(m)}${acts ? `<div class="row">${acts}</div>` : ''}<div class="mvaSeats" hidden></div></div>`;
}

export async function drawMoves(box: HTMLElement) {
  const r = await adm<{ origin: string; available: boolean; requests: Req[]; moves: Move[] }>('GET', '/api/admin/moves');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = ''; return }
  const { requests, moves, available } = r.j;
  // Open moves, and for two weeks the ended ones whose file the other admin still needs.
  const shown = (m: Move) => m.waiting !== 'done' || !!m.done_at && Date.now() / 1000 - m.done_at < 14 * 86400 && m.files.length > 0;
  const out = moves.filter(m => m.role === 'source' && shown(m)), inn = moves.filter(m => m.role === 'target' && shown(m));
  const reqs = requests.filter(q => q.state !== 'fenced');
  box.innerHTML = `<style>${css}</style><section id="admMoves"><h2>${T('mva.title')}</h2>
    ${available ? '' : `<p class="small warn">${T('mvp.unavailable')}</p>`}
    <details id="mvaOut"${reqs.length || out.length ? ' open' : ''}><summary>${T('mva.outHead')} ${reqs.length + out.length ? `<span class="pill">${reqs.length + out.length}</span>` : ''}</summary>
      ${reqs.map(reqCard).join('')}${out.map(moveCard).join('')}${reqs.length || out.length ? '' : `<p class="small">${T('mva.outNone')}</p>`}</details>
    <details id="mvaIn"${inn.length ? ' open' : ''}><summary>${T('mva.inHead')} ${inn.length ? `<span class="pill">${inn.length}</span>` : ''}</summary>
      ${inn.map(moveCard).join('')}
      <form class="admcard mvaReceive" id="mvaReceive"><h3>${T('mva.receiveHead')}</h3>
        <label>${T('mva.bundle')} <input type="file" id="mvaBundle" accept=".zip,application/zip" required></label>
        <label>${T('mva.offer')} <input type="file" id="mvaOffer" accept=".json,application/json" required></label>
        <label>${T('mva.offerCode')} <input id="mvaCode" class="mono" autocomplete="off" spellcheck="false" required placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"></label>
        <p class="small" id="mvaOfferKey"></p>
        <div class="row"><button type="button" class="sm" id="mvaCheckOld">${icon('key')} ${T('mva.checkOld')}</button><button class="pri" id="mvaGo">${icon('download')} ${T('mva.receive')}</button></div></form></details>
    <form class="admcard" id="mvaStatement"><h3>${T('mva.statementHead')}</h3><p class="small">${T('mva.statementLine')}</p>
      <label>${T('mva.file')} <input type="file" id="mvaFile" accept=".json,application/json" required></label>
      <label>${T('mva.code')} <input id="mvaStCode" class="mono" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"></label>
      <div class="row"><button class="pri">${icon('upload')} ${T('mva.load')}</button></div></form></section>`;
  const again = () => void drawMoves(box);
  const fail = (j: any) => toast(j?.error ? `${uiText('firstsub.failed')} ${j.error}` : uiText('firstsub.failed'), 7000, 'shake');
  const text = (id: string) => (box.querySelector('#' + id) as HTMLInputElement).value.trim();
  const fileText = async (id: string) => { const f = (box.querySelector('#' + id) as HTMLInputElement).files?.[0]; return f ? await f.text() : '' };

  box.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b || b.closest('#mvaStatement') || b.id === 'mvaGo' || b.id === 'mvaCheckOld') return;
    const d = b.dataset;
    if (d.file && d.move) { await download(d.move, d.file); return }
    if (d.copy) { b.textContent = await copy(d.copy) ? uiText('moved.copied') : uiText('moved.copyFailed'); return }
    if (d.key) {
      b.disabled = true;
      const res = await adm<{ key: string; host: string }>('POST', `/api/admin/move-requests/${d.key}/key`);
      if (!res.ok) { b.disabled = false; toast(uiText('mva.keyFailed', { host: (res.j as any)?.host ?? '' }), 7000, 'shake'); return }
      again(); return;
    }
    if (d.approve || d.now) arm(b, d.now ? uiText('mva.nowSure') : uiText('mva.approveSure'), async () => {
      const res = await adm('POST', `/api/admin/move-requests/${d.approve || d.now}/approve`, { now: !!d.now });
      if (!res.ok) { fail(res.j); again(); return }
      toast(d.now ? uiText('mva.nowToast') : uiText('mva.approvedToast'), 6000, 'nod'); again();
    });
    if (d.abort) arm(b, uiText('mva.abortSure'), async () => {
      const res = await adm('POST', `/api/admin/moves/${d.abort}/abort`);
      if (!res.ok) { fail(res.j); return }
      toast(uiText('mva.abortToast'), 7000, 'nod'); again();
    });
    if (d.decline) arm(b, uiText('mva.declineSure'), async () => {
      const res = await adm('POST', `/api/admin/moves/${d.decline}/decline`, { reason: 'wrong' });
      if (!res.ok) { fail(res.j); return }
      toast(uiText('mva.declineToast'), 7000, 'nod'); again();
    });
    if (d.seats) { const at = b.closest('.admcard')!.querySelector<HTMLElement>('.mvaSeats')!; at.hidden = false; await seats(d.seats, at) }
    if (d.seat && d.seatMove) {
      b.disabled = true;
      const res = await adm<{ url: string }>('POST', `/api/admin/moves/${d.seatMove}/seats/${d.seat}`);
      if (!res.ok) { b.disabled = false; fail(res.j); return }
      b.closest('li')!.insertAdjacentHTML('beforeend', `<span class="mono small mvaLink">${esc(res.j.url)}</span><button type="button" class="sm" data-copy="${esc(res.j.url)}">${icon('copy')} ${T('moved.copy')}</button>`);
      b.remove();
    }
  };

  box.querySelector<HTMLButtonElement>('#mvaCheckOld')!.onclick = async () => {
    const offer = await fileText('mvaOffer'), out = box.querySelector<HTMLElement>('#mvaOfferKey')!;
    if (!offer) { out.textContent = uiText('mva.pickOffer'); return }
    const res = await adm<{ key: string; host: string; match: boolean }>('POST', '/api/admin/moves/key', { offer });
    out.innerHTML = !res.ok ? T('mva.keyFailed', { host: (res.j as any)?.host ?? '' })
      : res.j.match ? `${icon('check')} ${T('mva.oldMatch', { host: res.j.host, key: res.j.key })}` : `${icon('warn')} ${T('mva.oldNoMatch', { host: res.j.host })}`;
  };
  box.querySelector<HTMLFormElement>('#mvaReceive')!.onsubmit = async e => {
    e.preventDefault();
    const go = box.querySelector<HTMLButtonElement>('#mvaGo')!;
    const bundle = (box.querySelector('#mvaBundle') as HTMLInputElement).files?.[0];
    const offer = await fileText('mvaOffer');
    if (!bundle || !offer) return;
    go.disabled = true; go.textContent = uiText('mva.uploading');
    const up = await raw('PUT', '/api/admin/moves/upload', bundle);
    const uj = await up.json().catch(() => null);
    if (!up.ok || !uj?.upload) { go.disabled = false; go.textContent = uiText('mva.receive'); fail(uj); return }
    const res = await adm<{ move: string; seats: Seat[] }>('POST', '/api/admin/moves/receive', { upload: uj.upload, offer, code: text('mvaCode') });
    go.disabled = false; go.textContent = uiText('mva.receive');
    if (!res.ok) { toast((res.j as any)?.error?.includes?.('code') ? uiText('mva.wrongCode') : `${uiText('firstsub.failed')} ${(res.j as any)?.error ?? ''}`, 8000, 'shake'); return }
    toast(uiText('mva.receivedToast'), 7000, 'nod');
    await drawMoves(box);
    const card = box.querySelector<HTMLElement>(`[data-move-card="${CSS.escape(res.j.move)}"] .mvaSeats`);
    if (card) { card.hidden = false; await seats(res.j.move, card) }
  };
  box.querySelector<HTMLFormElement>('#mvaStatement')!.onsubmit = async e => {
    e.preventDefault();
    const file = await fileText('mvaFile');
    if (!file) return;
    const res = await adm<{ kind: string; state: string }>('POST', '/api/admin/moves/statement', { file, code: text('mvaStCode') });
    if (!res.ok) { toast((res.j as any)?.file === false ? uiText('mva.notStatement') : res.status === 409 ? uiText('mva.wrongCode') : uiText('firstsub.failed'), 8000, 'shake'); return }
    toast(LOADED[res.j.kind] ? uiText(LOADED[res.j.kind]) : uiText('mva.load'), 8000, 'nod'); again();
  };
}

async function seats(move: string, at: HTMLElement) {
  const r = await adm<{ seats: Seat[]; claimed_lid: boolean }>('GET', `/api/admin/moves/${move}/seats`);
  if (!r.ok) { at.textContent = uiText('firstsub.failed'); return }
  at.innerHTML = r.j.claimed_lid ? `<p class="small">${T('mva.lidIn')}</p>`
    : `<p class="small">${T('mva.firstSeat')}</p><ul class="mvaSeatList">${r.j.seats.filter(s => s.tier === 'lid').map(s => `<li><span class="grow">${esc(s.name)}</span>
      <button type="button" class="sm" data-seat="${s.id}" data-seat-move="${esc(move)}">${icon('link')} ${T('mva.seatLink')}</button></li>`).join('')}</ul>`;
}

const css = `
#admMoves{display:grid;gap:10px;margin-bottom:14px}
#admMoves details>summary{cursor:pointer;font-weight:600;padding:6px 0}
#admMoves .admcard{display:grid;gap:8px;margin:8px 0}
#admMoves label{display:grid;gap:4px}
#admMoves input:not([type=file]){width:100%}
#admMoves .mvaCode b{letter-spacing:.04em;word-break:break-all}
#admMoves .mvaSeatList{list-style:none;padding:0;display:grid;gap:6px}
#admMoves .mvaSeatList li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#admMoves .mvaLink{word-break:break-all;flex:1 1 100%}
#admMoves .grow{flex:1}
`;
