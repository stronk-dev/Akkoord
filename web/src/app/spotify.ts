import { locale, localizeLabel, t as uiText, uiTable } from './i18n.ts';
// A member's own Spotify (DESIGN §7.0c), shown only while the administrator
// offers it (Beheer → Zoekdiensten → Spotify):
//   Ik → Instellingen → Diensten   link, unlink, expiry (this file: spotifyHtml/wireSpotify)
//   Setlijst → Meer, Werklijst     Naar Spotify: a playlist off the profile (openSpotifyPlaylist),
//                                  then Deel met de band (on the set) and Delen (the group app)
//   Setlijst                       the playlists bandmates shared, for every member (sharedPlaylistsHtml)
//   Meespelen                      whole songs (askWholeSongs; player.ts, spotifyplay.ts)
// The server keeps the refresh token and talks to Spotify; the page sees
// dates, states, the playlist's public link and, for the Web Playback SDK
// only, a short-lived access token it keeps in memory.

import { t } from './i18n.ts';
import { api, app, copy, esc, nav, owner, toast, uid, modal, settings, setSetting, type ApiRes, formDialog } from './core.ts';
import { icon } from './icons.ts';
import { spotifyOpen } from './spotifybrand.ts';
import { reauth } from './security.ts';
import { row, reveal } from './settingsui.ts';
import { playlistPlan, playlistDiff, diffText, type PlaylistSong } from '../song/playlist.ts';

interface Status {
  enabled: boolean; ready?: boolean; state?: 'none' | 'linked' | 'expired';
  linked_at?: number; expires_at?: number; ended_at?: number; features?: string[];
  // Business (the admin's tier): anyone may link, no seats and no Plek vragen.
  seats?: { used: number; total: number }; tier?: 'business';
  slot?: number;
}

