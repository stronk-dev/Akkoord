// Verder luisteren and Verder meespelen (W54; the band leader's choice of 23 Dec
// for S99: everything stops on a band switch, and coming back offers to go on).
// A band switch stays a fresh page, so nothing of one band lives in another's
// tab. Before this page goes (a switch, a reload, closing the tab), the playing
// take's second and Meespelen's song and section are kept in localStorage under
// this band and member's key (resumepure.ts). Back in the band, the mini
// player's place offers them until they are used, dismissed or overtaken by new
// playback. Only ids, a title the member saw and positions are kept; nothing is
// sent anywhere, and sign-out removes it (drafts.ts clearDrafts).

import { api, app, band, esc, nav, on, owner, toast } from './core.ts';
import { icon } from './icons.ts';
import { t } from './i18n.ts';
import * as P from './recplayer.ts';
import { playerRec, type Rec } from './recordings.ts';
import { alongSpot, resumeAlong, dockOpen, samenFollowing } from './follow.ts';
import { readSpot, writeSpot, resumeKey, worthKeeping, type Spot } from './resumepure.ts';
import { sweepDrafts } from './drafts.ts';

let who = '';
let offer: Spot = {}; // what is offered now (read once when the band's page starts)
let recTouched = false, alongTouched = false; // something played or closed on this page: the stored spot follows the page

const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } };
function write(k: string, s: Spot) {
  const v = writeSpot(s);
  try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k) } catch { /* storage blocked */ }
}

/** Keep where this page is, for the next visit of this band. */
function keep() {
  if (!who || who !== owner()) return;
  const k = resumeKey(who), stored = readSpot(read(k), Date.now()), now = Date.now();
  const next: Spot = { ...stored };
  const r = P.resumeSpot();
  if (r && worthKeeping(r.t, r.duration)) next.rec = { id: r.id, name: r.name, t: Math.round(r.t * 10) / 10, at: now };
  else if (r || recTouched) delete next.rec;
  else if (!offer.rec) delete next.rec; // dismissed or used here
  const a = alongSpot();
  if (a) next.along = { ...a, t: Math.round(a.t * 10) / 10, at: now };
  else if (a || alongTouched) delete next.along;
  else if (!offer.along) delete next.along;
  write(k, next);
}

function html(): string {
  // While following Samen the leader decides what sounds: an offer to play would cut across it.
  if (samenFollowing()) return '';
  const rows: string[] = [];
  if (offer.rec) rows.push(`<div class="rmo"><button type="button" class="rmgo" data-m="resume-rec">${icon('play')}<span><b>${esc(t('resume.listen', { time: P.clock(offer.rec.t) }))}</b><small>${esc(offer.rec.name || t('firstcard.recording'))}</small></span></button>
    <button type="button" class="sm rmx" data-m="resume-x-rec" aria-label="${esc(t('resume.dismiss'))}" data-tip="${esc(t('resume.dismiss'))}">${icon('x')}</button></div>`);
  if (offer.along) rows.push(`<div class="rmo"><button type="button" class="rmgo" data-m="resume-along">${icon('listen')}<span><b>${esc(offer.along.section ? t('resume.along', { section: offer.along.section }) : t('resume.alongPlain'))}</b><small>${esc(offer.along.title || t('uiShell.liedje'))}</small></span></button>
    <button type="button" class="sm rmx" data-m="resume-x-along" aria-label="${esc(t('resume.dismiss'))}" data-tip="${esc(t('resume.dismiss'))}">${icon('x')}</button></div>`);
  return rows.join('');
}

async function tap(m: string) {
  if (m === 'resume-x-rec') { offer.rec = undefined; keep(); P.redrawMini(); return }
  if (m === 'resume-x-along') { offer.along = undefined; keep(); P.redrawMini(); return }
  if (m === 'resume-rec' && offer.rec) {
    const r = offer.rec;
    offer.rec = undefined; P.redrawMini();
    const g = await api<Rec>('GET', `/api/recordings/${r.id}`, undefined, true);
    if (!g.ok) { keep(); toast(t('resume.gone'), 5000, 'shake'); return }
    P.loadRec(playerRec(g.j)); P.setLoop(null); P.setUntil(null); P.seek(r.t); P.play();
    return;
  }
  if (m === 'resume-along' && offer.along) {
    const a = offer.along;
    offer.along = undefined; P.redrawMini();
    nav(`/liedjes/${a.song}`);
    // Meespelen plays along with the song on screen: wait for the song page to show it.
    const until = Date.now() + 8000;
    while (Date.now() < until && !document.querySelector(`#vSongs.active #pages .ak-sh`)) await new Promise(r => setTimeout(r, 100));
    if (!location.pathname.endsWith(`/liedjes/${a.song}`)) return;
    void resumeAlong(a.source, a.t);
  }
}

/** Once per page, when the member of this band is known. */
export function initResume() {
  const start = () => {
    if (who || !app.me || !band() || !owner()) return;
    who = owner();
    offer = readSpot(read(resumeKey(who)), Date.now());
    P.setResumeOffer({ html, tap: m => { void tap(m) } });
    sweepDrafts(); // this band's drafts older than 30 days
  };
  on('me', () => { if (who && owner() !== who) { offer = {}; who = ''; P.redrawMini() } start() });
  start();
  // New playback overtakes an offer: the page's own state is what is kept from now on.
  P.onPlayer(e => {
    if (e !== 'state') return;
    if (P.isPlaying() && P.resumeSpot()) { recTouched = true; if (offer.rec) { offer.rec = undefined } }
    if (dockOpen()) { alongTouched = true; if (offer.along) offer.along = undefined }
  });
  addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep() });
}
