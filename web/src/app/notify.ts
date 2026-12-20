// Browser notifications on this device (DESIGN §10.8, band leader's decision
// of 16 Dec 2026). Off by default and per device (localStorage, never the
// account): Ik → Instellingen → "Meldingen op dit apparaat", with a switch
// per kind. Turning it on asks the browser's permission, only on that tap.
//
// - While a page is open, even hidden (live.ts keeps a hidden page connected
//   as "bg" then): a local notification when the live channel says the bell
//   changed, from the bell's own list (GET /api/notices carries each notice's
//   `alert`, made on the server). No external service. Not for the page you
//   are looking at.
// - Akkoord closed: Web Push (server/push.go), when the server offers it. The
//   browser maker's push service carries an encrypted message it cannot read.
// - Never moment cards, digests or anything promotional: the server gives
//   those no alert at all.
import { t } from './i18n.ts';
import { api, app, band, here, nav, load, store, on, esc, toast } from './core.ts';
import { onLive, keepInBackground, reopenLive } from './live.ts';
import { icon } from './icons.ts';
import { mailColumn, saveMailKinds, onMailInfo, MAIL_DEFAULT } from './mail.ts';

/** The kinds a device can switch on: [key, label, hint]. */
export const NOTIFY_KINDS: [string, string, string][] = [
  ['talk', 'Berichten aan jou', 'Een bericht in een gesprek met z\'n tweeën, iemand noemt je (@naam) of antwoordt op je bericht.'],
  ['mededeling', 'Mededelingen van je band', 'Een bandlid wil dat iedereen het nu weet ("repetitie gaat niet door"). Ook als je het kanaal of de band stil hebt gezet. Hooguit één per bandlid per dag.'],
  ['requests', 'Invalverzoeken en beschikbaarheidsvragen', 'Ook: liedjes op je leerlijst, iemand wil erbij in je band of mee naar je jam, en nieuws over het plan van je band.'],
  ['events', 'Optreden of repetitie verplaatst of afgelast', ''],
  ['reminders', 'Herinneringen van je band', 'Als je nog niet hebt gestemd of je beschikbaarheid nog niet hebt ingevuld.'],
  ['wbw', 'Wie betaalde wat', 'Een uitgave met jou erin, een Betaling om te bevestigen.'],
  ['volgen', 'Nieuw van wie je volgt', 'Een band of muzikant die je volgt brengt iets uit. Niet tussen 23:00 en 9:00.'],
  // The server calls its admins (server/opsnotices.go): only admins see the row or get any.
  ['beheer', 'Serverpunten (beheer)', 'Een bandaanvraag of melding wacht, er is geen of een te oude back-up, een schijf raakt vol of een machine is offline.'],
];
/** The kinds this person can get: Serverpunten only for an admin. */
export const shownKinds = () => NOTIFY_KINDS.filter(k => k[0] !== 'beheer' || !!app.me?.admin);
const visible = (ks: string[]) => ks.filter(k => k !== 'beheer' || !!app.me?.admin);
export const KIND_LABEL: Record<string, string> = Object.fromEntries(NOTIFY_KINDS.map(([k, l]) => [k, l]));

interface Pref { on: boolean; kinds: string[]; ann?: boolean }
interface Alert { kind: string; title: string; body: string; path: string; tag: string }
interface PushInfo { push: boolean; key: string; subscribed: boolean; kinds: string[] }

const KEY = 'akkoord.notify';
/** What a device starts with: everything but reminders and follows (off until chosen); Serverpunten count only for an admin. */
export const DEVICE_DEFAULT = NOTIFY_KINDS.map(k => k[0]).filter(k => k !== 'reminders' && k !== 'volgen');
export const pref = (): Pref => {
  const p = load<Partial<Pref>>(KEY, {});
  // Mededelingen (20 Dec 2026) came after many devices chose their kinds:
  // on once for them too, like for a new device; a later "off" stays off.
  const kinds = Array.isArray(p.kinds) ? (p.ann || p.kinds.includes('mededeling') ? p.kinds : [...p.kinds, 'mededeling']) : DEVICE_DEFAULT.slice();
  return { on: !!p.on, kinds, ann: true };
};
const setPref = (p: Pref) => store(KEY, p);

