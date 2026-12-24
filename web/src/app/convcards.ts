import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Cards in a conversation: a live reference to a song, setlist, planner event
// or recording, drawn as a rich embed (type, title, key facts, an action),
// the way chat apps unfurl a link. What a card holds is resolved per viewer
// on the server (cards.go): never lyrics, nothing the viewer may not see.

import { t as tr } from './i18n.ts';
import { esc, api, toast, bp, nav } from './core.ts';
import { icon } from './icons.ts';
import { eventPath } from './destinations.ts';
import { afspraakPath } from './afspraakpure.ts';
import { clock } from './convtext.ts';
import { loadRec, seek, play, setUntil, playQueue, type PRec } from './recplayer.ts';
import { showScat } from './scat.ts';
import { cardMediaHtml } from './media.ts';
import { takePills, songFacts, type TakeCtx, type SongFacts } from './takepills.ts';

export interface Card {
  kind: 'song' | 'setlist' | 'event' | 'recording' | 'sessie' | 'vraag'; gone?: boolean; unshared?: boolean; id?: number; item?: number; space?: number;
  band?: string; mine?: boolean; view?: string; href?: string; title?: string; artist?: string; key?: string; capo?: number; tempo?: number; status?: string;
  songs?: number; titles?: string[]; event_kind?: string; day?: string; part?: string; start?: string; place?: string; rsvp?: boolean; answer?: string;
  answers?: Record<string, number>; duration?: number; audio?: string; wave?: number[]; chapter?: { id: string; title: string; start: number; end: number }; take?: boolean;
  comments?: number; by?: string; takes?: { id: number; title: string; subtitle?: string; duration: number; comments: number }[]; // a take's comment count; a sessie's takes
  media?: string[]; media_count?: number; night?: string; // a sessie: up to 4 thumbnails of the night's photos (only what the viewer may see)
  subtitle?: string; ctx?: TakeCtx; song_meta?: SongFacts; // a recording: its subtitle, context pills (band cards only) and its song's key facts
  promo?: boolean; region?: string; cancelled?: boolean; // a plein: the band's promo (one a week); a gig card there shows the region, never the place, and says when it is off
  contact?: string; period?: string; body?: string; at?: number; until?: number; may_delete?: boolean; // vraag: a visitor's question from the public band page
  answer_at?: number; event?: number; // vraag (W34): the band's answer on the asker's status page (in `answer`), the gig made of it (with `day`)
}

export const KIND_ICON: Record<Card['kind'], string> = { song: 'note', setlist: 'list', event: 'calendar', recording: 'listen', sessie: 'wave', vraag: 'chat' };
export const KIND_LABEL: Record<Card['kind'], string> = uiTable(() => ({ song: uiText('uiOverleg.liedje'), setlist: uiText('agenda.setlist'), event: uiText('firstday.event'), recording: uiText('firstcard.recording'), sessie: uiText('uiOverleg.avond'), vraag: uiText('uiOverleg.vraagViaBandpagina') }));
export const EVENT_KIND: Record<string, string> = uiTable(() => ({ repetitie: uiText('uiBand.repetitie'), optreden: uiText('firstsub.gig'), anders: uiText('firstday.event') }));
const STATUS: Record<string, string> = uiTable(() => ({ suggestie: uiText('songs.stSuggestie'), uitzoeken: uiText('songs.stUitzoeken'), oefenen: uiText('songs.stOefenen'), klaar: uiText('uiOverleg.klaar'), nietmeer: uiText('songs.stNietmeer') }));
const ANSWERS: [string, string][] = uiTable(() => ([['kan', uiText('firstsub.can')], ['misschien', uiText('agenda.maybe')], ['niet', uiText('firstsub.cant')]]));

export const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
export const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });

/** A small waveform drawn from the card's 48 bars (0..100). */
function waveSvg(w: number[]): string {
  const n = w.length, bw = 100 / n;
  return `<svg class="cvwave" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">${w.map((v, i) => {
    const h = Math.max(1.5, v / 100 * 22);
    return `<rect x="${(i * bw + bw * 0.15).toFixed(2)}" y="${(12 - h / 2).toFixed(2)}" width="${(bw * 0.7).toFixed(2)}" height="${h.toFixed(2)}" rx="0.6"/>`;
  }).join('')}</svg>`;
}