const day = (t?: number) => t ? new Date(t * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
let status: Status | null = null;
let styled = false;
function style() {
  if (styled) return;
  styled = true;
  const el = document.createElement('style');
  el.textContent = spotifyCSS;
  document.head.append(el);
}

/**
 * Ask for the link: a fresh session first, then Spotify's own consent screen.
 * feature 'play' asks for whole songs (the play scopes) and comes back to
 * `back`, the page the member was on.
 */
export async function startSpotifyLink(feature?: 'play', back?: string): Promise<void> {
  const body = feature ? { feature, back } : undefined;
  let r = await api<{ url: string; seats_full?: boolean; unavailable?: boolean }>('POST', '/api/spotify/link', body);
  if (r.status === 403 && (r.j as any)?.reauth) { if (!await reauth()) return; r = await api('POST', '/api/spotify/link', body) }
  if (r.ok && r.j.url) { location.assign(r.j.url); return }
  if (r.j?.seats_full) { nav('/ik/instellingen#diensten'); toast(t('slot.full'), 7000); return }
  toast(r.j?.unavailable ? uiText('uiOpnames.spotifyIsOpDezeServer') : uiText('uiOpnames.koppelenLuktNuNietProbeer'), 7000);
}

const RESULT: Record<string, [string, 'sing' | undefined]> = uiTable(() => ({
  gekoppeld: [uiText('uiOpnames.spotifyLinked'), 'sing'],
  geweigerd: [uiText('uiOpnames.koppelenGeannuleerdErIsNiets'), undefined],
  fout: [uiText('uiOpnames.koppelenMetSpotifyLukteNiet'), undefined],
  spelen: [uiText('uiOpnames.heleNummersViaJeSpotify'), 'sing'],
  'spelen-geweigerd': [uiText('uiOpnames.geenToestemmingGegevenDeSpeler'), undefined],
}));

/** The link's state for the dock: loaded once per page, refreshed by Instellingen. */
let asked: Promise<Status | null> | null = null;
export function spotifyStatus(): Promise<Status | null> {
  if (status) return Promise.resolve(status);
  if (!app.me?.spotify) return Promise.resolve(null);
  asked ??= api<Status>('GET', '/api/spotify', undefined, true).then(r => { if (r.ok) status = r.j; asked = null; return r.ok ? r.j : null });
  return asked;
}
/** Whole songs granted (the play scopes). */
export const playGranted = (s: Status | null) => !!s?.features?.includes('play');
/** Linked now (Instellingen shows the whole-songs rows then). */
export const spotifyLinked = () => status?.state === 'linked';

let CONSENT: string;
localizeLabel(() => { CONSENT = uiText('uiOpnames.akkoordVraagtSpotifyOmMuziek') });

/** Zet Hele nummers aan: the switch on, and Spotify's consent for the play scopes when it is still missing. */
export async function askWholeSongs(): Promise<void> {
  if (!settings.spPlay) setSetting('spPlay', true);
  const s = await spotifyStatus();
  if (s?.state === 'linked' && playGranted(s)) { toast(uiText('uiOpnames.heleNummersViaJeSpotify'), 5000, 'sing'); return }
  const ok = await modal({ title: uiText('uiOpnames.heleNummersViaJeSpotify2'), ok: uiText('setlist.spotify'), note: CONSENT });
  if (!ok) return;
  await startSpotifyLink('play', location.pathname);
}

/**
 * Why Spotify refused the last link (the callback's ?spotify= value), kept
 * for this tab until the next attempt or a link: the Diensten card says it
 * in place, beside what the member can do next, never only in a toast.
 */
const WHY = ['plek', 'weigert', 'eigenaar', 'premium', 'scope', 'fout'] as const;
type Why = typeof WHY[number];
const WHY_KEY = 'akkoord.spotifyWhy';
let refused: Why | null = (() => { try { const v = sessionStorage.getItem(WHY_KEY); return (WHY as readonly string[]).includes(v ?? '') ? v as Why : null } catch { return null } })();
function setRefused(v: Why | null) {
  refused = v;
  try { v ? sessionStorage.setItem(WHY_KEY, v) : sessionStorage.removeItem(WHY_KEY) } catch { /* private mode */ }
}
const WHY_TEXT: Record<Why, string> = uiTable(() => ({
  plek: uiText('spotifyWhy.plek'), weigert: uiText('spotifyWhy.weigert'), eigenaar: uiText('spotifyWhy.eigenaar'),
  premium: uiText('spotifyWhy.premium'), scope: uiText('spotifyWhy.scope'), fout: uiText('spotifyWhy.fout'),
}));
const whyText = (v: Why) => WHY_TEXT[v];

/** Back from Spotify (/ik/instellingen?spotify=…): say how it went, once. */
export function spotifyReturn() {
  const q = new URLSearchParams(location.search), v = q.get('spotify');
  if (!v) return;
  q.delete('spotify');
  history.replaceState(history.state, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
  if ((WHY as readonly string[]).includes(v)) {
    // Not linked, and why: the card in Diensten says it with the next step.
    setRefused(v as Why);
    status = null;
    if (location.hash !== '#diensten') nav('/ik/instellingen#diensten');
    toast(`${uiText('spotifyWhy.heading')} ${whyText(v as Why)}`, 9000);
    return;
  }
  if (v === 'vol') {
    if (location.hash !== '#diensten') nav('/ik/instellingen#diensten');
    toast(t('slot.full'), 7000);
    return;
  }
  if (v === 'gekoppeld' || v === 'spelen') setRefused(null);
  const [text, mood] = RESULT[v] ?? RESULT.fout;
  toast(text, 9000, mood);
}

/** The Diensten group in Ik → Instellingen; empty while the admin has not switched it on. */
export function spotifyHtml(): string {
  const s = status;
  if (!s?.enabled) return '';
  style();
  const seats = s.seats ? `${Math.max(0, s.seats.total - s.seats.used)} ${uiText('uiAgenda.van')} ${s.seats.total} vrij` : '';
  const share = `<details class="spshare"><summary class="small">${uiText('uiOpnames.watDeeltAkkoordMetSpotify')}</summary>
    <p class="small">${uiText('uiOpnames.alleenDeNaamVanEen')}</p></details>`;
  let body: string;
  // A refusal from the last attempt, in place (rule: never only a toast).
  const why = refused ? `<p role="status" class="spwhy" data-sp-why="${refused}">${icon('warn')} <span><b>${esc(uiText('spotifyWhy.heading'))}</b> ${esc(whyText(refused))}</span></p>` : '';
  if (s.state === 'linked') {
    const left = s.expires_at ? Math.ceil((s.expires_at - Date.now() / 1000) / 86400) : 99;
    body = `${why}<p data-sp-state="linked"><b>${uiText('uiOpnames.gekoppeld')}</b> <span class="small">sinds ${esc(day(s.linked_at))}</span></p>
      <p class="small">${uiText('uiOpnames.gebruiktVoor')} ${[s.features?.includes('playlists') ? uiText('uiOpnames.afspeellijstenMaken') : '', playGranted(s) ? uiText('uiOpnames.heleNummersAfspelen') : ''].filter(Boolean).join(' en ') || uiText('uiOpnames.nogNiets')}.</p>
      <p class="small" data-sp-play>${playGranted(s)
        ? uiText('uiOpnames.heleNummersSpelenViaJe')
        : `${uiText('uiOpnames.heleNummersSpelenViaJe2')} <button class="sm" data-sp="play">${uiText('uiOpnames.zetHeleNummersAan')}</button>`}</p>
      ${left <= 14 ? `<p class="small" data-sp-soon>${uiText('uiOpnames.verlooptOver')} ${left} dag${left === 1 ? '' : 'en'}${uiText('uiOpnames.spotifyVraagtElkHalfJaar')} <button class="sm" data-sp="link">${uiText('uiLiedjes.vernieuwen')}</button></p>` : ''}
      ${share}
      <div class="row"><button data-sp="unlink">${uiText('uiLiedjes.ontkoppelen')}</button><a class="small" href="https://www.spotify.com/account/apps/" target="_blank" rel="noopener noreferrer">${uiText('uiOpnames.ookBijSpotifyIntrekken')} ${icon('open')}</a></div>`;
  } else {
    const full = !!s.seats && s.seats.used >= s.seats.total;
    body = `${why}${s.state === 'expired' ? `<p data-sp-state="expired"><b>${uiText('uiOpnames.verlopen')}</b> <span class="small">${uiText('uiLiedjes.op')} ${esc(day(s.ended_at))}${uiText('uiOpnames.spotifyVraagtElkHalfJaar')}</span></p>`
        : `<p data-sp-state="none"><b>${uiText('uiLiedjes.nietGekoppeld')}</b></p>`}
      <p class="small">${uiText('uiOpnames.koppelJeEigenSpotifyOm')}</p>
      ${share}
      <div class="row"><button class="pri" data-sp="link"${full || !s.ready ? ' disabled' : ''}>${s.state === 'expired' ? uiText('uiOpnames.opnieuwKoppelen') : uiText('uiOpnames.spotifyKoppelen')}</button><span class="small">${!s.ready ? uiText('uiOpnames.spotifyIsOpDezeServer') : full || !seats ? '' : 'Plekken: ' + seats}</span></div>
      ${s.slot ? `<div class="row"><span role="status" data-sp-pending>${esc(t('slot.sent'))}</span>
          <button class="sm" data-sp="withdraw" data-slot="${s.slot}">${esc(t('slot.withdraw'))}</button></div>`
        : s.ready && s.tier !== 'business' ? `<div class="row"><span class="small">${esc(t(full ? 'slot.full' : 'slot.hint'))}</span>
          <button data-sp="ask">${esc(t('slot.ask'))}</button></div>` : ''}`;
  }
  const value = s.state === 'linked' ? 'Gekoppeld' : s.state === 'expired' ? 'Verlopen' : uiText('uiLiedjes.nietGekoppeld');
  return row({ id: 'spotify', label: 'Spotify', labelId: 'diensten', value, cls: 'spcard', attrs: 'data-field="spotify"', words: uiText('uiOpnames.spotifyAfspeellijstPlaylistKoppelenDiensten'),
    open: s.state === 'expired', editor: body });
}

/** Load the state, then redraw the settings page. */
export async function loadSpotify(redraw: () => void) {
  if (!app.me) { status = null; return }
  const r = await api<Status>('GET', '/api/spotify', undefined, true);
  const next = r.ok ? r.j : null;
  if (JSON.stringify(next) !== JSON.stringify(status)) { status = next; redraw() }
  if (location.hash === '#diensten') {
    // The anchor is on the label, outside the folded editor. Reveal the
    // editor itself so both the service link and the bell lead to its actions.
    const editor = document.getElementById('sre-spotify');
    reveal(editor);
    editor?.closest('.srow')?.scrollIntoView({ block: 'start' });
  }
}

export function wireSpotify(root: HTMLElement, redraw: () => void) {
  root.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sp]');
    if (!b) return;
    if (b.dataset.sp === 'ask' || b.dataset.sp === 'withdraw') {
      const account = owner(), request = b.dataset.sp === 'ask';
      const email = request ? await modal({ title:t('slot.title'), field:{ label:t('slot.email'), type:'email' },
        note:esc(t('slot.consent')), ok:t('slot.ask') }) : null;
      // The settings may redraw behind the dialog (a live update, a late load): the button is then a stale copy, but
      // the request stands. Only another account in this tab drops it.
      if (account !== owner() || (request && typeof email !== 'string')) return;
      b.disabled = true;
      const r = request ? await api('POST', '/api/spotify/slot', {email})
        : await api('DELETE', '/api/spotify/slot/' + b.dataset.slot);
      if (account !== owner()) return;
      b.disabled = false;
      toast(t(r.ok ? request ? 'slot.sent' : 'slot.cancelled' : r.status === 400 ? 'slot.invalid' : 'slot.failed'));
      await loadSpotify(redraw);
      if (r.ok) root.querySelector<HTMLButtonElement>(request ? '[data-sp=withdraw]' : '[data-sp=ask]')?.focus();
      return;
    }
    if (b.dataset.sp === 'link') { b.disabled = true; setRefused(null); await startSpotifyLink(); b.disabled = false; return }
    if (b.dataset.sp === 'play') { await askWholeSongs(); return }
    if (b.dataset.sp === 'unlink') {
      const ok = await modal({ title: uiText('copy.unlinkSpotify'), ok: uiText('uiLiedjes.ontkoppelen'),
        note: uiText('uiOpnames.spotifyUnlinkNote') });
      if (!ok) return;
      const r = await api('DELETE', '/api/spotify/link');
      if (!r.ok) { toast(uiText('uiOpnames.ontkoppelenLukteNietProbeerHet')); return }
      if (app.me) app.me.spotify = 'none';
      toast(uiText('uiOpnames.spotifyUnlinked'), 4000);
      status = null;
      await loadSpotify(redraw);
    }
  });
}

