import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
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
export const NOTIFY_KINDS: [string, string, string][] = uiTable(() => ([
  ['talk', uiText('uiIk.berichtenAanJou'), uiText('uiIk.eenBerichtInEenGesprek')],
  ['mededeling', uiText('uiIk.mededelingenVanJeBand'), uiText('uiIk.eenBandlidWilDatIedereen')],
  ['requests', uiText('uiIk.invalverzoekenEnBeschikbaarheidsvragen'), uiText('uiIk.ookLiedjesOpJeLeerlijst')],
  ['events', uiText('uiIk.optredenOfRepetitieVerplaatstOf'), uiText('uiIk.ookAlsJeBandLiveGaat')],
  // A date ask, Kun je? (E13, band leader 22 Dec 2026: on by default), with Kan and Kan niet in the notice.
  ['datum', uiText('uiIk.kunJeOpEenDatum'), uiText('uiIk.eenNieuweRepetitieOfAfspraak')],
  ['reminders', uiText('uiIk.herinneringenVanJeBand'), uiText('uiIk.alsJeNogNietHebt')],
  ['wbw', uiText('ik.tabWbw'), uiText('uiIk.eenUitgaveMetJouErin')],
  ['volgen', uiText('uiIk.nieuwVanWieJeVolgt'), uiText('uiIk.eenBandOfMuzikantDie')],
  // The server calls its admins (server/opsnotices.go): only admins see the row or get any.
  ['beheer', uiText('uiIk.serverpuntenBeheer'), uiText('uiIk.eenBandaanvraagOfMeldingWacht')],
]));
/** The kinds this person can get: Serverpunten only for an admin. */
export const shownKinds = () => NOTIFY_KINDS.filter(k => k[0] !== 'beheer' || !!app.me?.admin);
const visible = (ks: string[]) => ks.filter(k => k !== 'beheer' || !!app.me?.admin);
export const KIND_LABEL: Record<string, string> = Object.fromEntries(NOTIFY_KINDS.map(([k, l]) => [k, l]));

interface Pref { on: boolean; kinds: string[]; ann?: boolean; dq?: boolean }
/** answer: a date ask's own Kan and Kan niet (E13); the service worker (sw.js) gives the answer. */
interface AlertAnswer { api: string; day: string; part: string; actions: Array<{ action: string; title: string }>; done: Record<string, string>; other: string }
interface Alert { lang?: string; kind: string; title: string; body: string; path: string; tag: string; answer?: AlertAnswer }
interface PushInfo { push: boolean; paused?: boolean; key: string; subscribed: boolean; kinds: string[] }