const supported = () => typeof Notification !== 'undefined';
const permission = () => supported() ? Notification.permission : 'denied';
/** Web Push works here (not iPhone Safari outside the Home Screen, not plain http). */
export const pushable = () => isSecureContext && 'serviceWorker' in navigator && typeof PushManager !== 'undefined';
const active = () => app.me !== null && pref().on && permission() === 'granted';

let info: PushInfo | null = null;
const changed: Array<() => void> = [];
/** Redraw hooks (Instellingen, Privacy). */
export const onNotifyChange = (f: () => void) => { changed.push(f) };
const tell = () => { for (const f of changed) f() };

async function pushInfo(): Promise<PushInfo | null> {
  if (!app.me) return null;
  const r = await api<PushInfo>('GET', '/api/push', undefined, true);
  info = r.ok ? r.j : null;
  return info;
}

const keyBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64.length % 4) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
};
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await Promise.race([navigator.serviceWorker.ready, new Promise<null>(r => setTimeout(() => r(null), 4000))]);
  } catch { return null }
}

/** Subscribe this device (or update its kinds). false: push is not possible here now. */
async function subscribe(): Promise<boolean> {
  if (!pushable() || !info?.push || !info.key) return false;
  const reg = await registration();
  if (!reg) return false;
  try {
    const key = keyBytes(info.key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null } // the server's key changed
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    const r = await api('PUT', '/api/push', { endpoint: j.endpoint, keys: j.keys, kinds: visible(pref().kinds) }, true); // Serverpunten only for an admin
    return r.ok;
  } catch { return false } // blocked, headless, no push service: the open tab still notifies
}

async function unsubscribe() {
  if (app.me) await api('DELETE', '/api/push', undefined, true);
  const reg = pushable() ? await registration() : null;
  try { await (await reg?.pushManager.getSubscription())?.unsubscribe() } catch { /* gone already */ }
}

/** Bring the server in line with this device: on load, and after a change. */
export async function syncPush() {
  if (!app.me) return;
  await pushInfo();
  if (active() && visible(pref().kinds).length) await subscribe();
  else if (info?.subscribed) await unsubscribe();
  tell();
}

/** The switch (only this tap asks the browser). */
export async function setNotify(onNow: boolean) {
  if (onNow) {
    if (!supported()) { toast('Deze browser kan geen meldingen tonen.', 5000, 'shake'); return }
    const p = permission() === 'granted' ? 'granted' : await Notification.requestPermission();
    if (p !== 'granted') { setPref({ ...pref(), on: false }); tell(); toast('Je browser staat geen meldingen toe voor Akkoord.', 6000, 'shake'); return }
    setPref({ ...pref(), on: true });
    primed = false; await check(); // what is in the bell now stays quiet
  } else setPref({ ...pref(), on: false });
  reopenLive();
  await syncPush();
  toast(onNow ? 'Meldingen staan aan op dit apparaat.' : 'Meldingen staan uit op dit apparaat.', 3000, 'nod');
}

export async function setNotifyKind(kind: string, onNow: boolean) {
  const p = pref();
  const kinds = NOTIFY_KINDS.map(k => k[0]).filter(k => k === kind ? onNow : p.kinds.includes(k));
  setPref({ ...p, kinds });
  await syncPush();
}
/** Back to what a new device gets. */
async function resetNotifyKinds() {
  setPref({ ...pref(), kinds: DEVICE_DEFAULT.slice() });
  await syncPush();
}

/** Signed out: this device gets nothing any more (the server dropped its subscription with the session). */
export async function forgetDevice() {
  setPref({ ...pref(), on: false });
  const reg = pushable() ? await registration() : null;
  try { await (await reg?.pushManager.getSubscription())?.unsubscribe() } catch { /* gone already */ }
  reopenLive();
  tell();
}

