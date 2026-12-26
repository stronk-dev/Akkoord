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
import { blockedText } from './movepane.ts';

interface Req { id: number; band: string; state: string; target: string; at: number; public_redirect: boolean; wipe_now: boolean;
  asked_name?: string; agreed_name?: string; lids_agreed: number; approved_at?: number; target_key?: string; stop_asked_name?: string; move?: string; error?: string; update?: 'here' | 'there'; target_version?: string }
interface Move { move: string; role: 'source' | 'target'; state: string; peer: string; band: string; code?: string; code_kind?: string;
  files: string[]; waiting: string; request?: Req; accept_until?: number; settle_until?: number; done_at?: number;
  direct?: Direct | null; direct_can?: boolean; inbox?: Inbox[] }
interface Seat { id: number; name: string; tier: string }
// The direct hand-off (V16, the server's movedirect.go).
interface Send { state: 'sending' | 'sent' | 'failed'; have?: number; size?: number; error?: string; sent: string[] }
interface Direct { host: string; key: string; can_send: boolean; send?: Send }
interface Inbox { kind: string; received_at: number; needs_code: boolean }
interface Expected { id: number; host: string; key: string; expires?: number; offer: { move: string; band: string; accept_until: number } | null;
  bundle: { have: number; size: number; complete: boolean } }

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

/** A receive that failed: a wrong code, another version, or the server's reason. */
function receiveFail(j: any): string {
  const e = String(j?.error ?? '');
  if (e.includes('code')) return uiText('mva.wrongCode');
  if (e.includes('schema')) return uiText('mva.schemaSkew');
  return `${uiText('firstsub.failed')} ${e}`;
}

