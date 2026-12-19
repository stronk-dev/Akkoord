import { viewSwitch } from './regionmap.ts';
// The Muzikantkaart (DESIGN §6.6): one per account, off
// by default, edited in Ik → Muzikantkaart (/ik/muzikantkaart). Others who
// are signed in see it in social places (Scene → Muzikanten, and any
// place that calls musicianCard). Initials of the chosen name, or with
// "Foto tonen" the member picture of the first band on the card (served by a
// card-scoped route, never an account-level picture); other bands only when ticked.

import { $, api, app, bp, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { avatarColor, avatarUrl, initials } from './avatar.ts';
import { regionOptions, regionName, loadRegions } from './regions.ts';
import { reportButton } from './report.ts';
import { followButton } from './volgen.ts';
import { playedHint } from './samen.ts';
import { cardPrikbord } from './prikbord.ts';
import { showQuestions, showOptIn } from './invaller.ts';
import { tunebook } from './repertoire.ts';

export interface PublicCard { id: number; name: string; instruments: string[]; region?: string; region_name?: string; genres: string[]; availability?: string; about?: string; bands: { id: number; name: string }[]; mine?: boolean; photo?: string; played_with?: boolean; followed?: boolean }
interface MyCard { on: boolean; name: string; instruments: string[]; region: string; genres: string[]; availability: string; about: string; bands: number[]; photo: boolean }

/** A card as others see it (the photo when ticked, else initials). */
export function musicianCard(c: PublicCard, preview = false) {
  const chips = [...c.instruments.map(x => `<span>${esc(x)}</span>`), c.region_name ? `<span class="mkreg">${esc(c.region_name)}</span>` : ''].join('');
  return `<div class="mkcard" data-card="${c.id}">${c.photo ? `<img class="av mkav" src="${esc(preview ? c.photo : bp(c.photo))}" alt="" width="48" height="48" style="--s:48px" decoding="async" draggable="false">`
    : `<span class="av mkav" aria-hidden="true" style="--s:48px;--av:${avatarColor(-1000 - c.id)}">${esc(initials(c.name))}</span>`}
    <span class="grow"><b>${esc(c.name)}</b>${c.mine ? ' <span class="small">(jij)</span>' : ''}${playedHint(c.played_with)}
    ${chips ? `<span class="mkchips">${chips}</span>` : ''}${c.genres.length ? `<span class="small mkline">${esc(c.genres.join(', '))}</span>` : ''}
    ${c.availability ? `<span class="small mkline">${icon('calendar')} ${esc(c.availability)}</span>` : ''}${c.about ? `<span class="small mkline">${esc(c.about)}</span>` : ''}
    ${c.bands.length ? `<span class="small mkline">Speelt in ${c.bands.map(b => `<a href="/scene/bands/${b.id}">${esc(b.name)}</a>`).join(', ')}</span>` : ''}</span>${c.mine || preview ? '' : `<span class="acts">${followButton('card', c.id, !!c.followed, c.name)}${reportButton('card', c.id).replace('class="ctxi"', 'class="sm"')}</span>`}</div>`;
}

/** The list for a social place: every card that is on. */
export async function musicianList(el: HTMLElement) {
  const r = await api<PublicCard[]>('GET', '/api/muzikanten', undefined, true);
  if (!r.ok) { el.innerHTML = ''; return }
  if (!r.j.length) { el.innerHTML = '<p class="small" id="mkList">Nog niemand heeft een Muzikantkaart aangezet.</p>'; return }
  el.innerHTML = '<div id="mkViews"></div><ul class="tkcards" id="mkList"></ul>';
  viewSwitch(el.querySelector<HTMLElement>('#mkViews')!, r.j, (_, region) => {
    el.querySelector('#mkList')!.innerHTML = r.j.filter(c => !region || c.region === region).map(c => `<li>${musicianCard(c)}</li>`).join('');
  });
}

const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

export async function showCardEditor() {
  const el = $('ikCard');
  const [r] = await Promise.all([api<{ card: MyCard; bands: { id: number; name: string }[] }>('GET', '/api/me/muzikantkaart'), loadRegions()]);
  if (!r.ok) { el.innerHTML = '<h2>Muzikantkaart</h2><p class="small">Je Muzikantkaart komt er zodra een band je heeft toegelaten.</p>'; return }
  const c = r.j.card, bands = r.j.bands;
  el.innerHTML = `<section id="ivQuestions" hidden></section><h2>Muzikantkaart</h2>
    <p class="small">Eén kaart voor jou, los van je bands: wat je speelt, waar en wanneer je kunt. Andere muzikanten op deze server (ingelogd) zien hem onder Scene → Muzikanten. Standaard staat hij uit. Hij toont je beginletters (of je foto, als je dat aanvinkt) en alleen de bands die je hieronder aanvinkt.</p>
    <div class="mkpreview" id="mkPreview" aria-live="polite"></div>
    <form id="mkForm" class="form">
      <label class="check"><input type="checkbox" name="on" id="mkOn"${c.on ? ' checked' : ''}><span>Mijn Muzikantkaart laten zien<span class="small">Uit: niemand ziet hem.</span></span></label>
      <div class="field-pair">
        <label class="field"><span>Naam op de kaart</span><input name="name" maxlength="40" value="${esc(c.name)}"></label>
        <label class="field"><span>Instrumenten</span><input name="instruments" maxlength="200" value="${esc(c.instruments.join(', '))}" placeholder="bv. bas, zang"></label>
      </div>
      <div class="field-pair">
        <label class="field"><span>Regio</span><select name="region">${regionOptions(c.region)}</select></label>
        <label class="field"><span>Genres</span><input name="genres" maxlength="200" value="${esc(c.genres.join(', '))}" placeholder="bv. folk, funk"></label>
      </div>
      <label class="field"><span>Wanneer kun je</span><input name="availability" maxlength="200" value="${esc(c.availability)}" placeholder="bv. doordeweeks 's avonds, niet in juli"><span class="small">Wat je hier typt. Akkoord haalt niets uit je planner.</span></label>
      <label class="field"><span>Over jou</span><textarea name="about" maxlength="400" rows="3">${esc(c.about)}</textarea></label>
      <fieldset class="mkbands"><legend class="small">Bands op de kaart (standaard geen)</legend>${bands.map(b => `<label class="check"><input type="checkbox" name="band" value="${b.id}"${c.bands.includes(b.id) ? ' checked' : ''}><span>${esc(b.name)}</span></label>`).join('')}</fieldset>
      <label class="check"><input type="checkbox" name="photo" id="mkPhoto"${c.photo ? ' checked' : ''}><span>Foto tonen<span class="small">Je foto uit de eerste band die je hierboven aanvinkt. Uit: je beginletters. <a href="/ik/profiel" id="mkPhotoSet">Foto kiezen of maken</a> doe je bij Jij in je band.</span></span></label>
      <div class="actions"><button class="pri">${icon('check')} Bewaren</button></div>
    </form>
    <section id="ivOptIn" class="mkinval" hidden></section>
    <section id="rpOwnBox" hidden></section>
    <section id="mkPrikbord" class="mkprik" hidden></section>`;
  // The card as others see it, kept in step with the form (never saved by itself).
  const f0 = $<HTMLFormElement>('mkForm');
  const preview = () => {
    const v = (n: string) => (f0.elements.namedItem(n) as HTMLInputElement).value, on = $<HTMLInputElement>('mkOn').checked;
    const ticked = [...f0.querySelectorAll<HTMLInputElement>('[name=band]:checked')].map(x => +x.value);
    const me = app.me, photo = $<HTMLInputElement>('mkPhoto').checked && ticked.length && me?.avatar && me.workspace.id === ticked[0] ? bp(avatarUrl(me.id, me.avatar)) : '';
    const card: PublicCard = { id: 0, name: v('name').trim() || '…', instruments: list(v('instruments')), region_name: regionName(v('region')), genres: list(v('genres')), availability: v('availability'), about: v('about'),
      bands: bands.filter(b => ticked.includes(b.id)), mine: true, photo: photo || undefined };
    $('mkPreview').innerHTML = `<p class="small">${icon(on ? 'eye' : 'lock')} ${on ? 'Zo zien andere muzikanten je kaart' : 'Zo zou je kaart eruitzien. Hij staat uit: niemand ziet hem.'}</p>${musicianCard(card, true)}`;
  };
  f0.addEventListener('input', preview);
  f0.addEventListener('change', preview);
  preview();
  showQuestions($('ivQuestions'));
  showOptIn($('ivOptIn'), c.instruments);
  tunebook($('rpOwnBox'));
  cardPrikbord($('mkPrikbord'));
  $('mkForm').onsubmit = async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement, v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
    const body = { on: $<HTMLInputElement>('mkOn').checked, name: v('name'), instruments: list(v('instruments')), region: v('region'), genres: list(v('genres')),
      availability: v('availability'), about: v('about'), bands: [...f.querySelectorAll<HTMLInputElement>('[name=band]:checked')].map(x => +x.value), photo: $<HTMLInputElement>('mkPhoto').checked };
    const s = await api('PUT', '/api/me/muzikantkaart', body);
    toast(s.ok ? (body.on ? 'Je Muzikantkaart staat aan.' : 'Bewaard. Je kaart staat uit.') : 'Bewaren lukte niet.', 3500, s.ok ? 'nod' : 'shake');
    if (s.ok) { cardPrikbord($('mkPrikbord')); showOptIn($('ivOptIn'), body.instruments) }
  };
}
