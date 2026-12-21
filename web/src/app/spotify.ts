// A member's own Spotify (DESIGN §7.0c), shown only while the administrator
// offers it (Beheer → Zoekdiensten → Spotify):
//   Ik → Instellingen → Diensten   link, unlink, expiry (this file: spotifyHtml/wireSpotify)
//   Setlijst → Meer, Werklijst     Naar Spotify: a playlist off the profile (openSpotifyPlaylist)
//   Meespelen                      whole songs (askWholeSongs; player.ts, spotifyplay.ts)
// The server keeps the refresh token and talks to Spotify; the page sees
// dates, states, the playlist's public link and, for the Web Playback SDK
// only, a short-lived access token it keeps in memory.

import { t } from './i18n.ts';
import { api, app, esc, nav, owner, toast, uid, modal, settings, setSetting, type ApiRes, formDialog } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';
import { row, reveal } from './settingsui.ts';
import { playlistPlan, playlistDiff, diffText, type PlaylistSong } from '../song/playlist.ts';

interface Status {
  enabled: boolean; ready?: boolean; state?: 'none' | 'linked' | 'expired';
  linked_at?: number; expires_at?: number; ended_at?: number; features?: string[];
  seats?: { used: number; total: number };
  slot?: number;
}

const day = (t?: number) => t ? new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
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
  toast(r.j?.unavailable ? 'Spotify is op deze server nu niet beschikbaar.' : 'Koppelen lukt nu niet. Probeer het later opnieuw.', 7000);
}

const RESULT: Record<string, [string, 'sing' | undefined]> = {
  gekoppeld: ['Spotify gekoppeld.', 'sing'],
  geweigerd: ['Koppelen geannuleerd. Er is niets bewaard.', undefined],
  fout: ['Koppelen met Spotify lukte niet. Probeer het later opnieuw.', undefined],
  spelen: ['Hele nummers via je Spotify staan aan. Druk op afspelen.', 'sing'],
  'spelen-geweigerd': ['Geen toestemming gegeven. De speler speelt fragmenten; aanzetten kan later in Ik → Instellingen.', undefined],
};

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

const CONSENT = 'Akkoord vraagt Spotify om muziek af te spelen in deze browser en op je eigen Spotify-apparaten. Daarvoor moet je bij Spotify ook je naam en e-mailadres laten zien; Akkoord vraagt die nooit op en bewaart niets van Spotify. Werkt alleen met Spotify Premium.';

/** Zet Hele nummers aan: the switch on, and Spotify's consent for the play scopes when it is still missing. */
export async function askWholeSongs(): Promise<void> {
  if (!settings.spPlay) setSetting('spPlay', true);
  const s = await spotifyStatus();
  if (s?.state === 'linked' && playGranted(s)) { toast('Hele nummers via je Spotify staan aan. Druk op afspelen.', 5000, 'sing'); return }
  const ok = await modal({ title: 'Hele nummers via je Spotify', ok: 'Naar Spotify', note: CONSENT });
  if (!ok) return;
  await startSpotifyLink('play', location.pathname);
}