const KEY = 'akkoord.notify';
/** What a device starts with: everything but reminders and follows (off until chosen); Serverpunten count only for an admin. */
export const DEVICE_DEFAULT = NOTIFY_KINDS.map(k => k[0]).filter(k => k !== 'reminders' && k !== 'volgen');
const OLD_DEFAULT = ['talk', 'mededeling', 'requests', 'events', 'wbw'];
export const pref = (): Pref => {
  const p = load<Partial<Pref>>(KEY, {});
  // Mededelingen (20 Dec 2026) came after many devices chose their kinds:
  // on once for them too, like for a new device; a later "off" stays off.
  let kinds = Array.isArray(p.kinds) ? (p.ann || p.kinds.includes('mededeling') ? p.kinds : [...p.kinds, 'mededeling']) : DEVICE_DEFAULT.slice();
  // Datumvragen (22 Dec 2026, E13): on for a device still at the old default;
  // a device whose kinds were chosen by hand keeps its choice.
  if (Array.isArray(p.kinds) && !p.dq && !kinds.includes('datum') && OLD_DEFAULT.every(k => kinds.includes(k)) && kinds.filter(k => k !== 'beheer').length === OLD_DEFAULT.length) kinds = [...kinds, 'datum'];
  return { on: !!p.on, kinds, ann: true, dq: true };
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
async function subscribe(resume: boolean): Promise<boolean> {
  if (!pushable() || !info?.push || !info.key) return false;
  const reg = await registration();
  if (!reg) return false;
  try {
    const key = keyBytes(info.key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null } // the server's key changed
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    const r = await api('PUT', '/api/push', { resume, endpoint: j.endpoint, keys: j.keys, kinds: visible(pref().kinds) }, true); // Serverpunten only for an admin
    return r.ok;
  } catch { return false } // blocked, headless, no push service: the open tab still notifies
}

async function unsubscribe() {
  if (app.me) await api('DELETE', '/api/push', undefined, true);
  const reg = pushable() ? await registration() : null;
  try { await (await reg?.pushManager.getSubscription())?.unsubscribe() } catch { /* gone already */ }
}

/** Bring the server in line with this device: on load, and after a change. */
export async function syncPush(resume = false) {
  if (!app.me) return;
  await pushInfo();
  if (info?.paused && !resume && pref().on) { await forgetDevice(); return }
  if (active() && visible(pref().kinds).length) await subscribe(resume);
  else if (info?.subscribed) await unsubscribe();
  tell();
}

/** The switch (only this tap asks the browser). */
export async function setNotify(onNow: boolean) {
  if (onNow) {
    if (!supported()) { toast(uiText('uiIk.dezeBrowserKanGeenMeldingen'), 5000, 'shake'); return }
    const p = permission() === 'granted' ? 'granted' : await Notification.requestPermission();
    if (p !== 'granted') { setPref({ ...pref(), on: false }); tell(); toast(uiText('uiIk.jeBrowserStaatGeenMeldingen'), 6000, 'shake'); return }
    setPref({ ...pref(), on: true });
    primed = false; await check(); // what is in the bell now stays quiet
  } else setPref({ ...pref(), on: false });
  reopenLive();
  await syncPush(onNow);
  toast(onNow ? uiText('uiIk.meldingenStaanAanOpDit') : uiText('uiIk.meldingenStaanUitOpDit'), 3000, 'nod');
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
let primed = false, checking = false, again = false, resume = 0;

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
  const opts = { body: a.body, tag: a.tag, icon: '/brand/icon-192.png', badge: '/brand/icon-192.png', data: { path: a.path }, lang: a.lang || 'nl' } as NotificationOptions;
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/').catch(() => undefined) : undefined;
  // A date ask answers from the notification itself, as the pushed one does (sw.js answerFromNotice).
  const ans = a.answer;
  const asked = ans ? { ...opts, data: { path: a.path, answer: { api: ans.api, day: ans.day, part: ans.part, done: ans.done, other: ans.other } }, actions: ans.actions } as NotificationOptions : opts;
  if (reg) { try { await reg.showNotification(a.title, asked); return } catch { /* fall back */ } }
  try {
    const n = new Notification(a.title, opts);
    n.onclick = () => { focus(); openPath(a.path); n.close() };
  } catch { /* Android Chrome: only through the service worker */ }
}

async function check() {
  if (!active()) return;
  // A notice that arrives while the list is on its way is checked right after (two new dates in a row).
  if (checking) { again = true; return }
  checking = true;
  try {
    const r = await api<Array<{ id: number; read: boolean; alert?: Alert; quiet_ms?: number }>>('GET', '/api/notices', undefined, true);
    if (!r.ok) return;
    const kinds = pref().kinds;
    const wait = r.j[0]?.quiet_ms ?? 0;
    clearTimeout(resume);
    if (wait && primed) resume = window.setTimeout(check, wait + 100);
    for (const n of r.j) {
      const a = n.alert;
      // Once per notice: a run of new dates (askbundle.go) shares one tag, so each new date replaces the notification as the run grows.
      const key = 'n' + n.id;
      if (!a || shown.has(key) || (primed && wait)) continue;
      shown.add(key);
      if (!primed || n.read || !kinds.includes(a.kind) || lookingAt(a.path)) continue;
      show(a);
    }
    primed = true;
  } finally {
    checking = false;
    if (again) { again = false; void check() }
  }
}

export function initNotify() {
  keepInBackground(active);
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'notices' || e.topic === 'mail') check();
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
  if (!app.me) return `<p class="small" id="ntNote">${uiText('uiIk.meldJeAanOmMeldingen')}</p>`;
  if (!supported()) return `<p class="small" id="ntNote">${uiText('uiIk.dezeBrowserKanGeenMeldingen')}</p>`;
  const on = p.on && perm === 'granted';
  const note = perm === 'denied' ? `${icon('warn')} ${uiText('uiIk.jeBrowserBlokkeertMeldingenVan')}`
    : info && !info.push ? `${icon('lock')} <b>${uiText('uiIk.uitgezetDoorDeBeheerder')}</b>${uiText('uiIk.jeKrijgtAlleenMeldingenZolang')}`
    : !pushable() ? `${uiText('uiIk.dezeBrowserGeeftAlleenMeldingen')}`
    : `${uiText('uiIk.ookAlsAkkoordDichtIs')}`;
  return `<div class="ntbox" id="ntBox">
    <label class="ntsw"><input type="checkbox" id="ntOn"${on ? ' checked' : ''}> <span><b>${uiText('uiIk.meldingenVanJeBrowser')}</b><br><span class="small">${uiText('uiIk.standaardUitGeldtAlleenVoor')}</span></span></label>
    <p class="small" id="ntNote" data-admin-off="${info && !info.push ? 1 : 0}">${note}</p>
    <p class="small">${uiText('uiIk.welkeSoortenKomenKiesJe')} <b>${uiText('uiIk.watKomtWaar')}</b>${uiText('uiIk.nooitMomentkaartenWeekoverzichtenOfReclame')}</p></div>`;
}