// ---------- local notifications while a page is open ----------
const shown = new Set<string>();
let primed = false, checking = false;

/** The page you are looking at: no notification for it. */
function lookingAt(path: string) {
  if (document.hidden || !document.hasFocus()) return false;
  const m = /^\/b\/([a-z0-9-]+)(\/.*)$/.exec(path);
  if (m && band() && m[1] !== band()) return false;
  const target = (m ? m[2] : path).split('#')[0];
  return target === here() || target === here() + location.search;
}

/** Open an in-app path (a notification was tapped). */
export function openPath(path: string) {
  if (!path.startsWith('/')) return;
  const m = /^\/b\/([a-z0-9-]+)(\/.*)$/.exec(path);
  if (m && m[1] !== band()) { location.assign(path); return }
  nav(m ? m[2] : path);
}

async function show(a: Alert) {
  const opts = { body: a.body, tag: a.tag, icon: '/brand/icon-192.png', badge: '/brand/icon-192.png', data: { path: a.path }, lang: 'nl' } as NotificationOptions;
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/').catch(() => undefined) : undefined;
  if (reg) { try { await reg.showNotification(a.title, opts); return } catch { /* fall back */ } }
  try {
    const n = new Notification(a.title, opts);
    n.onclick = () => { focus(); openPath(a.path); n.close() };
  } catch { /* Android Chrome: only through the service worker */ }
}

async function check() {
  if (!active() || checking) return;
  checking = true;
  try {
    const r = await api<Array<{ id: number; read: boolean; alert?: Alert }>>('GET', '/api/notices', undefined, true);
    if (!r.ok) return;
    const kinds = pref().kinds;
    for (const n of r.j) {
      const a = n.alert;
      if (!a || shown.has(a.tag)) continue;
      shown.add(a.tag);
      if (!primed || n.read || !kinds.includes(a.kind) || lookingAt(a.path)) continue;
      show(a);
    }
    primed = true;
  } finally { checking = false }
}

export function initNotify() {
  keepInBackground(active);
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'notices') check();
    if (e.topic === 'push') syncPush(); // the admin switched push, or another tab changed it
  });
  on('me', () => { primed = false; shown.clear(); if (app.me) { check(); syncPush() } });
  // The service worker hands over a tapped notification to this page.
  navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.open) openPath(String(e.data.open)) });
  // Another tab of this device flipped the switch.
  addEventListener('storage', e => { if (e.key === KEY) { reopenLive(); tell() } });
}

// ---------- Ik → Instellingen → Meldingen ----------
/** The value of the "Op dit apparaat" row: Aan · 4 van 6 soorten, or Uit. */
export function notifySummary(): string {
  if (!app.me || !supported()) return t('common.off');
  const p = pref(), on = p.on && permission() === 'granted';
  return on ? t('set.notifyOn', { n: visible(p.kinds).length, all: shownKinds().length }) : permission() === 'denied' ? t('set.notifyBlocked') : t('common.off');
}

