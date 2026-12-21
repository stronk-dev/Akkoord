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
import type { Release } from './releases.ts';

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

export interface Credit { card: number; name: string; role: string; selected?: boolean; request?: number; consent?: boolean; public?: boolean }
export interface ExternalLink { kind: string; url: string }
interface Suggestions { credits: Credit[] | null; links: ExternalLink[] | null }

export async function suggestions(rec: number, person: boolean, existing = 0, video = false) {
  const r = await api<Suggestions>('GET', person ? '/api/me/releases/prefill?release=' + (existing || '') : '/api/band/releases/prefill/' + rec + (video ? '?video=1' : ''), undefined, true);
  if (!r.ok) return `<p class="small">${uiText('uiOpnames.deBezettingEnLinksZijn')}</p>`;
  const people = r.j.credits ?? [], urls = r.j.links ?? [];
  return `<details id="relPeople"${people.some(c => c.selected) ? ' open' : ''}><summary>${uiText('uiOpnames.wieSpeelt')}</summary>
    <p class="small">${uiText('uiOpnames.deGekozenMuzikantenKrijgenEen')}</p>
    ${people.map(c => `<div class="row"><label class="check"><input type="checkbox" data-musician="${c.card}"${c.selected ? ' checked' : ''}> ${esc(c.name)}</label>
      <input type="text" data-role="${c.card}" maxlength="80" aria-label="${uiAttribute('uiOpnames.partijVan')} ${esc(c.name)}" placeholder="${uiAttribute('learn.part')}" value="${esc(c.role)}"></div>`).join('') || `<p class="small">${uiText('uiOpnames.hierKomenBandgenotenMetEen')}</p>`}
    </details>
    <details id="relAlso"${urls.length ? ' open' : ''}><summary>${uiText('uiOpnames.ookOp')}</summary><label class="dlgf"><span>${uiText('uiOpnames.linksNaarDezeMuziekEen')}</span>
      <textarea name="links" rows="3" placeholder="https://…">${esc(urls.map(l => l.url).join('\n'))}</textarea></label>
      <p class="small">${pubText('publish.removePrivate')}</p></details>`;
}

export function readDetails(f: HTMLFormElement) {
  if (!f.querySelector('#relPeople')) return {};
  const links = (f.elements.namedItem('links') as HTMLTextAreaElement).value.split('\n').map(l => l.trim()).filter(Boolean);
  const credits = [...f.querySelectorAll<HTMLInputElement>('[data-musician]:checked')].map(e => ({
    card: Number(e.dataset.musician), role: f.querySelector<HTMLInputElement>(`[data-role="${e.dataset.musician}"]`)!.value,
  }));
  return { credits, links };
}

export function releaseInfo(x: Release) {
  const people = (x.credits ?? []).filter(c => !c.request || c.consent), me = x.credits?.find(c => c.request);
  return `${people.length ? `<section><h3>${uiText('uiOpnames.wieSpeelt')}</h3>${people.map(c => `<p><a href="/scene/muzikanten/${c.card}">${esc(c.name)}</a>${c.role ? ' · ' + esc(c.role) : ''}</p>`).join('')}</section>` : ''}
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
  try { qr = qrSvg(primary, 200) } catch { /* the link remains available */ }
  const link = (url: string, label: string) => `<label class="dlgf"><span>${label}</span><input readonly value="${esc(url)}"></label>
    <button type="button" data-copy="${esc(url)}">${icon('link')} ${uiText('context.copyLink')}</button>`;
  d.innerHTML = `<form method="dialog"><h2 id="relShareTitle">${esc(x.title)} ${uiText('uiOpnames.delen')}</h2>
    ${navigator.share ? `<button type="button" class="pri" data-share-native>${uiText('talk.share')}</button>` : ''}
    ${outside ? link(outside,uiText('uiOpnames.openbareLink')) : `<p class="small">${x.cover_only ? uiText('uiOpnames.ditIsEenCoverEr') : pubText('publish.noLink')}</p>`}
    ${link(inside, uiText('uiOpnames.linkVoorIngelogdeLuisteraarsMet'))}
    ${outside ? `<details id="relEmbed"><summary>${uiText('uiOpnames.spelerInsluiten')}</summary><textarea readonly rows="4" aria-label="${uiAttribute('uiOpnames.insluitcode')}">${esc(embedCode(x))}</textarea>
      <button type="button" data-copy="${esc(embedCode(x))}">${uiText('uiOpnames.codeKopieren')}</button></details>` : ''}
    ${qr ? `<details id="relQR"><summary>${uiText('adminMsg.qr', {suffix:outside ? '' : ' ' + uiText('uiOpnames.voorIngelogdeLuisteraars')})}</summary>${qr}</details>` : ''}
    ${x.mine && !x.media_id && !x.video && x.state!=='withdrawn' && !x.hidden && !x.take_gone ? `<section id="relSecret" style="min-width:0">${uiText('uiOpnames.geheimeLinksLaden')}</section>` : ''}
    <div class="dlga"><button formnovalidate>${uiText('firstcard.close')}</button></div></form>`;
  document.body.append(d);
  const preview=d.querySelector<HTMLElement>('#relSecret');
  if (preview) void previewLinks(preview,x);
  d.onclick = async e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.copy && await copy(b.dataset.copy)) b.textContent = uiText('gigsub.copied');
    if (b.hasAttribute('data-share-native')) {
      try { await navigator.share({ title: x.title + ' · ' + x.band_name, url: primary }) }
      catch (err) { if ((err as DOMException).name !== 'AbortError') toast(uiText('uiOpnames.delenLukteNietKopieerDe')) }
    }
  };
  d.onclose = () => { d.remove(); if (back?.isConnected) back.focus({ preventScroll: true }) };
  showForm();
}