// ---------- Wat komt waar: kinds × channels ----------
// One table for "what reaches me where": the kinds down, the channels across
// (this device: open tab and push share one choice; e-mail per account),
// with "Zoals standaard" on top. The bell itself always lists everything.
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(k => b.includes(k));
// The two kinds the device column leaves out by default, in the reader's language.
const short = { get reminders() { return uiText('set.ntReminders') }, get volgen() { return uiText('set.ntFollow') } };

/** The value of the Wat komt waar row: "Dit apparaat 4 · e-mail 2". */
export function gridSummary(): string {
  if (!app.me) return '';
  const p = pref(), m = mailColumn();
  const dev = !supported() ? uiText('uiIk.apparaatKanNiet') : p.on && permission() === 'granted' ? `${uiText('set.deviceTag')} ${visible(p.kinds).length}` : uiText('uiIk.ditApparaatUit');
  const mail = !m ? '' : !m.verified ? uiText('uiIk.eMailGeenAdres') : `${uiText('tune.mail')} ${visible(m.kinds).length}`;
  return [dev, mail].filter(Boolean).join(' · ');
}

/** The grid itself (ik.ts puts it in Meldingen, unfolded). */
export function notifyGridHtml(): string {
  if (!app.me) return '';
  const p = pref(), m = mailColumn();
  const devOn = supported() && p.on && permission() === 'granted';
  const devHead = !supported() ? `<span class="small">${uiText('uiIk.kanNietInDezeBrowser')}</span>`
    : devOn ? `<span class="small">${uiText('uiBeheer.aan')}</span>`
    : `<span class="small">${uiText('uiShell.uit')}</span> <button type="button" class="sm" data-ntgo>${uiText('uiIk.aanzetten')}</button>`;
  const mailHead = !m ? '' : m.verified ? `<span class="small ntaddr" title="${esc(m.address)}">${esc(m.address)}</span>` : `<a class="small" href="/ik/account#aMail">${uiText('uiIk.adresToevoegen')}</a>`;
  const std = (col: 'device' | 'mail', ok: boolean, can: boolean) => ok ? `<span class="ntstd">${icon('check')} ${uiText('common.yes').toLowerCase()}</span>`
    : `<button type="button" class="sm" data-ntstd="${col}"${can ? '' : ' disabled'} aria-label="${uiAttribute('uiIk.terugNaarStandaard')} ${col === 'device' ? uiText('uiIk.opDitApparaat') : uiText('set.mailRow').toLowerCase()}">${uiText('uiIk.herstel')}</button>`;
  const cell = (attr: string, k: string, l: string, on: boolean, can: boolean, where: string) =>
    `<td><label class="ntcell"><input type="checkbox" ${attr}="${k}"${on ? ' checked' : ''}${can ? '' : ' disabled'} aria-label="${esc(l)} ${where}"></label></td>`;
  return `<table class="ntgrid" id="ntGrid"${devOn ? '' : ' data-devoff="1"'}>
    <thead><tr><th scope="col" class="ntk"><span class="small">${uiText('firstday.type')}</span></th><th scope="col">${uiText('set.device')}<br>${devHead}</th>${m ? `<th scope="col">E-mail<br>${mailHead}</th>` : ''}</tr></thead>
    <tbody><tr class="ntdef"><th scope="row" class="ntk">${uiText('uiIk.zoalsStandaard')}<span class="small">${uiText('uiIk.apparaatAllesBehalve')} ${short.reminders} ${uiText('uiBeheer.en')} ${short.volgen}.${m ? ` ${uiText('uiIk.eMailVerplaatstEnVragen')}` : ''}</span></th>
      <td>${std('device', sameSet(visible(p.kinds), visible(DEVICE_DEFAULT)), supported())}</td>${m ? `<td>${std('mail', sameSet(visible(m.kinds), MAIL_DEFAULT), m.verified)}</td>` : ''}</tr>
    ${shownKinds().map(([k, l, h]) => `<tr data-ntrow="${k}"><th scope="row" class="ntk">${esc(l)}${h ? `<span class="small">${esc(h)}</span>` : ''}</th>
      ${cell('data-ntkind', k, l, p.kinds.includes(k), supported(), uiText('uiIk.opDitApparaat'))}${m ? cell('data-mailkind', k, l, m.kinds.includes(k), m.verified, uiText('set.mailRow').toLowerCase()) : ''}</tr>`).join('')}</tbody></table>
    <p class="small ntfoot">${icon('bell')} ${uiText('uiIk.deBelInAkkoordToont')} ${devOn ? '' : uiText('uiIk.ditApparaatStaatUitJe')}</p>`;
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

let css = false;
/** Wire the section inside root (ik.ts); redraw() draws the settings again. */
export function wireNotify(root: HTMLElement, redraw: () => void, refreshDevices: () => void) {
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
.ntgrid .ntcell{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;cursor:pointer}
.ntgrid .ntdef{background:color-mix(in srgb,var(--line) 35%,transparent)}.ntgrid .ntdef .ntk{padding-left:6px}
.ntgrid .ntstd{display:inline-flex;gap:3px;align-items:center;color:var(--mut);font-size:13px}
.ntgrid .ntaddr{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:400}
.ntgrid[data-devoff] td:nth-child(2) input{opacity:.45}
.ntgrid thead button{margin-top:4px}
.ntfoot{display:flex;gap:6px;align-items:flex-start;margin:8px 0 0}
/* A phone: the column's name on one line, its state below it and Aanzetten under that (F23: at 82 px "Dit apparaat" broke over two lines beside a squeezed button). */
@media(max-width:480px){.ntgrid thead th{width:100px;font-size:13px}.ntgrid thead th:not(.ntk){white-space:nowrap}.ntgrid thead th .sm{display:block;margin:4px auto 0;white-space:normal}.ntgrid{font-size:13px}}`;
    document.head.append(s);
  }
  root.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'ntOn') { t.disabled = true; await setNotify(t.checked); redraw() }
    else if (t.dataset.ntkind) { await setNotifyKind(t.dataset.ntkind, t.checked); redrawStd() }
    else if (t.dataset.mailkind && t.closest('#ntGrid')) {
      const kinds = [...root.querySelectorAll<HTMLInputElement>('#ntGrid [data-mailkind]')].filter(c => c.checked).map(c => c.dataset.mailkind!);
      toast(await saveMailKinds(kinds) ? uiText('livepub.saved') : uiText('firstday.failedSave'), 2000, 'nod');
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
      else if (go.dataset.ntstd === 'device') { await resetNotifyKinds(); redrawGrid(); toast(uiText('uiIk.ditApparaatStaatWeerZoals'), 2500, 'nod') }
      else { if (await saveMailKinds(MAIL_DEFAULT.slice())) toast('E-mail staat weer zoals standaard.', 2500, 'nod'); redrawGrid() }
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pushdel]');
    if (!b) return;
    const r = await api('DELETE', `/api/push/devices/${b.dataset.pushdel}`);
    toast(r.ok ? uiText('uiIk.verwijderdDatApparaatKrijgtGeen') : uiText('firstday.failedAction'), 4000);
    if (r.ok && b.hasAttribute('data-current')) await forgetDevice(); // this device: its switch goes off too
    refreshDevices();
  });
  onLive(e => { if (e.type === 'changed' && e.topic === 'push' && root.isConnected && !root.hidden) refreshDevices() });
  onNotifyChange(() => { redraw(); refreshDevices() });
  onMailInfo(() => { if (root.isConnected) redrawGrid() });
  if (app.me && !info) pushInfo().then(() => redraw());
}
