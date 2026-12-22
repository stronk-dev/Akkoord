import { t as uiText, uiAttribute } from './i18n.ts';
import { t as pubText } from './i18n.ts';
// The release editor asks for credit suggestions, never for a private song
// or source session. A suggestion becomes visible only after a separate reply.
import { expand } from './nowplaying.ts';
import { playQueue, type QItem } from './recplayer.ts';
import { formDialog, api, bp, copy, esc, toast } from './core.ts';
import { previewLinks } from './releasesecret.ts';
import { qrSvg } from './qr.ts';
import { icon } from './icons.ts';
import { coverHtml, type Release } from './releases.ts';
import { recButton, recommend } from './recommend.ts';

export const queueItem = (x: Release): QItem => ({
  id: -x.id, name: x.title, day: x.day, duration: x.duration ?? 0, skips: [], chapters: [], via: x.band_name,
  release: { url: bp(x.audio!), owner: x.band_name, page: x.page, band: x.band, card: x.card, followed: x.followed },
});

export function bindChannel(root: HTMLElement, items: Release[], followed?: boolean) {
  const b = root.querySelector<HTMLButtonElement>('[data-channel-play]');
  if (!b) return;
  const rows = items.filter(x => !!x.audio && !x.hidden);
  b.hidden = !rows.length;
  b.onclick = () => {
    playQueue(rows.map(x => queueItem({ ...x, followed: x.mine ? undefined : followed })));
    expand();
  };
}

interface Contributor { card?: number; member?: number; name?: string; role: string }
export interface Credit extends Contributor { name: string; selected?: boolean; request?: number; consent?: boolean; public?: boolean; pending?: boolean }
export interface ExternalLink { kind: string; url: string }
interface Suggestions { credits: Credit[] | null; links: ExternalLink[] | null }

function guestRow(c?: Contributor) {
  return `<div class="row" data-guest>
    <label class="dlgf">${uiText('set.name')}<input data-credit-name required maxlength="80" value="${esc(c?.name ?? '')}"></label>
    <label class="dlgf">${uiText('credits.role')}<input data-credit-role required maxlength="80" value="${esc(c?.role ?? '')}"></label>
    <button type="button" class="sm" data-remove-name>${uiText('setlist.remove')}</button></div>`;
}

export async function suggestions(rec: number, person: boolean, existing = 0, video = false, song = 0) {
  const params = new URLSearchParams();
  if (video) params.set('video','1');
  if (song) params.set('song',String(song));
  const r = await api<Suggestions>('GET', person ? '/api/me/releases/prefill?release=' + (existing || '') : '/api/band/releases/prefill/' + rec + '?' + params, undefined, true);
  if (!r.ok) return `<p class="small">${uiText('uiOpnames.deBezettingEnLinksZijn')}</p>`;
  const people = r.j.credits ?? [], urls = r.j.links ?? [];
  const guests = people.filter(c => !c.card && !c.member);
  return `<details id="relPeople"${people.some(c => c.selected) ? ' open' : ''}><summary>${uiText('uiOpnames.wieSpeelt')}</summary>
    <p class="small">${uiText('uiOpnames.deGekozenMuzikantenKrijgenEen')}</p>
    ${people.filter(c=>c.card || c.member).map(c => `<div class="row"><label class="check"><input type="checkbox" ${c.card ? 'data-musician' : 'data-credit-member'}="${c.card || c.member}"${c.selected ? ' checked' : ''}> ${esc(c.name)}</label>
      <input type="text" data-role maxlength="80" aria-label="${uiAttribute('uiOpnames.partijVan')} ${esc(c.name)}" placeholder="${uiAttribute('credits.role')}" value="${esc(c.role)}"></div>`).join('')}
    <p class="small">${uiText('uiOpnames.hierKomenBandgenotenMetEen')}</p>
    <div data-guests>${guests.map(guestRow).join('')}</div>
    <button type="button" data-add-name${guests.length >= 20 ? ' disabled' : ''}>+ ${uiText('credits.add')}</button>
    </details>
    <details id="relAlso"${urls.length ? ' open' : ''}><summary>${uiText('uiOpnames.ookOp')}</summary><label class="dlgf"><span>${uiText('uiOpnames.linksNaarDezeMuziekEen')}</span>
      <textarea name="links" rows="3" placeholder="https://…">${esc(urls.map(l => l.url).join('\n'))}</textarea></label>
      <p class="small">${pubText('publish.removePrivate')}</p></details>`;
}

