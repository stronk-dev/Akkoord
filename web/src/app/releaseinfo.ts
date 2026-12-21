// The release editor asks for credit suggestions, never for a private song
// or source session. A suggestion becomes visible only after a separate reply.
import { expand } from './nowplaying.ts';
import { playQueue, type QItem } from './recplayer.ts';
import { api, bp, copy, esc, toast } from './core.ts';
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

export async function suggestions(rec: number, person: boolean, existing = 0) {
  const r = await api<Suggestions>('GET', person ? '/api/me/releases/prefill?release=' + (existing || '') : '/api/band/releases/prefill/' + rec, undefined, true);
  if (!r.ok) return '<p class="small">De bezetting en links zijn nu niet beschikbaar. Je kunt ze later toevoegen.</p>';
  const people = r.j.credits ?? [], urls = r.j.links ?? [];
  return `<details id="relPeople"${people.some(c => c.selected) ? ' open' : ''}><summary>Wie speelt</summary>
    <p class="small">De gekozen muzikanten krijgen een melding. Hun naam verschijnt alleen met hun toestemming. Voor de openbare pagina kiezen ze apart.</p>
    ${people.map(c => `<div class="row"><label class="check"><input type="checkbox" data-musician="${c.card}"${c.selected ? ' checked' : ''}> ${esc(c.name)}</label>
      <input type="text" data-role="${c.card}" maxlength="80" aria-label="Partij van ${esc(c.name)}" placeholder="Partij" value="${esc(c.role)}"></div>`).join('') || '<p class="small">Hier komen bandgenoten met een actieve Muzikantkaart.</p>'}
    </details>
    <details id="relAlso"${urls.length ? ' open' : ''}><summary>Ook op</summary><label class="dlgf"><span>Links naar deze muziek, één per regel</span>
      <textarea name="links" rows="3" placeholder="https://…">${esc(urls.map(l => l.url).join('\n'))}</textarea></label>
      <p class="small">Je publiek kan deze links openen. Verwijder privélinks voor je de uitgave bewaart.</p></details>`;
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
  return `${x.wave ? `<svg class="relwave" viewBox="0 0 480 60" width="100%" aria-hidden="true"><path stroke="currentColor" d="${esc(x.wave)}"/></svg>` : ''}
    ${people.length ? `<section><h3>Wie speelt</h3>${people.map(c => `<p><a href="/scene/muzikanten/${c.card}">${esc(c.name)}</a>${c.role ? ' · ' + esc(c.role) : ''}</p>`).join('')}</section>` : ''}
    ${me ? `<fieldset id="relCredit"><legend>Jouw vermelding</legend>
      <p>${esc(me.name)}${me.role ? ' · ' + esc(me.role) : ''}</p>
      <label class="check"><input type="checkbox" name="creditPublic"${me.public ? ' checked' : ''}> Ook mijn naam en partij op de openbare uitgave tonen</label>
      <div class="row"><button data-credit="yes">${me.consent ? 'Bewaren' : 'Mijn naam tonen'}</button>
      <button data-credit="no">${me.consent ? 'Toestemming intrekken' : 'Niet vermelden'}</button></div></fieldset>` : ''}
    ${x.note ? `<p class="relnote" id="relNote">${esc(x.note)}</p>` : ''}
    ${x.links?.length ? `<section><h3>Ook op</h3><div class="row">${x.links.map(l => `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(l.url)}">${esc(l.kind)} ${icon('open')}</a>`).join('')}</div></section>` : ''}`;
}

export async function answerCredit(id: number, request: number, on: boolean, outside = false) {
  const r = await api('PUT', `/api/releases/${id}/credit`, { request, on, public: on && outside });
  if (r.ok) toast(on ? outside ? 'Je naam mag ook op de openbare uitgave.' : 'Je naam is alleen zichtbaar voor ingelogde luisteraars.' : 'Je naam wordt niet vermeld.');
  return r.ok;
}

function embedCode(x: Release) {
  const t = `${x.title} · ${x.band_name}`.replace(/[&"<>]/g, c => `&#${c.charCodeAt(0)};`);
  return `<iframe src="${location.origin}${x.public_url}/embed" title="${t}" width="100%" height="152" style="border:0" loading="lazy"></iframe>`;
}

export function shareRelease(x: Release) {
  if (document.getElementById('relShare')) return;
  const d = document.createElement('dialog'), back = document.activeElement as HTMLElement | null;
  d.className = 'dlg'; d.id = 'relShare'; d.setAttribute('aria-labelledby', 'relShareTitle');
  const inside = new URL(x.page, location.origin).href;
  const outside = x.public_url && new URL(x.public_url, location.origin).href;
  const primary = outside || inside;
  let qr = '';
  try { qr = qrSvg(primary, 200) } catch { /* the link remains available */ }
  const link = (url: string, label: string) => `<label class="dlgf"><span>${label}</span><input readonly value="${esc(url)}"></label>
    <button type="button" data-copy="${esc(url)}">${icon('link')} Link kopiëren</button>`;
  d.innerHTML = `<form method="dialog"><h2 id="relShareTitle">${esc(x.title)} delen</h2>
    ${navigator.share ? '<button type="button" class="pri" data-share-native>Delen…</button>' : ''}
    ${outside ? link(outside,'Openbare link') : `<p class="small">${x.cover_only ? 'Dit is een cover. Er is geen openbare link of insluitcode.' : 'Deze uitgave heeft geen openbare link.'}</p>`}
    ${link(inside, 'Link voor ingelogde luisteraars met toegang')}
    ${outside ? `<details id="relEmbed"><summary>Speler insluiten</summary><textarea readonly rows="4" aria-label="Insluitcode">${esc(embedCode(x))}</textarea>
      <button type="button" data-copy="${esc(embedCode(x))}">Code kopiëren</button></details>` : ''}
    ${qr ? `<details id="relQR"><summary>QR-code${outside ? '' : ' voor ingelogde luisteraars'}</summary>${qr}</details>` : ''}
    ${x.mine && x.state!=='withdrawn' && !x.hidden && !x.take_gone ? '<section id="relSecret" style="min-width:0">Geheime links laden…</section>' : ''}
    <div class="dlga"><button formnovalidate>Sluiten</button></div></form>`;
  document.body.append(d);
  const preview=d.querySelector<HTMLElement>('#relSecret');
  if (preview) void previewLinks(preview,x);
  d.onclick = async e => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.copy && await copy(b.dataset.copy)) b.textContent = 'Gekopieerd';
    if (b.hasAttribute('data-share-native')) {
      try { await navigator.share({ title: x.title + ' · ' + x.band_name, url: primary }) }
      catch (err) { if ((err as DOMException).name !== 'AbortError') toast('Delen lukte niet. Kopieer de link.') }
    }
  };
  d.onclose = () => { d.remove(); if (back?.isConnected) back.focus({ preventScroll: true }) };
  d.showModal();
}
