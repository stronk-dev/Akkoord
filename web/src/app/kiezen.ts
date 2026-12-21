import { t as uiText, uiAttribute } from './i18n.ts';
// Kiezen, step 1 of the song loop (docs/UX.md §1): one route. Proposing makes
// a song with status Suggestie, and that song carries its conversation: the
// votes and the discussion are its open proposal (store/kiezen.go). Every
// way in (Liedjes → + Liedje, Overleg, search, a shared link from another
// app) opens the same form, proposeSong. On the song page the Kiezen card
// puts listening before reacting: Luisteren first, then Ja / Nee / Maakt
// niet uit, the tally, who has not reacted yet and the conversation. The
// status is the decision: Naar Uitzoeken, or Niet meer.

import { formDialog, api, esc, app, toast, nav, may, arm, uid } from './core.ts';
import { icon } from './icons.ts';
import { avatar } from './avatar.ts';
import { ago } from './quorum.ts';
import { overlegCss } from './talkcss.ts';
import { onLive } from './live.ts';
import { openThread, refreshTalk } from './overleg.ts';
import { CHOICES, tally, state, cleanLink, type Thread, type Choice, type Proposal } from './threads.ts';
import { mediaOf } from '../song/media.ts';
import { songReference } from './recordings.ts';

export type { Proposal } from './threads.ts';
export { fromShare } from './threads.ts';

/** The one Voorstellen form: a bottom sheet on a phone, Title first and the
 *  rest optional, so a member proposes a song with one thumb. On success the
 *  new song opens with its Kiezen card. */