/** The facts line of a card, as plain strings (also used by the share picker). */
export function cardFacts(c: Card): string[] {
  switch (c.kind) {
    case 'song': return [c.artist, c.key ? `${uiText('chart.key')} ${c.key}` : '', c.capo ? uiText('socialMsg.capo', {n:c.capo}) : '', c.tempo ? `${c.tempo} bpm` : '', c.status ? STATUS[c.status] ?? c.status : ''].filter(Boolean) as string[];
    case 'setlist': return [`${c.songs ?? 0} ${c.songs === 1 ? 'liedje' : 'liedjes'}`];
    case 'event': return [c.day ? longDay(c.day) : '', c.start || c.part || '', c.place ?? '', c.region ?? ''].filter(Boolean);
    case 'sessie': return [c.day ? shortDay(c.day) : '', `${c.takes?.length ?? 0} ${c.takes?.length === 1 ? 'take' : 'takes'}`, c.by ? `${uiText('firstday.by')} ${c.by}` : ''].filter(Boolean);
    case 'vraag': return [c.period ? `${uiText('uiOverleg.wanneer')} ${c.period}` : '', c.at ? `${uiText('uiOverleg.binnenOp')} ${shortDay(new Date(c.at).toISOString().slice(0, 10))}` : ''].filter(Boolean);
    case 'recording': return [c.take ? 'take' : '', c.day ? shortDay(c.day) : '', c.chapter ? `${clock(c.chapter.start)}–${clock(c.chapter.end)}` : c.duration ? clock(c.duration) : '', songFacts(c.song_meta)].filter(Boolean);
  }
}

