import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Event brief links (docs/DESIGN.md §13, docs/UX.md Draaiboek): on the day
// sheet of a confirmed gig a lid makes a read-only link for crew or an
// organiser without an account. Times, place, address and parking always; the
// contact, the catering, the Podiumplan and the setlist titles only when ticked. The server
// builds the page from that list; it stops the day after the gig.

import { esc, api, app, arm, copy, toast, may } from './core.ts';
import { icon } from './icons.ts';
import { fmtDay } from './played.ts';

interface Brief { ref: string; by: string; created_at: number; contact: boolean; catering: boolean; plot: boolean; setlist: boolean }
interface Ev { id: number; kind: string; state?: string; setlist?: number }

const parts = (l: Brief) => [l.contact && 'contact', l.catering && 'catering', l.plot && 'podiumplan', l.setlist && 'setlijst'].filter(Boolean).join(', ') || uiText('uiAgenda.alleenTijdenEnPlaats');
const until = (d: string) => d ? fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }) : '';

/** Fills host with the brief links of a gig (a lid, a confirmed gig only). */
export async function briefSection(host: HTMLElement, ev: Ev) {
  if (!may('beheer') || ev.kind !== 'optreden') { host.hidden = true; return }
  if (ev.state && ev.state !== 'bevestigd') {
    host.innerHTML = `<h3>${icon('link')} ${uiText('uiAgenda.briefingZonderAccount')}</h3><p class="small">${uiText('uiAgenda.eenLinkVoorCrewOf')}</p>`;
    return;
  }
  const base = `/api/planner/events/${ev.id}/briefs`;
  const r = await api<{ links: Brief[]; until: string }>('GET', base, undefined, true);
  if (!r.ok) { host.hidden = true; return }
  let links = r.j.links, fresh = '';
  const draw = () => {
    host.innerHTML = `<h3>${icon('link')} ${uiText('uiAgenda.briefingZonderAccount')}</h3>
      <p class="small">${uiText('uiAgenda.voorCrewOfDeOrganisator')} ${esc(until(r.j.until))}${uiText('uiAgenda.intrekkenKanAltijd')}</p>
      <fieldset class="gbpick"><legend class="small">${uiText('uiAgenda.ookTonen')}</legend>
        <label><input type="checkbox" name="contact"> ${uiText('uiAgenda.contactpersoonEnTelefoon')}</label>
        <label><input type="checkbox" name="catering"> ${uiText('uiAgenda.catering')}</label>
        <label><input type="checkbox" name="plot"> ${uiText('uiAgenda.podiumplanVanDezeAvondMet')}</label>
        ${ev.setlist ? `<label><input type="checkbox" name="setlist"> ${uiText('uiAgenda.titelsVanDeSetlijst')}</label>` : ''}
      </fieldset>
      <button data-b="make">${icon('link')} ${uiText('uiAgenda.linkMaken')}</button>
      ${fresh ? `<p class="row"><input id="gbUrl" readonly value="${esc(fresh)}" aria-label="${uiAttribute('uiAgenda.nieuweLink')}"><button class="sm" data-b="copy">${icon('copy')} ${uiText('gigsub.copy')}</button></p><p class="small">${uiText('uiAgenda.dezeLinkZieJeMaar')}</p>` : ''}
      <ul class="pplinks" id="gbLinks">${links.map(l => `<li data-ref="${esc(l.ref)}"><span>${icon('link')} ${uiText('uiAgenda.linkVan')} ${esc(l.by || 'onbekend')}, ${new Date(l.created_at * 1000).toLocaleDateString(locale())} · ${esc(parts(l))}</span><button class="sm" data-b="revoke" data-ref="${esc(l.ref)}">${uiText('firstchannel.withdraw')}</button></li>`).join('') || `<li class="small">${uiText('uiAgenda.nogGeenLinks')}</li>`}</ul>`;
  };
  draw();
  host.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-b]');
    if (!b) return;
    if (b.dataset.b === 'make') {
      const on = (n: string) => !!host.querySelector<HTMLInputElement>(`input[name=${n}]`)?.checked;
      const show = { contact: on('contact'), catering: on('catering'), plot: on('plot'), setlist: on('setlist') };
      const m = await api<{ url: string; ref: string }>('POST', base, show);
      if (!m.ok) { toast(m.status === 409 ? uiText('uiAgenda.alleenEenBevestigdOptredenKrijgt') : uiText('firstday.noLink')); return }
      fresh = m.j.url;
      links.push({ ref: m.j.ref, by: app.me?.name ?? '', created_at: Date.now() / 1000, ...show });
      draw();
      if (await copy(fresh)) toast(uiText('context.copied'), 2500, 'nod');
    }
    if (b.dataset.b === 'copy' && await copy(fresh)) toast(uiText('context.copied'), 2500, 'nod');
    if (b.dataset.b === 'revoke') {
      const ref = b.dataset.ref!;
      arm(b, uiText('uiAgenda.echtIntrekken'), async () => {
        const d = await api('DELETE', `${base}/${encodeURIComponent(ref)}`);
        if (d.ok || d.status === 404) { links = links.filter(l => l.ref !== ref); fresh = ''; draw(); toast(uiText('uiAgenda.linkIngetrokkenHijWerktNiet'), 4000, 'nod') }
        else toast(uiText('uiAgenda.intrekkenLukteNiet'));
      });
    }
  });
}