// ---------- Naar Spotify ----------

interface Preview { name: string; songs: PlaylistSong[]; state: string; playlist: { id: string; url: string; tracks: string[]; shared?: boolean } | null }
type SaveRes = { id: string; url: string; count: number; created: boolean; profile?: boolean } & Record<string, unknown>;

const MSG: Record<string, string> = uiTable(() => ({
  relink: uiText('uiOpnames.jeSpotifyKoppelingIsVerlopen'),
  consent: uiText('uiOpnames.akkoordVraagtSpotifyOmAfspeellijsten'),
  gone: uiText('uiOpnames.deAfspeellijstBestaatNietMeer'),
  quota: uiText('uiOpnames.spotifyHeeftDezeServerEven'),
  empty: uiText('uiOpnames.geenVanDezeLiedjesHeeft'),
}));

// Spotify's `public` flag is only the profile listing; who can open the
// playlist (anyone with its link) only the Spotify app changes. Said plainly.
const VIS = uiTable(() => ({
  preview: uiText('uiOpnames.komtNietOpJeProfiel'),
  saved: uiText('uiOpnames.nietOpJeProfielWel'),
  listed: uiText('uiOpnames.spotifyZetHemTochOp'),
}));

/** A setlist (kind 'setlist', its id) or the werklijst as a playlist off the member's profile. */
export async function openSpotifyPlaylist(kind: 'setlist' | 'werklijst', id = 0) {
  const q = kind === 'setlist' ? `?kind=setlist&id=${id}` : '?kind=werklijst';
  const r = await api<Preview>('GET', '/api/spotify/playlist' + q);
  if (!r.ok) { toast(r.status === 0 ? uiText('uiAgenda.geenVerbinding') : uiText('uiOpnames.naarSpotifyLuktNuNiet')); return }
  style();
  const p = r.j, plan = playlistPlan(p.songs), made = p.playlist;
  const linked = p.state === 'linked';
  const back = document.activeElement as HTMLElement | null;
  const { dialog: d, show: showForm } = formDialog('ask'), hid = 'dlg' + uid();
  d.className = 'dlg spdlg'; d.setAttribute('aria-labelledby', hid);
  const change = made ? diffText(playlistDiff(made.tracks, plan.tracks)) : '';
  d.innerHTML = `<form method="dialog"><h2 id="${hid}">${icon('listen')}<span>${made ? uiText('uiOpnames.bijwerkenInSpotify') : uiText('setlist.spotify')}</span></h2>
    <p><b>${esc(p.name)}</b><br><span class="small">${p.songs.length} nummer${p.songs.length === 1 ? '' : 's'}${p.songs.some(x => x.reserve) ? ' · ' + esc(uiText('reserve.spotifyCount', { n: p.songs.filter(x => x.reserve).length })) : ''}</span></p>
    <p class="small" data-sp-count>${icon('check')} ${plan.tracks.length} met Spotify-link${plan.missing.length ? ` · ${icon('warn')} ${plan.missing.length} ${uiText('uiOpnames.zonderLink')}` : ''}</p>
    ${plan.missing.length ? `<ul class="small spmissing">${plan.missing.map(m => `<li><a href="/liedjes/${m.song}" data-sp-song>${esc(m.title || uiText('firstday.untitled'))}</a></li>`).join('')}</ul>
      <p class="small">${uiText('uiOpnames.zetEenSpotifyLinkBij')} <i>${uiText('uiOpnames.link')}</i>${uiText('uiOpnames.omHetMeeTeNemen')}</p>` : ''}
    ${!linked ? `<p class="small" data-sp-msg>${p.state === 'expired' ? MSG.relink : uiText('uiOpnames.koppelEerstJeEigenSpotify')}</p>`
      : made ? `<p class="small" data-sp-diff>${uiText('uiOpnames.alOpgeslagenInSpotifyNu')} ${esc(change)}.<br>${spotifyOpen(made.url, 'logo', '', false)}</p><div data-sp-sharebox></div>`
      : `<label class="dlgf"><span>${uiText('set.name')}</span><input name="name" maxlength="100" value="${esc(p.name)}"></label><p class="small" data-sp-vis>${VIS.preview}</p>`}
    <p class="small" role="status" data-sp-result></p>${made ? '' : '<div data-sp-sharebox></div>'}
    <div class="dlga"><button type="button" data-sp-close>${uiText('firstcard.close')}</button>
      ${!linked ? `<button type="button" class="pri" data-sp-link>${p.state === 'expired' ? uiText('uiOpnames.opnieuwKoppelen') : uiText('uiOpnames.spotifyKoppelen')}</button>`
        : `<button class="pri" data-sp-save${plan.tracks.length ? '' : ' disabled'}>${made ? uiText('uiOpnames.bijwerkenInSpotify') : uiText('uiOpnames.opslaanInSpotify')}</button>`}</div></form>`;
  document.body.append(d);
  let done = false;
  const end = () => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }) };
  const out = d.querySelector<HTMLElement>('[data-sp-result]')!;
  const actions = d.querySelector<HTMLElement>('.dlga')!;
  d.querySelector<HTMLButtonElement>('[data-sp-close]')!.onclick = end;
  d.querySelectorAll<HTMLElement>('[data-sp-song]').forEach(a => a.addEventListener('click', end));
  d.onclose = end;
  // Deel met de band and Delen (E42): once a playlist exists.
  let url = made?.url ?? '', shared = !!made?.shared;
  const box = d.querySelector<HTMLElement>('[data-sp-sharebox]');
  const drawShare = (note = '') => {
    if (!box) return;
    if (!url) { box.innerHTML = ''; return }
    box.innerHTML = `${kind === 'setlist' ? shared
      ? `<p class="small spband" data-sp-shared>${icon('check')} <span>${esc(t('spShare.shared'))}</span> <button type="button" class="sm" data-sp-unshare>${esc(t('spShare.unshare'))}</button></p>`
      : `<p class="small spband"><button type="button" class="sm" data-sp-band>${icon('share')} ${esc(t('spShare.band'))}</button> <span>${esc(t('spShare.bandHint'))}</span></p>` : ''}
      <p class="small spband"><button type="button" class="sm" data-sp-delen data-tip="${esc(t('spShare.delenTip'))}">${icon('share')} ${esc(t('spShare.delen'))}</button></p>
      ${kind === 'setlist' ? `<p class="small" data-sp-gone>${esc(t('spShare.gone'))}</p>` : ''}
      ${note ? `<p class="small" role="status">${esc(note)}</p>` : ''}`;
  };
  drawShare();
  box?.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-sp-delen')) { await shareLink(p.name, url); return }
    const want = b.hasAttribute('data-sp-band');
    if (!want && !b.hasAttribute('data-sp-unshare')) return;
    b.disabled = true;
    const r = await api('POST', '/api/spotify/playlist/share', { id, shared: want });
    if (!d.isConnected) return;
    if (!r.ok) { b.disabled = false; drawShare(r.status === 0 ? uiText('uiAgenda.geenVerbinding') : t('spShare.failed')); return }
    shared = want;
    forgetShared(id);
    drawShare();
    box?.querySelector<HTMLElement>(want ? '[data-sp-unshare]' : '[data-sp-band]')?.focus();
    const page = document.getElementById('lSpotify');
    if (page) fillShared(page, id);
  });
  const link = () => { void startSpotifyLink() };
  d.querySelector<HTMLButtonElement>('[data-sp-link]')?.addEventListener('click', link);
  const ask = (text: string, label: string, run: () => void) => {
    out.textContent = text;
    actions.querySelector('[data-sp-next]')?.remove();
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pri'; b.dataset.spNext = ''; b.textContent = label; b.onclick = run;
    actions.append(b);
    actions.querySelector<HTMLButtonElement>('[data-sp-save]')?.remove();
  };
  const save = async (fresh = false) => {
    const btn = d.querySelector<HTMLButtonElement>('[data-sp-save],[data-sp-next]');
    if (btn) btn.disabled = true;
    out.textContent = uiText('uiOpnames.bezigMetOpslaanInSpotify');
    const name = d.querySelector<HTMLInputElement>('input[name=name]')?.value.trim() || p.name;
    const res: ApiRes<SaveRes> = await api('POST', '/api/spotify/playlist', { kind, id, name, new: fresh });
    if (!d.isConnected) return;
    if (btn) btn.disabled = false;
    if (res.ok) {
      out.innerHTML = `${res.j.created ? 'Afspeellijst opgeslagen in Spotify' : 'Afspeellijst bijgewerkt in Spotify'} (${res.j.count} nummer${res.j.count === 1 ? '' : 's'}).<br>${spotifyOpen(res.j.url, 'logo', '')}<br><span data-sp-vis>${res.j.profile ? VIS.listed : VIS.saved}</span>`;
      toast(res.j.profile ? uiText('uiOpnames.opgeslagenInSpotifyMaarHij') : res.j.created ? uiText('uiOpnames.afspeellijstOpgeslagenInSpotify') : uiText('uiOpnames.afspeellijstBijgewerktInSpotify'), res.j.profile ? 7000 : 4000, res.j.profile ? 'nod' : 'sing');
      // Done: what is left is opening it in Spotify or closing the sheet.
      d.querySelector('[data-sp-save]')?.remove();
      d.querySelector('label.dlgf')?.remove();
      url = res.j.url;
      drawShare();
      d.querySelector<HTMLElement>('[data-sp-open]')?.focus();
      return;
    }
    const j = res.j as Record<string, unknown> | null;
    if (j?.gone) { ask(MSG.gone, uiText('uiOpnames.nieuweMaken'), () => void save(true)); return }
    if (j?.relink) { if (app.me) app.me.spotify = 'expired'; ask(MSG.relink, uiText('uiOpnames.opnieuwKoppelen'), link); return }
    if (j?.consent) { ask(MSG.consent, uiText('uiOpnames.toestemmingGeven'), link); return }
    if (j?.plek && app.me) app.me.spotify = 'none'; // the server removed the link
    out.textContent = j?.quota ? MSG.quota : j?.plek ? uiText('spotifyWhy.plekNow') : j?.refused ? uiText('spotifyWhy.refusedNow') : j?.owner ? uiText('spotifyWhy.ownerNow') : j?.premium ? uiText('spotifyWhy.premium') : j?.empty ? MSG.empty : res.status === 0 ? uiText('uiAgenda.geenVerbinding') : uiText('uiOpnames.geenVerbindingMetSpotifyProbeer');
  };
  d.querySelector('form')!.onsubmit = e => { e.preventDefault(); if (d.querySelector('[data-sp-save]')) void save() };
  showForm();
  (d.querySelector<HTMLElement>('input[name=name]') ?? d.querySelector<HTMLElement>('.dlga .pri') ?? d.querySelector<HTMLElement>('[data-sp-close]'))?.focus();
}