export function proposeSong(pre: Proposal = {}): Promise<number | null> {
  overlegCss();
  if (!may('beheer')) { toast(uiText('uiLiedjes.alleenLedenStellenLiedjesVoor'), 5000); return Promise.resolve(null) }
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask'), id = 'dlg' + uid();
    d.className = 'dlg kzdlg'; d.setAttribute('aria-labelledby', id);
    d.innerHTML = `<form><h2 id="${id}">${icon('bulb')}<span>${uiText('uiLiedjes.liedjeVoorstellen')}</span></h2>
      <p class="small">${uiText('uiLiedjes.hetKomtAls')} <b>${uiText('songs.stSuggestie')}</b> ${uiText('uiLiedjes.inLiedjesDeBandLuistert')}</p>
      <label class="dlgf"><span>${uiText('firstbook.title')}</span><input name="title" required maxlength="120" autocomplete="off" value="${esc(pre.title ?? '')}"></label>
      <label class="dlgf"><span>${uiText('firstbook.artist')} <i class="small">${uiText('uiLiedjes.magLeeg')}</i></span><input name="artist" maxlength="120" autocomplete="off" value="${esc(pre.artist ?? '')}"></label>
      <label class="dlgf"><span>${uiText('uiLiedjes.linkOmTeLuisteren')} <i class="small">${uiText('uiLiedjes.spotifyYouTubeMagLeeg')}</i></span><input name="link" type="url" inputmode="url" maxlength="500" placeholder="https://…" value="${esc(pre.link ?? '')}"></label>
      <label class="dlgf"><span>${uiText('uiLiedjes.waaromDitNummer')} <i class="small">${uiText('uiLiedjes.magLeeg')}</i></span><textarea name="text" rows="2" maxlength="2000">${esc(pre.text ?? '')}</textarea></label>
      <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri">${icon('bulb')} ${uiText('search.proposeHead')}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: number | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); if (v === null) back?.focus?.({ preventScroll: true }); resolve(v) };
    const f = d.querySelector('form')!, val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement).value ?? '').trim();
    f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => end(null);
    d.onclose = () => end(null);
    f.onsubmit = async e => {
      e.preventDefault();
      const link = cleanLink(val('link'));
      if (link === null) { toast('Die link werkt niet; begin hem met https://', 5000, 'shake'); return }
      const go = f.querySelector<HTMLButtonElement>('button.pri')!;
      go.disabled = true;
      const r = await api<Thread>('POST', '/api/threads', { kind: 'add', title: val('title'), artist: val('artist'), link, text: val('text'), song: pre.song ?? 0 });
      go.disabled = false;
      if (!r.ok) { toast(r.status === 409 ? uiText('uiLiedjes.ditLiedjeIsAlVoorgesteld') : r.status === 403 ? uiText('uiLiedjes.alleenLedenStellenLiedjesVoor2') : uiText('uiLiedjes.voorstellenLukteNietProbeerHet'), 5000, 'shake'); return }
      end(r.j.song ?? null);
      toast(uiText('uiLiedjes.voorgesteldDeBandKanNu'), 5000, 'nod');
      refreshTalk();
      if (r.j.song) nav(`/liedjes/${r.j.song}`);
    };
    showForm();
    const first = f.querySelector<HTMLInputElement>(pre.title ? (pre.link ? 'textarea' : '[name=link]') : '[name=title]');
    first?.focus();
  });
}

// ---------- the Kiezen card on a Suggestie song ----------
interface CardSong { id: number; status: string; title: string }
let shown: { song: number; thread: Thread | null; links: string[]; ref: boolean; listened: boolean } | null = null;
let loading = 0;

/** Draw (or hide) the card for the open song. links: the song's links to listen to. */
export async function drawKiezen(song: CardSong | null, links: string[]) {
  const box = document.getElementById('sKiezen');
  if (!box) return;
  if (!song || song.status !== 'suggestie' || !app.me) { box.hidden = true; box.innerHTML = ''; shown = null; return }
  overlegCss();
  const same = shown?.song === song.id;
  if (!same) shown = { song: song.id, thread: null, links, ref: false, listened: false };
  else shown!.links = links;
  const ticket = ++loading;
  // Something to hear: the song's links, else the band's reference take (Meespelen plays it).
  const [r, ref] = await Promise.all([api<Thread[]>('GET', `/api/threads?song=${song.id}`, undefined, true), links.length ? null : songReference(song.id).catch(() => null)]);
  if (ticket !== loading || shown?.song !== song.id) return;
  shown.ref = !!ref;
  const ts = r.ok ? r.j : [];
  shown.thread = ts.find(t => t.kind === 'add' && !t.closed_at) ?? null;
  render();
  // ?luister=1 (Vandaag's "Luister en stem", Overleg's Luisteren): start the music right away.
  const u = new URL(location.href);
  if (u.searchParams.get('luister') === '1') {
    u.searchParams.delete('luister'); history.replaceState(null, '', u);
    document.querySelector<HTMLElement>('#sKiezen [data-kz=listen]')?.click();
  }
}

function render() {
  const box = document.getElementById('sKiezen'), s = shown;
  if (!box || !s) return;
  const t = s.thread, lid = may('beheer');
  const playable = s.links.filter(l => mediaOf(l)), listenTo = playable[0] ?? s.links[0] ?? '';
  const mine = t?.votes?.find(v => v.member === app.me?.id)?.choice;
  const st = t ? state(t) : 'open';
  const parts = t ? tally(t) : [];
  const words = parts.map(p => `${p.label} ${p.n}`).join(', ');
  const waiting = (t?.waiting ?? []).map(v => v.member === app.me?.id ? 'jij' : v.name);
  const who = t ? `${uiText('uiLiedjes.voorgesteldDoor')} ${esc(t.creator || '?')}, ${esc(ago(Date.now() - t.created_at))}` : uiText('uiLiedjes.eenIdeeZullenWeDit');
  const listen = listenTo || s.ref ? `<button class="${s.listened || mine ? '' : 'pri '}kzlisten" data-kz="listen">${icon('listen')} ${uiText('firstchannel.listen')}${playable.length || !listenTo ? '' : ' ↗'}</button>` : '';
  const votes = lid && st !== 'applied' && st !== 'closed'
    ? `<div class="tkquick kzvote" role="group" aria-label="${uiAttribute('uiLiedjes.watVindJijVanDit')}">${CHOICES.map(([c, l]) => `<button class="sm${mine === c ? ' on' : ''}" data-kz-vote="${c}" aria-pressed="${mine === c}">${l}</button>`).join('')}</div>` : '';
  const decide = !lid || !t ? '' : st === 'accepted'
    ? `<button class="sm pri" data-kz="apply">${icon('check')} ${uiText('uiLiedjes.naarUitzoeken')}</button>`
    : st === 'rejected' ? `<button class="sm" data-kz="retire">${icon('archive')} ${uiText('songs.stNietmeer')}</button>` : '';
  box.innerHTML = `<div class="kzcard" role="region" aria-label="${uiAttribute('firstsub.pick')}">
    <p class="kzhead">${icon('bulb')}<b>${uiText('songs.stSuggestie')}</b><span class="small">${who}</span></p>
    ${listen || votes ? `<div class="kzrow">${listen}${listen && votes ? `<span class="small kzthen">${s.listened || mine ? uiText('uiLiedjes.watVindJij') : uiText('uiLiedjes.eerstLuisterenDanReageren')}</span>` : ''}${votes}</div>` : ''}
    ${!lid ? `<p class="small">${uiText('uiLiedjes.deLedenKiezenOfDit')}</p>` : ''}
    ${t && parts.some(p => p.n) ? `<div class="tkbar" role="img" aria-label="${esc(words)}">${parts.filter(p => p.n).map(p => `<i class="tb-${p.key}" style="flex:${p.n}"></i>`).join('')}</div>
      <p class="small tkbarw">${parts.map(p => `<span class="tw-${p.key}"><i aria-hidden="true"></i>${p.label} <b>${p.n}</b></span>`).join('')}</p>` : ''}
    ${waiting.length && t ? `<p class="small tkwait"><span class="tkfaces" aria-hidden="true">${t.waiting!.slice(0, 8).map(v => avatar({ id: v.member, name: v.name }, 22)).join('')}</span><span class="tkwaitw">${uiText('uiLiedjes.nogNietGereageerd')} ${esc(waiting.join(', '))}</span></p>` : ''}
    <div class="kzrow">${t ? `<button class="sm" data-kz="talk">${icon('chat')} ${uiText('context.chat')}${t.messages ? ` <span class="tkn">${t.messages}</span>` : ''}</button>` : ''}${decide}</div>
  </div>`;
  box.hidden = false;
}

async function ensure(): Promise<Thread | null> {
  const s = shown;
  if (!s) return null;
  if (s.thread) return s.thread;
  const r = await api<Thread>('POST', `/api/songs/${s.song}/proposal`);
  if (!r.ok) { toast(uiText('uiLiedjes.ditLukteNietControleerJe'), 5000, 'shake'); return null }
  if (shown === s) s.thread = r.j;
  return r.j;
}

async function onCard(e: MouseEvent) {
  const t = e.target as HTMLElement, s = shown;
  if (!s) return;
  const v = t.closest<HTMLElement>('[data-kz-vote]');
  if (v) {
    const th = await ensure();
    if (!th) return;
    const r = await api<any>('POST', `/api/threads/${th.id}/vote`, { choice: v.dataset.kzVote as Choice });
    if (!r.ok && !(r.status === 409 && r.j?.current)) { toast(uiText('uiLiedjes.reagerenLukteNiet'), 5000, 'shake'); return }
    const nt: Thread = r.ok ? r.j : r.j.current;
    if (shown === s) { s.thread = nt.closed_at ? null : nt; render() }
    toast(state(nt) === 'accepted' && state(th) !== 'accepted' ? uiText('uiLiedjes.aangenomenIemandZetHetNu') : uiText('uiLiedjes.jeReactieIsBewaard'), 3500, 'nod');
    refreshTalk();
    return;
  }
  const b = t.closest<HTMLElement>('[data-kz]');
  if (!b) return;
  switch (b.dataset.kz) {
    case 'listen': {
      s.listened = true; render();
      const playable = s.links.find(l => mediaOf(l)), any = playable ?? s.links[0];
      // The song's own link chip plays it in Meespelen (or opens it outside, per Instellingen).
      const chip = playable ? document.querySelector<HTMLAnchorElement>(`#sourceLinks a[data-inapp][data-link="${CSS.escape(playable)}"]`) : null;
      if (chip) chip.click(); else if (any) open(any, '_blank', 'noopener');
      else document.querySelector<HTMLElement>('#sLinks [data-play]')?.click(); // the reference take in Meespelen
      break;
    }
    case 'talk': { const th = await ensure(); if (th) void openThread(th.id, s.song); break }
    case 'apply': {
      if (!s.thread) return;
      b.setAttribute('disabled', '');
      const r = await api<any>('POST', `/api/threads/${s.thread.id}/apply`);
      if (!r.ok) { b.removeAttribute('disabled'); toast(r.status === 409 ? uiText('uiLiedjes.iemandAndersWasJeNet') : uiText('uiLiedjes.ditLukteNiet'), 5000, 'shake'); return }
      toast(uiText('uiLiedjes.staatNuOpUitzoeken'), 4000, 'nod'); refreshTalk();
      dispatchEvent(new Event('akkoord:songs')); // the list and the head redraw; the card goes with Suggestie
      break;
    }
    case 'retire': {
      const th = s.thread;
      if (!th) return;
      arm(b, uiText('uiLiedjes.echtNaarNietMeer'), async () => {
        const r = await api<any>('POST', `/api/threads/${th.id}/close?retire=1`);
        if (!r.ok) { toast(uiText('uiLiedjes.ditLukteNiet'), 5000, 'shake'); return }
        toast(uiText('uiLiedjes.staatNuOpNietMeer'), 5000, 'nod'); refreshTalk();
        dispatchEvent(new Event('akkoord:songs'));
      });
      break;
    }
  }
}

export function initKiezen() {
  const box = document.getElementById('sKiezen');
  if (box) box.onclick = onCard;
  onLive(async e => {
    if (e.type !== 'changed' || e.topic !== 'talk' || !shown?.thread || e.path !== `/api/convs/${shown.thread.id}`) return;
    const r = await api<{ thread: Thread }>('GET', `/api/threads/${shown.thread.id}`, undefined, true);
    if (r.ok && shown?.thread?.id === r.j.thread.id) { shown.thread = r.j.thread.closed_at ? null : r.j.thread; render() }
  });
}