/** A card, from what the server resolved for this viewer. */
export function cardHtml(c: Card, conv: { scope: string }): string {
  if (c.gone) return `<div class="cvcard gone k-${c.kind}"><span class="cvci">${icon(KIND_ICON[c.kind] ?? 'card')}</span><div class="cvcm"><span class="cvck">${KIND_LABEL[c.kind] ?? 'Kaart'}</span><span class="small">${c.unshared ? uiText('uiOverleg.nietMeerGedeeld') : uiText('uiOverleg.nietMeerBeschikbaar')}</span></div></div>`;
  const from = (c.band && (conv.scope === 'space' || conv.scope === 'plein') ? ` <span class="cvband">${esc(c.band)}</span>` : '') + (c.promo ? ' <span class="cvband cvpromo">promo</span>' : '') + (c.cancelled ? ` <span class="cvband cvoff">${uiText('firstday.cancel')}</span>` : '');
  const name = c.kind === 'event' ? EVENT_KIND[c.event_kind ?? ''] ?? c.event_kind ?? uiText('firstday.event') : c.title || (c.kind === 'song' ? uiText('firstday.untitled') : KIND_LABEL[c.kind]);
  const sub = c.subtitle ? ` <span class="tsub">${esc(c.subtitle)}</span>` : '';
  const title = c.href ? `<a class="cvctitle" href="${esc(c.href)}">${esc(name)}${sub}</a>`
    : (c.kind === 'song' || c.kind === 'setlist') && c.view ? `<button type="button" class="cvctitle lnk" data-a="cardview">${esc(name)}</button>` : `<b class="cvctitle">${esc(name)}${sub}</b>`;
  let side = `<span class="cvci">${icon(KIND_ICON[c.kind] ?? 'card')}</span>`, more = '';
  const facts = cardFacts(c).map(esc);
  switch (c.kind) {
    case 'song':
      if (!c.href && c.view) more = `<div class="row"><button type="button" class="sm" data-a="cardview">${icon('eye')} ${uiText('set.view')}</button><span class="small">${uiText('uiOverleg.akkoordenEnOpbouwDeTekst')}</span></div>`;
      break;
    case 'setlist':
      if (c.titles?.length) more = `<ol class="cvcl">${c.titles.map(t => `<li>${esc(t)}</li>`).join('')}${(c.songs ?? 0) > c.titles.length ? `<li class="small">${uiText('uiLiedjes.enNog')} ${(c.songs ?? 0) - c.titles.length}</li>` : ''}</ol>`;
      else if (!c.href && c.view) more = `<div class="row"><button type="button" class="sm" data-a="cardview">${icon('eye')} ${uiText('set.view')}</button></div>`;
      break;
    case 'event':
      if (c.day) {
        const d = new Date(c.day + 'T12:00');
        side = `<span class="cvdate" aria-hidden="true"><small>${d.toLocaleDateString(locale(), { month: 'short' }).replace('.', '')}</small><b>${d.getDate()}</b></span>`;
      }
      if (c.rsvp) more = `<div class="row cvrsvp" role="group" aria-label="${esc(tr('agenda.answerLink'))}">${ANSWERS.map(([k, l]) => `<button type="button" class="sm${c.answer === k ? ' on' : ''}" data-rsvp="${k}" aria-pressed="${c.answer === k}">${l}${c.answers?.[k] ? ` <span class="cnt">${c.answers[k]}</span>` : ''}</button>`).join('')}</div>${c.id ? `<a class="small cvwho" data-wiekomt="${c.id}" data-day="${esc(c.day ?? '')}" href="${esc(eventPath(c.day, c.id))}">${tr('onehome.whoComes')} ${icon('right')}</a>` : ''}`;
      break;
    case 'recording':
      side = `<button type="button" class="cvplay" data-a="cardplay" aria-label="${esc(`${c.title || uiText('firstcard.recording')} ${uiText('uiOverleg.afspelen')}`)}" data-tip="${uiAttribute('context.play')}">${icon('play')}</button>`;
      more = `${c.wave?.length ? waveSvg(c.wave) : ''}${c.chapter ? `<span class="small">${icon('marker')} ${esc(c.chapter.title || 'Fragment')}</span>` : ''}${c.comments && c.href ? `<a class="small cvcm-n" href="${esc(c.href)}">${icon('chat')} ${c.comments} ${c.comments === 1 ? 'opmerking' : 'opmerkingen'}</a>` : ''}${c.ctx ? takePills(c.ctx) : ''}`;
      break;
    case 'vraag': {
      // A visitor's question: how to reach them (a link to call or write), the question, until when it is kept.
      const ct = c.contact ?? '', mail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ct), tel = ct.replace(/[^\d+]/g, '');
      const href = mail ? `mailto:${ct}` : tel.length >= 6 ? `tel:${tel}` : '';
      more = `<span class="cvcf">${href ? `<a href="${esc(href)}" data-vraag-contact>${esc(ct)}</a>` : esc(ct)}</span>${c.body ? `<span class="cvq" style="display:block;white-space:pre-line;margin:4px 0">${esc(c.body)}</span>` : ''}
        ${vraagMore(c)}
        <span class="small">${uiText('uiOverleg.bewaardTot')} ${esc(c.until ? shortDay(new Date(c.until).toISOString().slice(0, 10)) : '')}${uiText('uiOverleg.alleenJullieBandZietDit')}${c.may_delete ? ` <button type="button" class="lnk" data-vraag-del="${c.id}">${uiText('uiOverleg.nuWeghalen')}</button>` : ''}</span>`;
      break;
    }
    case 'sessie':
      side = `<button type="button" class="cvplay" data-a="cardplay" aria-label="${uiAttribute('uiOverleg.alleTakesAfspelen')}" data-tip="${uiAttribute('firstchannel.play')}">${icon('play')}</button>`;
      more = `<ol class="cvcl cvtakes">${(c.takes ?? []).map((t, i) => `<li><button type="button" class="lnk" data-a="cardtake" data-k="${i}" aria-label="${esc(t.title)} ${uiAttribute('uiOverleg.afspelen')}">${icon('play')}</button> <a href="/opnames/${t.id}">${esc(t.title || uiText('context.take'))}${t.subtitle ? ` <span class="tsub">${esc(t.subtitle)}</span>` : ''}</a> <span class="small">${clock(t.duration)}${t.comments ? ` · ${t.comments} ${t.comments === 1 ? 'opmerking' : 'opmerkingen'}` : ''}</span></li>`).join('')}</ol>${cardMediaHtml(c)}`;
      break;
  }
  return `<div class="cvcard k-${c.kind}${c.cancelled ? ' off' : ''}">${side}<div class="cvcm"><span class="cvck">${KIND_LABEL[c.kind]}${from}</span>${title}
    ${facts.length ? `<span class="cvcf">${facts.join('<i aria-hidden="true"> · </i>')}</span>` : ''}${more}</div></div>`;
}