/** Delen (the group app): the OS share sheet, else the clipboard, else the line to copy by hand. */
async function shareLink(name: string, url: string) {
  const text = `${name} → ${url}`;
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title: name, text: name, url }); return }
    catch (e) { if ((e as DOMException)?.name === 'AbortError') return }
  }
  if (await copy(text)) { toast(t('spShare.copied'), 5000, 'nod'); return }
  await modal({ title: t('spShare.copyTitle'), note: `<span class="selectall">${esc(text)}</span>`, ok: t('spShare.done') });
}

// ---------- the set's shared playlists ----------

interface Shared { url: string; by: string; mine: boolean; updated_at: number; stale: boolean }
// Per set and revision, briefly: a reorder asks again, a reload always does.
const sharedSeen = new Map<string, { at: number; html: string; ask?: Promise<void> }>();
const sharedKey = (set: number) => set + ':' + ((document.getElementById('lSpotify')?.dataset.rev) ?? '');
function forgetShared(set: number) { for (const k of [...sharedSeen.keys()]) if (k.startsWith(set + ':')) sharedSeen.delete(k) }
function sharedRow(s: Shared) {
  return `<p class="small spbandrow" data-sp-band-row>${icon('listen')} <a data-sp-playlist href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(t('spShare.row'))} ${icon('open')}</a>
    <span>${esc(t('spShare.by', { name: s.by, day: day(s.updated_at) }))}</span>${s.stale
      ? ` <span data-sp-stale>${esc(s.mine ? t('spShare.staleMine') : t('spShare.stale', { name: s.by }))}</span>${s.mine ? ` <button type="button" class="sm" data-a="spotify">${esc(uiText('uiOpnames.bijwerkenInSpotify'))}</button>` : ''}` : ''}</p>`;
}
/** What the set shows now (from the last answer), for drawing it in place. */
export function sharedPlaylistsHtml(set: number, rev: number): string {
  if (!app.me?.spotify || !set) return '';
  style();
  return `<div id="lSpotify" data-set="${set}" data-rev="${rev}">${sharedSeen.get(set + ':' + rev)?.html ?? ''}</div>`;
}
/** Ask the server for the set's shared playlists when the last answer is old or for another revision. */
export function fillShared(box: HTMLElement | null, set: number) {
  if (!box || !app.me?.spotify || !set) return;
  const key = sharedKey(set), seen = sharedSeen.get(key);
  if (seen && (seen.ask || Date.now() - seen.at < 20000)) return;
  const entry = { at: Date.now(), html: seen?.html ?? '', ask: undefined as Promise<void> | undefined };
  sharedSeen.set(key, entry);
  entry.ask = api<Shared[]>('GET', '/api/spotify/playlist/shared?id=' + set, undefined, true).then(r => {
    entry.ask = undefined; entry.at = Date.now();
    entry.html = r.ok && Array.isArray(r.j) ? r.j.map(sharedRow).join('') : entry.html;
    const now = document.getElementById('lSpotify');
    if (now && now.dataset.set === String(set) && sharedKey(set) === key && now.innerHTML !== entry.html) now.innerHTML = entry.html;
  });
}

const spotifyCSS = `.spcard{display:grid;gap:8px}.spcard p{margin:0}.spwhy{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:8px;background:var(--card);border-left:3px solid var(--warn)}.spwhy svg{flex:none;margin-top:2px}.spcard .row{align-items:center;gap:10px;flex-wrap:wrap}
.spshare summary{cursor:pointer}.spband{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}.spband svg{flex:none}
#lSpotify:empty{display:none}.spbandrow{display:flex;gap:6px 8px;align-items:center;flex-wrap:wrap;margin:4px 0}.spbandrow a{display:inline-flex;gap:4px;align-items:center;font-weight:600;min-height:32px}.spbandrow [data-sp-stale]{font-style:italic}.spdlg .spmissing{margin:4px 0;padding-left:20px}.spdlg form{overflow-wrap:anywhere}`;