export function bindDetails(f: HTMLFormElement) {
  if (f.hasAttribute('data-credit-events')) return;
  f.setAttribute('data-credit-events','');
  f.addEventListener('click', e => {
    const button = (e.target as Element).closest<HTMLButtonElement>('[data-add-name],[data-remove-name]');
    const guests = f.querySelector('[data-guests]');
    if (!button || !guests) return;
    if (button.hasAttribute('data-remove-name')) button.closest('[data-guest]')?.remove();
    else if (guests.childElementCount < 20) {
      guests.insertAdjacentHTML('beforeend',guestRow());
      guests.lastElementChild!.querySelector('input')!.focus();
    }
    f.querySelector<HTMLButtonElement>('[data-add-name]')!.disabled = guests.childElementCount >= 20;
    f.dispatchEvent(new Event('input',{bubbles:true}));
  });
}

const peopleInputs = (f: HTMLFormElement) => f.querySelectorAll<HTMLInputElement>('#relPeople [data-musician],#relPeople [data-credit-member]');
const idOf = (e: HTMLInputElement) => e.dataset.musician ? { card: Number(e.dataset.musician) } : { member: Number(e.dataset.creditMember) };
const roleOf = (e: HTMLInputElement) => e.closest('.row')!.querySelector<HTMLInputElement>('[data-role]')!;

export function restoreDetails(f: HTMLFormElement, details: { credits?: Contributor[]; links?: string[] }) {
  const guests = f.querySelector('[data-guests]');
  if (!guests) return;
  if (details.links) f.querySelector<HTMLTextAreaElement>('[name=links]')!.value = details.links.join('\n');
  if (!details.credits) return;
  for (const e of peopleInputs(f)) {
    const id = idOf(e);
    const c = details.credits.find(c => id.card ? c.card === id.card : c.member === id.member);
    e.checked = !!c;
    if (c) roleOf(e).value = c.role;
  }
  guests.innerHTML = details.credits.filter(c => !c.card && !c.member).map(guestRow).join('');
  f.querySelector<HTMLButtonElement>('[data-add-name]')!.disabled = guests.childElementCount >= 20;
  if (details.credits.length) f.querySelector<HTMLDetailsElement>('#relPeople')!.open = true;
}

export function readDetails(f: HTMLFormElement) {
  if (!f.querySelector('#relPeople')) return {};
  const links = (f.elements.namedItem('links') as HTMLTextAreaElement).value.split('\n').map(l => l.trim()).filter(Boolean);
  const credits: Contributor[] = [...peopleInputs(f)].filter(e=>e.checked).map(e => ({ ...idOf(e), role: roleOf(e).value }));
  for (const row of f.querySelectorAll('[data-guest]')) credits.push({
    name: row.querySelector<HTMLInputElement>('[data-credit-name]')!.value.trim(),
    role: row.querySelector<HTMLInputElement>('[data-credit-role]')!.value.trim(),
  });
  return { credits, links };
}

export function releaseInfo(x: Release) {
  const people = (x.credits ?? []).filter(c => c.pending || !c.request || c.consent), me = x.credits?.find(c => c.request);
  return `${people.length ? `<section id="relPeopleList"><h3>${uiText('uiOpnames.wieSpeelt')}</h3>${people.map(c => `<p>${c.card && !c.pending ? `<a href="/scene/muzikanten/${c.card}">${esc(c.name)}</a>` : esc(c.name)}${c.role ? ' · ' + esc(c.role) : ''}${c.pending ? ' (' + uiText('credits.pending') + ')' : ''}</p>`).join('')}</section>` : ''}
    ${me ? `<fieldset id="relCredit"><legend>${uiText('uiOpnames.jouwVermelding')}</legend>
      <p>${esc(me.name)}${me.role ? ' · ' + esc(me.role) : ''}</p>
      <label class="check"><input type="checkbox" name="creditPublic"${me.public ? ' checked' : ''}> ${pubText('publish.credit')}</label>
      <div class="row"><button data-credit="yes">${me.consent ? uiText('firstcard.save') : uiText('uiOpnames.mijnNaamTonen')}</button>
      <button data-credit="no">${me.consent ? uiText('uiOpnames.toestemmingIntrekken') : uiText('uiOpnames.nietVermelden')}</button></div></fieldset>` : ''}
    ${x.note ? `<p class="relnote" id="relNote">${esc(x.note)}</p>` : ''}
    ${x.links?.length ? `<section><h3>${uiText('uiOpnames.ookOp')}</h3><div class="row">${x.links.map(l => `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(l.url)}">${esc(l.kind)} ${icon('open')}</a>`).join('')}</div></section>` : ''}`;
}