function reqCard(q: Req): string {
  const host = hostOf(q.target);
  const who = q.lids_agreed > 1 ? T('mva.twoLids', { a: q.asked_name || '?', b: q.agreed_name || '?' }) : T('mva.oneLid', { a: q.asked_name || '?' });
  // After an update the admin checks again: the check also compares the versions.
  const key = (q.target_key ? `<p class="small" id="mvaKey${q.id}">${icon('check')} ${T('mva.keyChecked', { host, key: q.target_key })}</p>` : '')
    + (!q.target_key || q.update ? `<button class="sm" data-key="${q.id}">${icon('key')} ${T('mva.checkKey', { host })}</button>` : '');
  return `<div class="admcard mvaReq" data-req="${q.id}"><h3>${esc(q.band)} <span class="small">${T('mva.to', { host })}</span></h3>
    <p class="small">${T('mva.when', { when: when(q.at) })} · ${who}</p>
    <p class="small mvaTerms">${q.public_redirect ? T('mvp.redirectOn') : T('mvp.redirectOff')} · ${q.wipe_now ? T('mvp.wipeOn') : T('mvp.wipeLater')}</p>
    ${q.update ? `<p class="small warn" id="mvaUpdate${q.id}">${icon('warn')} ${T(q.update === 'there' ? 'mva.updateThere' : 'mva.updateHere', { host, version: q.target_version || '?' })}</p>` : ''}
    ${q.error ? `<p class="small warn" id="mvaErr${q.id}">${T('mvp.blockedNow')} ${esc(blockedText(q.error, host))}${q.error.startsWith('blocked: ') || q.error.startsWith('update: ') ? '' : ` <span class="mono">${esc(q.error)}</span>`}</p>` : ''}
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
    case 'check': line = T('mva.checking'); acts = `<button class="sm danger" data-decline="${esc(m.move)}">${icon('x')} ${T('mva.decline')}</button>`; break;
    case 'release': line = T('mva.sendReceipt', { host }); break;
    default: line = STATE[m.state] ? T(STATE[m.state], { host }) : esc(m.state);
  }
  const code = m.code ? `<p class="mvaCode"><span class="small">${T(CODE[m.code_kind || ''] ?? 'mva.code')}</span> <b class="mono">${m.code.split('-').map(esc).join('-<wbr>')}</b></p>` : '';
  return `<div class="admcard mvaMove" data-move-card="${esc(m.move)}" data-role="${m.role}" data-state="${esc(m.state)}"><h3>${esc(m.band || '?')} <span class="small">${T(m.role === 'source' ? 'mva.to' : 'mva.from', { host })}</span></h3>
    <p class="small">${line}</p>${stop}${code}${files(m)}${acts ? `<div class="row">${acts}</div>` : ''}${direct(m)}<div class="mvaSeats" hidden></div></div>`;
}

const mb = (n = 0) => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} kB` : `${(n / 1e6).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`;
const CODE_PH = 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX';
const ARRIVED: Record<string, string> = { ontvangstbewijs: 'mvd.arrived_ontvangstbewijs', weigering: 'mvd.arrived_weigering', vrijgave: 'mvd.arrived_vrijgave', afbreking: 'mvd.arrived_afbreking' };
const APPLY: Record<string, string> = { vrijgave: 'mvd.apply_vrijgave', afbreking: 'mvd.apply_afbreking' };
const KIND: Record<string, string> = { verhuisbrief: 'mvd.kind_verhuisbrief', bundle: 'mvd.kind_bundle', ontvangstbewijs: 'mvd.kind_ontvangstbewijs',
  vrijgave: 'mvd.kind_vrijgave', weigering: 'mvd.kind_weigering', afbreking: 'mvd.kind_afbreking' };
const FAILED: Record<string, string> = { not_expected: 'mvd.failed_not_expected', unreachable: 'mvd.failed_unreachable', refused: 'mvd.failed_refused',
  conflict: 'mvd.failed_conflict', too_large: 'mvd.failed_too_large', no_bundle: 'mvd.failed_no_bundle' };

/** Rechtstreeks versturen: the address of the other server for this move, Versturen, and what arrived from there. */
function direct(m: Move): string {
  const d = m.direct, host = m.peer, mv = esc(m.move);
  const inbox = (m.inbox ?? []).map(it => `<div class="mvdIn" data-inbox="${esc(it.kind)}"><p class="small"><b>${icon('download')} ${T(ARRIVED[it.kind] ?? 'mvd.apply', { host })}</b></p>
    <div class="row">${it.needs_code ? `<input class="mono" data-inbox-code="${esc(it.kind)}" autocomplete="off" spellcheck="false" aria-label="${T('mva.code')}" placeholder="${CODE_PH}">` : ''}
    <button type="button" class="sm pri" data-apply="${esc(it.kind)}" data-apply-move="${mv}">${icon('check')} ${T(it.needs_code ? 'mvd.apply' : APPLY[it.kind] ?? 'mvd.apply')}</button></div></div>`).join('');
  if (!d) {
    if (!m.direct_can) return inbox;
    return `${inbox}<details class="mvdLink"><summary>${icon('send')} ${T('mvd.head')}</summary><p class="small">${T('mvd.line')}</p>
      <div class="row"><input data-link-origin="${mv}" autocomplete="off" spellcheck="false" aria-label="${T('mvd.address')}" placeholder="${T('mvd.addressPh')}">
      <button type="button" class="sm" data-link="${mv}">${icon('link')} ${T('mvd.connect')}</button></div></details>`;
  }
  const snd = d.send;
  let status = '';
  if (snd?.state === 'sending') status = `<p class="small" data-send-state="sending">${T('mvd.sending')}${snd.size ? ` · ${T('mvd.bundleIn', { have: mb(snd.have), size: mb(snd.size) })}` : ''}</p>`;
  else if (snd?.state === 'sent') status = `<p class="small" data-send-state="sent">${icon('check')} ${T('mvd.sent', { what: snd.sent.map(k => uiText(KIND[k] ?? 'mvd.kind_bundle')).join(', '), host: d.host })}</p>`;
  else if (snd?.state === 'failed') status = `<p class="small warn" data-send-state="failed">${icon('warn')} ${T(FAILED[snd.error || ''] ?? 'mvd.failed_refused', { host: d.host })}</p>`;
  return `${inbox}<div class="mvdLinked"><p class="small">${icon('link')} ${T('mvd.linked', { host: d.host, key: d.key })}</p>${status}
    <div class="row">${d.can_send ? `<button type="button" class="sm${snd?.state === 'sent' || m.inbox?.length ? '' : ' pri'}" data-send="${mv}"${snd?.state === 'sending' ? ' disabled' : ''}>${icon('send')} ${T('mvd.send', { host: d.host })}</button>` : ''}
    <button type="button" class="sm" data-unlink="${mv}">${icon('x')} ${T('mvd.unlink')}</button></div></div>`;
}

function expectedCard(e: Expected): string {
  let body: string;
  if (!e.offer) body = `<p class="small">${T('mvd.wait', { host: e.host, key: e.key })}</p>`;
  else {
    const b = e.bundle;
    body = `<p class="small">${T('mvd.offer', { band: e.offer.band, host: e.host })} · ${b.complete ? T('mvd.bundleDone') : T('mvd.bundleIn', { have: mb(b.have), size: mb(b.size) })}</p>
      ${b.complete ? `<label>${T('mva.offerCode')} <input class="mono" data-exp-code="${e.id}" autocomplete="off" spellcheck="false" placeholder="${CODE_PH}"></label>
      <div class="row"><button type="button" class="pri" data-exp-receive="${e.id}">${icon('download')} ${T('mva.receive')}</button></div>` : ''}`;
  }
  return `<div class="admcard mvdExpected" data-expected="${e.id}"><h3>${T('mvd.inCard', { host: e.host })}</h3>${body}
    <div class="row"><button type="button" class="sm" data-exp-drop="${e.id}">${icon('x')} ${T('mvd.drop')}</button></div></div>`;
}

export async function drawMoves(box: HTMLElement) {
  const r = await adm<{ origin: string; available: boolean; requests: Req[]; moves: Move[]; expected?: Expected[] }>('GET', '/api/admin/moves');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = ''; return }
  const { requests, moves, available } = r.j, expected = r.j.expected ?? [];
  const keepOpen = new Set([...box.querySelectorAll<HTMLDetailsElement>('details[id]')].filter(d => d.open).map(d => d.id));
  // Open moves, and for two weeks the ended ones whose file the other admin still needs.
  const shown = (m: Move) => m.waiting !== 'done' || !!m.done_at && Date.now() / 1000 - m.done_at < 14 * 86400 && m.files.length > 0;
  const out = moves.filter(m => m.role === 'source' && shown(m)), inn = moves.filter(m => m.role === 'target' && shown(m));
  const reqs = requests.filter(q => q.state !== 'fenced');
  box.innerHTML = `<style>${css}</style><section id="admMoves"><h2>${T('mva.title')}</h2>
    ${available ? '' : `<p class="small warn">${T('mvp.unavailable')}</p>`}
    <details id="mvaOut"${reqs.length || out.length ? ' open' : ''}><summary>${T('mva.outHead')} ${reqs.length + out.length ? `<span class="pill">${reqs.length + out.length}</span>` : ''}</summary>
      ${reqs.map(reqCard).join('')}${out.map(moveCard).join('')}${reqs.length || out.length ? '' : `<p class="small">${T('mva.outNone')}</p>`}</details>
    <details id="mvaIn"${inn.length || expected.length ? ' open' : ''}><summary>${T('mva.inHead')} ${inn.length + expected.length ? `<span class="pill">${inn.length + expected.length}</span>` : ''}</summary>
      ${expected.map(expectedCard).join('')}${inn.map(moveCard).join('')}
      <form class="admcard mvdExpect" id="mvdExpect"><h3>${icon('send')} ${T('mvd.inHead')}</h3><p class="small">${T('mvd.inLine')}</p>
        <div class="row"><input id="mvdOrigin" autocomplete="off" spellcheck="false" required aria-label="${T('mvd.addressOld')}" placeholder="${T('mvd.addressPh')}">
        <button class="sm">${icon('key')} ${T('mvd.expect')}</button></div></form>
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
  for (const id of keepOpen) { const d = box.querySelector<HTMLDetailsElement>('#' + id); if (d) d.open = true }
  // A send runs on the server: the card follows it until it ends.
  if (moves.some(m => m.direct?.send?.state === 'sending')) setTimeout(() => { if (box.isConnected) void drawMoves(box) }, 1200);
  // A received band waits for its first lid: the seat links are right in its card.
  for (const m of inn.filter(m => m.waiting === 'check')) {
    const at = box.querySelector<HTMLElement>(`[data-move-card="${CSS.escape(m.move)}"] .mvaSeats`);
    if (at) { at.hidden = false; void seats(m.move, at) }
  }
  const again = () => void drawMoves(box);
  const fail = (j: any) => toast(j?.error ? `${uiText('firstsub.failed')} ${j.error}` : uiText('firstsub.failed'), 7000, 'shake');
  const directFail = (j: any) => toast(j?.wrong_origin ? uiText('mvd.wrongOrigin', { host: j.host ?? '' }) : j?.key_mismatch ? uiText('mvd.keyMismatch', { host: j.host ?? '' })
    : j?.host ? uiText('mva.keyFailed', { host: j.host }) : uiText('firstsub.failed'), 8000, 'shake');
  const text = (id: string) => (box.querySelector('#' + id) as HTMLInputElement).value.trim();
  const fileText = async (id: string) => { const f = (box.querySelector('#' + id) as HTMLInputElement).files?.[0]; return f ? await f.text() : '' };

  box.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b || b.closest('#mvaStatement') || b.closest('#mvdExpect') || b.id === 'mvaGo' || b.id === 'mvaCheckOld') return;
    const d = b.dataset;
    if (d.link) {
      const origin = (box.querySelector<HTMLInputElement>(`[data-link-origin="${CSS.escape(d.link)}"]`)?.value ?? '').trim();
      if (!origin) return;
      b.disabled = true;
      const res = await adm<{ host: string; key: string }>('POST', `/api/admin/moves/${d.link}/link`, { origin });
      b.disabled = false;
      if (!res.ok) { directFail(res.j); return }
      toast(uiText('mvd.linkedToast', { host: res.j.host }), 6000, 'nod'); again(); return;
    }
    if (d.unlink) { arm(b, uiText('mvd.unlinkSure'), async () => { const res = await adm('DELETE', `/api/admin/moves/${d.unlink}/link`); if (!res.ok) fail(res.j); again() }); return }
    if (d.send) {
      b.disabled = true;
      const res = await adm('POST', `/api/admin/moves/${d.send}/send`);
      if (!res.ok) { b.disabled = false; fail(res.j) }
      again(); return;
    }
    if (d.apply && d.applyMove) {
      const code = (box.querySelector<HTMLInputElement>(`[data-move-card="${CSS.escape(d.applyMove)}"] [data-inbox-code="${CSS.escape(d.apply)}"]`)?.value ?? '').trim();
      b.disabled = true;
      const res = await adm<{ kind: string }>('POST', `/api/admin/moves/${d.applyMove}/inbox/${d.apply}`, code ? { code } : undefined);
      b.disabled = false;
      if (!res.ok) { toast(res.status === 409 ? uiText('mva.wrongCode') : uiText('firstsub.failed'), 8000, 'shake'); return }
      toast(LOADED[d.apply] ? uiText(LOADED[d.apply]) : uiText('mva.load'), 8000, 'nod'); again(); return;
    }
    if (d.expReceive) {
      const code = (box.querySelector<HTMLInputElement>(`[data-exp-code="${d.expReceive}"]`)?.value ?? '').trim();
      if (!code) return;
      b.disabled = true;
      const res = await adm('POST', `/api/admin/move-expected/${d.expReceive}/receive`, { code });
      b.disabled = false;
      if (!res.ok) { toast(receiveFail(res.j), 8000, 'shake'); return }
      toast(uiText('mva.receivedToast'), 7000, 'nod'); await drawMoves(box); return;
    }
    if (d.expDrop) { arm(b, uiText('mvd.dropSure'), async () => { const res = await adm('DELETE', `/api/admin/move-expected/${d.expDrop}`); if (!res.ok) fail(res.j); again() }); return }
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
    const res = await adm<{ key: string; host: string; match: boolean; update?: 'here' | 'there'; peer_version?: string }>('POST', '/api/admin/moves/key', { offer });
    out.innerHTML = !res.ok ? T('mva.keyFailed', { host: (res.j as any)?.host ?? '' })
      : (res.j.match ? `${icon('check')} ${T('mva.oldMatch', { host: res.j.host, key: res.j.key })}` : `${icon('warn')} ${T('mva.oldNoMatch', { host: res.j.host })}`)
        + (res.j.update ? `<br>${icon('warn')} ${T(res.j.update === 'there' ? 'mva.updateThere' : 'mva.updateHere', { host: res.j.host, version: res.j.peer_version || '?' })}` : '');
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
    if (!res.ok) { toast(receiveFail(res.j), 8000, 'shake'); return }
    toast(uiText('mva.receivedToast'), 7000, 'nod');
    await drawMoves(box);
  };
  box.querySelector<HTMLFormElement>('#mvdExpect')!.onsubmit = async e => {
    e.preventDefault();
    const origin = text('mvdOrigin');
    if (!origin) return;
    const res = await adm<{ host: string; key: string }>('POST', '/api/admin/move-expected', { origin });
    if (!res.ok) { directFail(res.j); return }
    toast(uiText('mvd.expectToast', { host: res.j.host }), 7000, 'nod'); again();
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
    : `<p class="small"><b>${T('mva.seats')}</b> · ${T('mva.firstSeat')}</p><ul class="mvaSeatList">${r.j.seats.filter(s => s.tier === 'lid').map(s => `<li><span class="grow">${esc(s.name)}</span>
      <button type="button" class="sm" data-seat="${s.id}" data-seat-move="${esc(move)}">${icon('link')} ${T('mva.seatLink')}</button></li>`).join('')}</ul>`;
}

const css = `
#admMoves{display:grid;gap:10px;margin-bottom:14px}
#admMoves details>summary{cursor:pointer;font-weight:600;padding:6px 0}
#admMoves .admcard{display:grid;gap:8px;margin:8px 0}
#admMoves label{display:grid;gap:4px}
#admMoves input:not([type=file]){width:100%}
#admMoves .mvaCode b{letter-spacing:.04em}
#admMoves .mvaSeatList{list-style:none;padding:0;display:grid;gap:6px}
#admMoves .mvaSeatList li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#admMoves .mvaLink{word-break:break-all;flex:1 1 100%}
#admMoves .grow{flex:1}
#admMoves .mvdLink>summary{font-weight:500}
#admMoves .mvdLink,#admMoves .mvdLinked,#admMoves .mvdIn{display:grid;gap:6px;border-top:1px solid var(--line);padding-top:8px}
#admMoves .mvdIn{border:1px solid var(--accent);border-radius:10px;padding:8px 10px}
#admMoves .row input{flex:0 1 24em;min-width:0}
`;