/** "Op dit apparaat": the editor of its row (ik.ts puts it in Meldingen). */
export function notifyHtml(): string {
  const p = pref(), perm = permission();
  if (!app.me) return `<p class="small" id="ntNote">Meld je aan om meldingen te krijgen.</p>`;
  if (!supported()) return `<p class="small" id="ntNote">Deze browser kan geen meldingen tonen.</p>`;
  const on = p.on && perm === 'granted';
  const note = perm === 'denied' ? `${icon('warn')} Je browser blokkeert meldingen van Akkoord. Sta ze toe in de site-instellingen van je browser en zet dit daarna weer aan.`
    : info && !info.push ? `${icon('lock')} <b>Uitgezet door de beheerder</b>: je krijgt alleen meldingen zolang Akkoord open is, ook op de achtergrond.`
    : !pushable() ? `Deze browser geeft alleen meldingen zolang Akkoord open is. Op iPhone en iPad: zet Akkoord eerst op je beginscherm.`
    : `Ook als Akkoord dicht is: de melding gaat dan versleuteld via de pushdienst van je browsermaker (Google, Mozilla of Apple), die ziet dat er iets binnenkomt maar niet wat.`;
  return `<div class="ntbox" id="ntBox">
    <label class="ntsw"><input type="checkbox" id="ntOn"${on ? ' checked' : ''}> <span><b>Meldingen van je browser</b><br><span class="small">Standaard uit; geldt alleen voor deze browser op dit apparaat.</span></span></label>
    <p class="small" id="ntNote" data-admin-off="${info && !info.push ? 1 : 0}">${note}</p>
    <p class="small">Welke soorten komen, kies je bij <b>Wat komt waar</b>. Nooit: momentkaarten, weekoverzichten of reclame.</p></div>`;
}

// ---------- Wat komt waar: kinds × channels ----------
// One table for "what reaches me where": the kinds down, the channels across
// (this device: open tab and push share one choice; e-mail per account),
// with "Zoals standaard" on top. The bell itself always lists everything.
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(k => b.includes(k));
const short: Record<string, string> = { talk: 'vermeldingen', mededeling: 'mededelingen', requests: 'verzoeken', events: 'verplaatst', reminders: 'herinneringen', wbw: 'wie betaalde wat', volgen: 'volgen', beheer: 'serverpunten' };

/** The value of the Wat komt waar row: "Dit apparaat 4 · e-mail 2". */
export function gridSummary(): string {
  if (!app.me) return '';
  const p = pref(), m = mailColumn();
  const dev = !supported() ? 'apparaat kan niet' : p.on && permission() === 'granted' ? `dit apparaat ${visible(p.kinds).length}` : 'dit apparaat uit';
  const mail = !m ? '' : !m.verified ? 'e-mail: geen adres' : `e-mail ${visible(m.kinds).length}`;
  return [dev, mail].filter(Boolean).join(' · ');
}

/** The grid itself (ik.ts puts it in Meldingen, unfolded). */
export function notifyGridHtml(): string {
  if (!app.me) return '';
  const p = pref(), m = mailColumn();
  const devOn = supported() && p.on && permission() === 'granted';
  const devHead = !supported() ? '<span class="small">kan niet in deze browser</span>'
    : devOn ? '<span class="small">aan</span>'
    : `<span class="small">uit</span> <button type="button" class="sm" data-ntgo>Aanzetten</button>`;
  const mailHead = !m ? '' : m.verified ? `<span class="small ntaddr" title="${esc(m.address)}">${esc(m.address)}</span>` : '<a class="small" href="/ik/account#aMail">Adres toevoegen</a>';
  const std = (col: 'device' | 'mail', ok: boolean, can: boolean) => ok ? `<span class="ntstd">${icon('check')} ja</span>`
    : `<button type="button" class="sm" data-ntstd="${col}"${can ? '' : ' disabled'} aria-label="Terug naar standaard ${col === 'device' ? 'op dit apparaat' : 'per e-mail'}">Herstel</button>`;
  const cell = (attr: string, k: string, l: string, on: boolean, can: boolean, where: string) =>
    `<td><input type="checkbox" ${attr}="${k}"${on ? ' checked' : ''}${can ? '' : ' disabled'} aria-label="${esc(l)} ${where}"></td>`;
  return `<table class="ntgrid" id="ntGrid"${devOn ? '' : ' data-devoff="1"'}>
    <thead><tr><th scope="col" class="ntk"><span class="small">Soort</span></th><th scope="col">Dit apparaat<br>${devHead}</th>${m ? `<th scope="col">E-mail<br>${mailHead}</th>` : ''}</tr></thead>
    <tbody><tr class="ntdef"><th scope="row" class="ntk">Zoals standaard<span class="small">Apparaat: alles behalve ${short.reminders} en ${short.volgen}.${m ? ' E-mail: verplaatst en vragen aan jou.' : ''}</span></th>
      <td>${std('device', sameSet(visible(p.kinds), visible(DEVICE_DEFAULT)), supported())}</td>${m ? `<td>${std('mail', sameSet(visible(m.kinds), MAIL_DEFAULT), m.verified)}</td>` : ''}</tr>
    ${shownKinds().map(([k, l, h]) => `<tr data-ntrow="${k}"><th scope="row" class="ntk">${esc(l)}${h ? `<span class="small">${esc(h)}</span>` : ''}</th>
      ${cell('data-ntkind', k, l, p.kinds.includes(k), supported(), 'op dit apparaat')}${m ? cell('data-mailkind', k, l, m.kinds.includes(k), m.verified, 'per e-mail') : ''}</tr>`).join('')}</tbody></table>
    <p class="small ntfoot">${icon('bell')} De bel in Akkoord toont altijd alles. ${devOn ? '' : 'Dit apparaat staat uit: je keuzes blijven bewaard tot je het aanzet.'}</p>`;
}