export async function answerCredit(id: number, request: number, on: boolean, outside = false) {
  const r = await api('PUT', `/api/releases/${id}/credit`, { request, on, public: on && outside });
  if (r.ok) toast(on ? outside ? pubText('publish.credited') : uiText('uiOpnames.jeNaamIsAlleenZichtbaar') : uiText('uiOpnames.jeNaamWordtNietVermeld'));
  return r.ok;
}

function embedCode(x: Release) {
  const t = `${x.title} · ${x.band_name}`.replace(/[&"<>]/g, c => `&#${c.charCodeAt(0)};`);
  return `<iframe src="${location.origin}${x.public_url}/embed" title="${t}" width="100%" height="152" style="border:0" loading="lazy"></iframe>`;
}

export function shareRelease(x: Release) {
  if (document.getElementById('relShare')) return;
  const { dialog: d, show: showForm } = formDialog('ask'), back = document.activeElement as HTMLElement | null;
  d.className = 'dlg'; d.id = 'relShare'; d.setAttribute('aria-labelledby', 'relShareTitle');
  const inside = new URL(x.page, location.origin).href;
  const outside = x.public_url && new URL(x.public_url, location.origin).href;
  const primary = outside || inside;
  let qr = '';
  if (outside) try { qr = qrSvg(outside, 200) } catch { /* the link remains available */ }
  d.innerHTML = `<form method="dialog"><h2 id="relShareTitle">${uiText('talk.share')}</h2>
    <div data-share-card>${coverHtml(x,96)}<div><strong>${esc(x.title)}</strong><br>${esc(x.band_name)}<p class="small">${uiText('publish.listenOn')}</p></div></div>
    ${outside ? '' : `<p class="small">${pubText('publish.noLink')}</p>`}
    <div class="shareActions">
      <button type="button" class="pri" data-share-native>${icon('share')} ${uiText('talk.share')}</button>
      <button type="button" data-copy="${esc(primary)}">${icon('link')} ${uiText('context.copyLink')}</button>
      ${x.mine ? '' : recButton(x)}
    </div><div data-copy-fallback></div>
    ${x.cover_only ? `<p class="small">${uiText('uiOpnames.ditIsEenCoverEr')}</p>` : ''}
    ${x.mine && !x.video_locked && x.state!=='withdrawn' && !x.hidden && !x.take_gone ? `<section id="relSecret">${uiText('uiOpnames.geheimeLinksLaden')}</section>` : ''}
    ${outside ? `<details id="relEmbed"><summary>${uiText('uiOpnames.spelerInsluiten')}</summary><textarea readonly rows="4" aria-label="${uiAttribute('uiOpnames.insluitcode')}">${esc(embedCode(x))}</textarea>
      <button type="button" data-copy="${esc(embedCode(x))}">${uiText('uiOpnames.codeKopieren')}</button></details>` : ''}
    ${qr ? `<details id="relQR"><summary>${uiText('adminMsg.qr', {suffix:''})}</summary>${qr}</details>` : ''}
    <div class="dlga"><button formnovalidate>${uiText('firstcard.close')}</button></div></form>`;
  document.body.append(d);
  const preview=d.querySelector<HTMLElement>('#relSecret');
  if (preview) void previewLinks(preview,x);
  d.onclick = async e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-recommend')) {
      d.close();
      await recommend(x, sent => {
        const source = document.querySelector<HTMLElement>(`[data-recommend="${x.id}"]`);
        if (source) source.textContent = uiText(sent ? 'publish.recommended' : 'copy.recommend');
      });
      return;
    }
    const value = b.dataset.copy || (b.hasAttribute('data-share-native') && !navigator.share ? primary : '');
    if (value) {
      if (await copy(value)) b.textContent = uiText('gigsub.copied');
      else {
        const field = document.createElement('input');
        field.readOnly = true;
        field.value = value;
        field.setAttribute('aria-label', uiText('context.copyLink'));
        d.querySelector('[data-copy-fallback]')!.replaceChildren(field);
        field.select();
      }
      return;
    }
    if (b.hasAttribute('data-share-native')) {
      try { await navigator.share({ title: x.title + ' · ' + x.band_name, url: primary }) }
      catch (err) { if ((err as DOMException).name !== 'AbortError') toast(uiText('uiOpnames.delenLukteNietKopieerDe')) }
    }
  };
  d.onclose = () => { d.remove(); if (back?.isConnected) back.focus({ preventScroll: true }) };
  showForm();
}