/** A visitor's question, W34: the band's answer (shown on the asker's status
 *  page) and its gig. A lid answers (Antwoorden) and makes the gig (Maak er
 *  een optreden van: a voorstel on the day they pick); an invaller reads. */
function vraagMore(c: Card): string {
  const lid = !!c.may_delete, id = c.id ?? 0;
  const answer = c.answer ? `<span class="cvqa" data-vraag-answer><b>${uiText('vraag.answered')}</b> <span style="white-space:pre-line">${esc(c.answer)}</span></span>` : '';
  const gig = c.event ? `<a class="btn sm" data-vraag-gigopen href="${esc(afspraakPath(c.event))}">${icon('calendar')} ${uiText('vraag.gigOpen')}${c.day ? ` · ${esc(shortDay(c.day))}` : ''}</a>` : '';
  if (!lid) return `${answer}${gig ? `<div class="row cvqrow">${gig}</div>` : ''}`;
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  return `${answer}<div class="row cvqrow">
      <button type="button" class="sm" data-vraag-reply="${id}" aria-expanded="false">${icon('chat')} ${uiText(c.answer ? 'vraag.answerChange' : 'vraag.answer')}</button>
      ${gig || `<button type="button" class="sm" data-vraag-gig="${id}" aria-expanded="false">${icon('calendar')} ${uiText('vraag.gig')}</button>`}</div>
    <form class="cvqform" data-vraag-replyform="${id}" hidden><label>${uiText('vraag.answerLabel')}<textarea name="answer" maxlength="1000" rows="3">${esc(c.answer ?? '')}</textarea></label>
      <div class="row"><button class="pri sm">${icon('send')} ${uiText('vraag.answerSend')}</button></div></form>
    <form class="cvqform" data-vraag-gigform="${id}" hidden><div class="row"><label>${uiText('vraag.gigDay')}<input type="date" name="day" min="${tomorrow}" required></label>
      <label>${uiText('vraag.gigStart')}<input type="time" name="start"></label></div>
      <div class="row"><button class="pri sm">${icon('calendar')} ${uiText('vraag.gigMake')}</button></div></form>`;
}

/** Play a recording card in the shared player: a band recording through its
 *  own endpoint, a space item through the share-scoped one. */
export async function playCard(c: Card, from = 0) {
  if (c.kind === 'sessie') {
    const rs = (await Promise.all((c.takes ?? []).map(t => api<PRec>('GET', `/api/recordings/${t.id}`, undefined, true)))).flatMap(g => g.ok ? [g.j] : []);
    if (!rs.length) { toast(uiText('uiAgenda.dezeTakesKunJeNiet')); return }
    playQueue(rs.map(r => { const sub = (r as PRec & { subtitle?: string }).subtitle; return sub ? { ...r, name: `${r.name} · ${sub}` } : r }), Math.min(from, rs.length - 1));
    return;
  }
  let r: PRec, src = '';
  if (c.audio) { r = { id: -(c.item ?? 0), name: c.title ?? uiText('firstcard.recording'), day: c.day ?? '', duration: c.duration ?? 0, chapters: [], skips: [] }; src = bp(c.audio) }
  else {
    const g = await api<PRec>('GET', `/api/recordings/${c.id}`);
    if (!g.ok) { toast(uiText('uiOverleg.dezeOpnameKunJeNiet')); return }
    r = g.j;
    const sub = (g.j as PRec & { subtitle?: string }).subtitle;
    if (sub) r = { ...r, name: `${r.name} · ${sub}` };
    if (c.ctx) r = { ...r, pills: takePills(c.ctx, ['kept', 'faved', 'uploader']) };
  }
  loadRec(r, src);
  if (c.chapter) { seek(c.chapter.start); setUntil(c.chapter.end) } else setUntil(null);
  play();
}