/** Back from Spotify (/ik/instellingen?spotify=…): say how it went, once. */
export function spotifyReturn() {
  const q = new URLSearchParams(location.search), v = q.get('spotify');
  if (!v) return;
  q.delete('spotify');
  history.replaceState(history.state, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
  if (v === 'plek' || v === 'vol') {
    if (location.hash !== '#diensten') nav('/ik/instellingen#diensten');
    toast(t(v === 'vol' ? 'slot.full' : 'slot.hint'), 7000);
    return;
  }
  const [text, mood] = RESULT[v] ?? RESULT.fout;
  toast(text, 9000, mood);
}

/** The Diensten group in Ik → Instellingen; empty while the admin has not switched it on. */
export function spotifyHtml(): string {
  const s = status;
  if (!s?.enabled) return '';
  style();
  const seats = s.seats ? `${Math.max(0, s.seats.total - s.seats.used)} van ${s.seats.total} vrij` : '';
  const share = `<details class="spshare"><summary class="small">Wat deelt Akkoord met Spotify?</summary>
    <p class="small">Alleen de naam van een afspeellijst die jij ziet en kiest, de Spotify-nummers die al bij jullie liedjes staan en, bij hele nummers, waar in het nummer je bent. Nooit teksten, akkoorden, bandnamen of leden. Akkoord bewaart je koppeling versleuteld, zet afspeellijsten niet op je profiel en bewaart niets van wat Spotify terugstuurt (geen naam, e-mailadres of apparaten).</p></details>`;
  let body: string;
  if (s.state === 'linked') {
    const left = s.expires_at ? Math.ceil((s.expires_at - Date.now() / 1000) / 86400) : 99;
    body = `<p data-sp-state="linked"><b>Gekoppeld</b> <span class="small">sinds ${esc(day(s.linked_at))}</span></p>
      <p class="small">Gebruikt voor: ${[s.features?.includes('playlists') ? 'afspeellijsten maken' : '', playGranted(s) ? 'hele nummers afspelen' : ''].filter(Boolean).join(' en ') || 'nog niets'}.</p>
      <p class="small" data-sp-play>${playGranted(s)
        ? 'Hele nummers spelen via je eigen Spotify (Premium): hier in de browser of op je Spotify-app. Kies hieronder hoe.'
        : `Hele nummers spelen via je eigen Spotify (Premium) als je dat aanzet. Akkoord vraagt Spotify daar eerst toestemming voor. <button class="sm" data-sp="play">Zet Hele nummers aan</button>`}</p>
      ${left <= 14 ? `<p class="small" data-sp-soon>Verloopt over ${left} dag${left === 1 ? '' : 'en'}. Spotify vraagt elk half jaar opnieuw toestemming. <button class="sm" data-sp="link">Vernieuwen</button></p>` : ''}
      ${share}
      <div class="row"><button data-sp="unlink">Ontkoppelen</button><a class="small" href="https://www.spotify.com/account/apps/" target="_blank" rel="noopener noreferrer">Ook bij Spotify intrekken ${icon('open')}</a></div>`;
  } else {
    const full = !!s.seats && s.seats.used >= s.seats.total;
    body = `${s.state === 'expired' ? `<p data-sp-state="expired"><b>Verlopen</b> <span class="small">op ${esc(day(s.ended_at))}. Spotify vraagt elk half jaar opnieuw toestemming.</span></p>`
        : '<p data-sp-state="none"><b>Niet gekoppeld</b></p>'}
      <p class="small">Koppel je eigen Spotify om setlijsten en je werklijst als afspeellijst in je Spotify op te slaan, niet op je profiel. Akkoord krijgt alleen toegang tot wat je hier gebruikt. Ontkoppelen kan altijd.</p>
      ${share}
      <div class="row"><button class="pri" data-sp="link"${full || !s.ready ? ' disabled' : ''}>${s.state === 'expired' ? 'Opnieuw koppelen' : 'Spotify koppelen'}</button><span class="small">${!s.ready ? 'Spotify is op deze server nu niet beschikbaar.' : full ? '' : 'Plekken: ' + seats}</span></div>
      ${s.slot ? `<div class="row"><span role="status" data-sp-pending>${esc(t('slot.sent'))}</span>
          <button class="sm" data-sp="withdraw" data-slot="${s.slot}">${esc(t('slot.withdraw'))}</button></div>`
        : s.ready ? `<div class="row"><span class="small">${esc(t(full ? 'slot.full' : 'slot.hint'))}</span>
          <button data-sp="ask">${esc(t('slot.ask'))}</button></div>` : ''}`;
  }
  const value = s.state === 'linked' ? 'Gekoppeld' : s.state === 'expired' ? 'Verlopen' : 'Niet gekoppeld';
  return row({ id: 'spotify', label: 'Spotify', labelId: 'diensten', value, cls: 'spcard', attrs: 'data-field="spotify"', words: 'spotify afspeellijst playlist koppelen diensten',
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
      if (account !== owner() || !b.isConnected || (request && typeof email !== 'string')) return;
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
    if (b.dataset.sp === 'link') { b.disabled = true; await startSpotifyLink(); b.disabled = false; return }
    if (b.dataset.sp === 'play') { await askWholeSongs(); return }
    if (b.dataset.sp === 'unlink') {
      const ok = await modal({ title: 'Spotify ontkoppelen?', ok: 'Ontkoppelen',
        note: 'Akkoord vergeet je Spotify-koppeling en de afspeellijsten die het voor je bijhield. De afspeellijsten zelf blijven in Spotify staan. Wil je Akkoord ook bij Spotify de toegang ontnemen? Dat doe je op spotify.com bij Apps.' });
      if (!ok) return;
      const r = await api('DELETE', '/api/spotify/link');
      if (!r.ok) { toast('Ontkoppelen lukte niet. Probeer het opnieuw.'); return }
      if (app.me) app.me.spotify = 'none';
      toast('Spotify ontkoppeld.', 4000);
      status = null;
      await loadSpotify(redraw);
    }
  });
}

// ---------- Naar Spotify ----------

interface Preview { name: string; songs: PlaylistSong[]; state: string; playlist: { id: string; url: string; tracks: string[] } | null }
type SaveRes = { id: string; url: string; count: number; created: boolean; profile?: boolean } & Record<string, unknown>;

const MSG: Record<string, string> = {
  relink: 'Je Spotify-koppeling is verlopen. Opnieuw koppelen?',
  consent: 'Akkoord vraagt Spotify om afspeellijsten te mogen maken.',
  gone: 'De afspeellijst bestaat niet meer in Spotify. Nieuwe maken?',
  quota: 'Spotify heeft deze server even afgeremd. Probeer het later.',
  plek: 'Je Spotify-account moet eerst worden toegevoegd door de beheerder.',
  empty: 'Geen van deze liedjes heeft een Spotify-link.',
};

// Spotify's `public` flag is only the profile listing; who can open the
// playlist (anyone with its link) only the Spotify app changes. Said plainly.
const VIS = {
  preview: 'Komt niet op je profiel. Wie de link heeft, kan hem wel openen: helemaal privé maken kan alleen in Spotify.',
  saved: 'Niet op je profiel, wel te openen met de link totdat je in Spotify bij de lijst kiest voor ⋯ → Privé maken.',
  listed: 'Spotify zet hem toch op je profiel. Haal hem eraf in Spotify bij de lijst: ⋯ → Verwijderen uit profiel.',
};

/** A setlist (kind 'setlist', its id) or the werklijst as a playlist off the member's profile. */
export async function openSpotifyPlaylist(kind: 'setlist' | 'werklijst', id = 0) {
  const q = kind === 'setlist' ? `?kind=setlist&id=${id}` : '?kind=werklijst';
  const r = await api<Preview>('GET', '/api/spotify/playlist' + q);
  if (!r.ok) { toast(r.status === 0 ? 'Geen verbinding.' : 'Naar Spotify lukt nu niet.'); return }
  style();
  const p = r.j, plan = playlistPlan(p.songs), made = p.playlist;
  const linked = p.state === 'linked';
  const back = document.activeElement as HTMLElement | null;
  const { dialog: d, show: showForm } = formDialog('ask'), hid = 'dlg' + uid();
  d.className = 'dlg spdlg'; d.setAttribute('aria-labelledby', hid);
  const change = made ? diffText(playlistDiff(made.tracks, plan.tracks)) : '';
  d.innerHTML = `<form method="dialog"><h2 id="${hid}">${icon('listen')}<span>${made ? 'Bijwerken in Spotify' : 'Naar Spotify'}</span></h2>
    <p><b>${esc(p.name)}</b><br><span class="small">${p.songs.length} nummer${p.songs.length === 1 ? '' : 's'}</span></p>
    <p class="small" data-sp-count>${icon('check')} ${plan.tracks.length} met Spotify-link${plan.missing.length ? ` · ${icon('warn')} ${plan.missing.length} zonder link` : ''}</p>
    ${plan.missing.length ? `<ul class="small spmissing">${plan.missing.map(m => `<li><a href="/liedjes/${m.song}" data-sp-song>${esc(m.title || 'Naamloos')}</a></li>`).join('')}</ul>
      <p class="small">Zet een Spotify-link bij het liedje (bij Bronnen of als <i>Link:</i>) om het mee te nemen.</p>` : ''}
    ${!linked ? `<p class="small" data-sp-msg>${p.state === 'expired' ? MSG.relink : 'Koppel eerst je eigen Spotify. Dat kan ook in Ik → Instellingen → Diensten.'}</p>`
      : made ? `<p class="small" data-sp-diff>Al opgeslagen in Spotify · nu: ${esc(change)}. <a href="${esc(made.url)}" target="_blank" rel="noopener noreferrer">Openen in Spotify ${icon('open')}</a></p>`
      : `<label class="dlgf"><span>Naam</span><input name="name" maxlength="100" value="${esc(p.name)}"></label><p class="small" data-sp-vis>${VIS.preview}</p>`}
    <p class="small" role="status" data-sp-result></p>
    <div class="dlga"><button type="button" data-sp-close>Sluiten</button>
      ${!linked ? `<button type="button" class="pri" data-sp-link>${p.state === 'expired' ? 'Opnieuw koppelen' : 'Spotify koppelen'}</button>`
        : `<button class="pri" data-sp-save${plan.tracks.length ? '' : ' disabled'}>${made ? 'Bijwerken in Spotify' : 'Opslaan in Spotify'}</button>`}</div></form>`;
  document.body.append(d);
  let done = false;
  const end = () => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }) };
  const out = d.querySelector<HTMLElement>('[data-sp-result]')!;
  const actions = d.querySelector<HTMLElement>('.dlga')!;
  d.querySelector<HTMLButtonElement>('[data-sp-close]')!.onclick = end;
  d.querySelectorAll<HTMLElement>('[data-sp-song]').forEach(a => a.addEventListener('click', end));
  d.onclose = end;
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
    out.textContent = 'Bezig met opslaan in Spotify…';
    const name = d.querySelector<HTMLInputElement>('input[name=name]')?.value.trim() || p.name;
    const res: ApiRes<SaveRes> = await api('POST', '/api/spotify/playlist', { kind, id, name, new: fresh });
    if (!d.isConnected) return;
    if (btn) btn.disabled = false;
    if (res.ok) {
      out.innerHTML = `${res.j.created ? 'Afspeellijst opgeslagen in Spotify' : 'Afspeellijst bijgewerkt in Spotify'} (${res.j.count} nummer${res.j.count === 1 ? '' : 's'}). <a data-sp-open href="${esc(res.j.url)}" target="_blank" rel="noopener noreferrer">Openen in Spotify ${icon('open')}</a><br><span data-sp-vis>${res.j.profile ? VIS.listed : VIS.saved}</span>`;
      toast(res.j.profile ? 'Opgeslagen in Spotify, maar hij staat op je profiel.' : res.j.created ? 'Afspeellijst opgeslagen in Spotify.' : 'Afspeellijst bijgewerkt in Spotify.', res.j.profile ? 7000 : 4000, res.j.profile ? 'nod' : 'sing');
      // Done: what is left is opening it in Spotify or closing the sheet.
      d.querySelector('[data-sp-save]')?.remove();
      d.querySelector('label.dlgf')?.remove();
      d.querySelector<HTMLElement>('[data-sp-open]')?.focus();
      return;
    }
    const j = res.j as Record<string, unknown> | null;
    if (j?.gone) { ask(MSG.gone, 'Nieuwe maken', () => void save(true)); return }
    if (j?.relink) { if (app.me) app.me.spotify = 'expired'; ask(MSG.relink, 'Opnieuw koppelen', link); return }
    if (j?.consent) { ask(MSG.consent, 'Toestemming geven', link); return }
    out.textContent = j?.quota ? MSG.quota : j?.plek ? MSG.plek : j?.empty ? MSG.empty : res.status === 0 ? 'Geen verbinding.' : 'Geen verbinding met Spotify. Probeer het later.';
  };
  d.querySelector('form')!.onsubmit = e => { e.preventDefault(); if (d.querySelector('[data-sp-save]')) void save() };
  showForm();
  (d.querySelector<HTMLElement>('input[name=name]') ?? d.querySelector<HTMLElement>('.dlga .pri') ?? d.querySelector<HTMLElement>('[data-sp-close]'))?.focus();
}

const spotifyCSS = `.spcard{display:grid;gap:8px}.spcard p{margin:0}.spcard .row{align-items:center;gap:10px;flex-wrap:wrap}
.spshare summary{cursor:pointer}.spdlg .spmissing{margin:4px 0;padding-left:20px}.spdlg form{overflow-wrap:anywhere}`;