/** Draw the grid again where it is (after a change, or once mail loaded). */
function redrawGrid() {
  const box = document.getElementById('ntGridBox');
  if (!box || box.contains(document.activeElement) && (document.activeElement as HTMLElement).matches('input')) { syncGridValues(); return }
  const html = notifyGridHtml();
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
  syncGridValues();
}
/** Keep the "Herstel" cells and the row value in step without redrawing focus away. */
function syncGridValues() {
  const v = document.querySelector('[data-row=soorten] .srv');
  if (v) v.textContent = gridSummary();
}

// The devices that get notifications through a push service (they moved
// here from Privacy): each removable. Loaded when Instellingen opens.
interface PushDevice { id: number; device: string; service: string; kinds: string[]; created_at: number; last_ok_at?: number; this?: boolean }
let devices: PushDevice[] | null = null;
/** Fetch the list; redraw() draws Meldingen again. */
export async function loadPushDevices(redraw: () => void) {
  if (!app.me) { devices = null; return }
  const r = await api<{ devices: PushDevice[] }>('GET', '/api/push/devices', undefined, true);
  const next = r.ok ? r.j.devices : [];
  if (JSON.stringify(next) !== JSON.stringify(devices)) { devices = next; redraw() }
}
/** The value of the row: "2 · laatst: iPhone". */
export const pushDevicesSummary = () => !devices ? '' : devices.length ? `${devices.length} · ${esc(devices[0].device || 'Browser')}${devices.length > 1 ? ' …' : ''}` : t('set.none');
export function pushDevicesHtml(): string {
  const list = devices ?? [];
  return `<p class="small">Apparaten die een melding krijgen als Akkoord dicht is. Die gaat versleuteld via de pushdienst van de browsermaker: die ziet dat er iets binnenkomt, niet wat.</p>
    <ul class="tkcards" id="pvPush">${list.map(d => `<li data-push="${d.id}"><span class="grow">${icon('bell')} <b>${esc(d.device || 'Browser')}</b>${d.this ? ' <span class="small">(dit apparaat)</span>' : ''}<br><span class="small">via ${esc(d.service)} · sinds ${new Date(d.created_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' })} · ${esc(d.kinds.map(k => KIND_LABEL[k] ?? k).join(', '))}</span></span>
      <span class="acts"><button class="sm" data-pushdel="${d.id}">Verwijderen</button></span></li>`).join('') || '<li class="small">Geen.</li>'}</ul>`;
}

let css = false;
/** Wire the section inside root (ik.ts); redraw() draws the settings again. */
export function wireNotify(root: HTMLElement, redraw: () => void) {
  if (!css) {
    css = true;
    const s = document.createElement('style');
    s.textContent = `.ntsw{display:flex;gap:10px;align-items:flex-start;margin:6px 0}.ntsw input{flex:none;width:20px;height:20px;margin-top:2px}
#ntNote{overflow-wrap:anywhere}
.ntgrid{width:100%;border-collapse:collapse;font-size:14px;table-layout:fixed}
.ntgrid th,.ntgrid td{padding:8px 4px;border-top:1px solid var(--line);vertical-align:middle;text-align:center}
.ntgrid thead th{border-top:0;font-weight:600;vertical-align:bottom;width:104px;line-height:1.3}
.ntgrid .ntk{text-align:left;font-weight:500;width:auto;padding-left:0}
.ntgrid .ntk .small{display:block;font-weight:400;margin-top:2px}
.ntgrid input{width:22px;height:22px;margin:0}
.ntgrid .ntdef{background:color-mix(in srgb,var(--line) 35%,transparent)}.ntgrid .ntdef .ntk{padding-left:6px}
.ntgrid .ntstd{display:inline-flex;gap:3px;align-items:center;color:var(--mut);font-size:13px}
.ntgrid .ntaddr{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:400}
.ntgrid[data-devoff] td:nth-child(2) input{opacity:.45}
.ntgrid thead button{margin-top:4px}
.ntfoot{display:flex;gap:6px;align-items:flex-start;margin:8px 0 0}
@media(max-width:480px){.ntgrid thead th{width:82px;font-size:13px}.ntgrid{font-size:13px}}`;
    document.head.append(s);
  }
  root.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'ntOn') { t.disabled = true; await setNotify(t.checked); redraw() }
    else if (t.dataset.ntkind) { await setNotifyKind(t.dataset.ntkind, t.checked); redrawStd() }
    else if (t.dataset.mailkind && t.closest('#ntGrid')) {
      const kinds = [...root.querySelectorAll<HTMLInputElement>('#ntGrid [data-mailkind]')].filter(c => c.checked).map(c => c.dataset.mailkind!);
      toast(await saveMailKinds(kinds) ? 'Opgeslagen.' : 'Opslaan lukte niet.', 2000, 'nod');
      redrawStd();
    }
  });
  // Only the "Zoals standaard" row and the value change after a tick: the
  // ticked box keeps its focus.
  const redrawStd = () => {
    const fresh = document.createElement('div'); fresh.innerHTML = notifyGridHtml();
    const now = root.querySelector('#ntGrid .ntdef'), next = fresh.querySelector('.ntdef');
    if (now && next) now.replaceWith(next);
    const box = document.getElementById('ntGridBox'); if (box) box.dataset.html = notifyGridHtml();
    syncGridValues();
  };
  root.addEventListener('click', async e => {
    const go = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ntgo],[data-ntstd]');
    if (go) {
      if (go.hasAttribute('data-ntgo')) { go.disabled = true; await setNotify(true); redraw() }
      else if (go.dataset.ntstd === 'device') { await resetNotifyKinds(); redrawGrid(); toast('Dit apparaat staat weer zoals standaard.', 2500, 'nod') }
      else { if (await saveMailKinds(MAIL_DEFAULT.slice())) toast('E-mail staat weer zoals standaard.', 2500, 'nod'); redrawGrid() }
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pushdel]');
    if (!b) return;
    const r = await api('DELETE', `/api/push/devices/${b.dataset.pushdel}`);
    toast(r.ok ? 'Verwijderd: dat apparaat krijgt geen meldingen meer als Akkoord dicht is.' : 'Lukte niet.', 4000);
    if (r.ok && b.closest('li')?.textContent?.includes('(dit apparaat)')) await forgetDevice(); // this device: its switch goes off too
    await loadPushDevices(redraw);
  });
  onLive(e => { if (e.type === 'changed' && e.topic === 'push' && root.isConnected && !root.hidden) void loadPushDevices(redraw) });
  onNotifyChange(redraw);
  onMailInfo(() => { if (root.isConnected) redrawGrid() });
  if (app.me && !info) pushInfo().then(() => redraw());
}