/** A shared song (scat) or setlist from a space: read-only. */
export async function viewCard(c: Card) {
  if (!c.view) return;
  const r = await api<any>('GET', c.view);
  if (!r.ok) { toast(uiText('uiOverleg.ditIsNietMeerGedeeld')); return }
  if (r.j.kind === 'scat') { showScat(r.j, () => document.getElementById('scatView')?.remove()); return }
  toast(`${r.j.title || uiText('agenda.setlist')}: ${(r.j.songs ?? []).map((s: any) => s.title).join(', ') || 'leeg'}`, 9000);
}

// Antwoorden and Maak er een optreden van on a visitor's question (a lid, W34).
document.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-vraag-reply],[data-vraag-gig]');
  if (!b) return;
  const card = b.closest('.cvcard')!, reply = b.dataset.vraagReply;
  const f = card.querySelector<HTMLFormElement>(reply ? `[data-vraag-replyform="${reply}"]` : `[data-vraag-gigform="${b.dataset.vraagGig}"]`);
  if (!f) return;
  f.hidden = !f.hidden;
  b.setAttribute('aria-expanded', String(!f.hidden));
  if (!f.hidden) f.querySelector<HTMLElement>('textarea,input')?.focus();
});
document.addEventListener('submit', async e => {
  const f = (e.target as HTMLElement).closest<HTMLFormElement>('[data-vraag-replyform],[data-vraag-gigform]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector<HTMLButtonElement>('button')!, fd = new FormData(f), answer = f.dataset.vraagReplyform;
  btn.disabled = true;
  const r = answer
    ? await api<{ answer?: string; event?: number; event_day?: string }>('POST', `/api/band/vragen/${answer}/antwoord`, { answer: String(fd.get('answer') ?? '') }, true)
    : await api<{ id: number; day: string }>('POST', `/api/band/vragen/${f.dataset.vraagGigform}/optreden`, { day: String(fd.get('day') ?? ''), start: String(fd.get('start') ?? '') }, true);
  btn.disabled = false;
  if (!r.ok) { toast(uiText('vraag.failed'), 4000, 'shake'); return }
  const card = f.closest('.cvcard')!;
  if (answer) {
    const q = r.j as { answer?: string; event?: number; event_day?: string };
    const c: Card = { kind: 'vraag', id: +answer, may_delete: true, answer: q.answer, event: q.event, day: q.event_day };
    card.querySelectorAll('[data-vraag-answer],.cvqrow,.cvqform').forEach(x => x.remove());
    card.querySelector('.cvq')?.insertAdjacentHTML('afterend', vraagMore(c));
    if (!card.querySelector('.cvq')) card.querySelector('.cvcf')?.insertAdjacentHTML('afterend', vraagMore(c));
    toast(uiText('uiShell.opgeslagen'), 2500);
    return;
  }
  const ev = r.j as { id: number; day: string };
  const name = card.querySelector('.cvctitle')?.textContent ?? '';
  toast(uiText('vraag.gigMade', { name }), 7000, 'nod');
  nav(afspraakPath(ev.id));
});

// "Nu weghalen" on a visitor's question (a lid): removed for the whole band; the card says it is gone.
document.addEventListener('click', async e => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-vraag-del]');
  if (!b) return;
  b.disabled = true;
  const r = await api('DELETE', `/api/band/vragen/${b.dataset.vraagDel}`);
  if (!r.ok) { b.disabled = false; toast(uiText('uiBand.weghalenLukteNiet'), 4000, 'shake'); return }
  b.closest('.cvcard')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: cardHtml({ kind: 'vraag', gone: true }, { scope: 'band' }) }).firstElementChild!);
  toast(uiText('uiOverleg.vraagWeggehaald'), 3000);
});
