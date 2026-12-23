import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Lesbrief links (docs/DESIGN.md §13a, docs/UX.md Lesbrief): a teacher who
// runs a lesson band shares one setlist with pupils and parents who have no
// account. The server builds the page from a fixed list: when and where, the
// songs with chord charts and grips per instrument, and the teacher's own
// recordings. Never lyrics, names or photos. A recording of the lesson only
// after the teacher confirms the parents' consent.

import { esc, api, app, arm, copy, toast, inspector, may } from './core.ts';
import { icon } from './icons.ts';
import { lessonGrips } from '../song/lessongrips.ts';
import type { Grip } from '../song/resolve.ts';

interface Take { recording: number; kind: 'docent' | 'les' }
/** own: made by me; a coach changes and withdraws only those (lesbrief.go lessonOwner). */
interface Link { ref: string; times: string; place: string; scat: boolean; expires: number; takes: Take[]; consent_by?: string; consent_at?: number; by: string; created_at: number; own?: boolean }
interface Own { lesson?: boolean; id: number; name: string; day: string; duration: number }

const day = (unix: number) => new Date(unix * 1000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const DAYS = uiTable(() => ([[7, '1 week'], [30, uiText('uiLiedjes.n1Maand')], [90, '3 maanden'], [180, 'half jaar'], [366, '1 jaar']] as const));

function summary(l: Link): string {
  const d = l.takes.filter(t => t.kind === 'docent').length, s = l.takes.filter(t => t.kind === 'les').length;
  const bits = [l.scat ? uiText('uiLiedjes.akkoordenMetScat') : 'akkoorden'];
  if (d) bits.push(`${d} oefenopname${d === 1 ? '' : 's'}`);
  if (s) bits.push(`${s} opname${s === 1 ? '' : 's'} ${uiText('uiLiedjes.vanDeLes')}`);
  return bits.join(', ');
}

interface GripSet { song: number; transpose: number; chords: Grip[] }

/** Grips in the lesson key for every transposed song of the saved setlist,
 *  computed here with the music modules; the server only checks their shape. */
async function keyGrips(setId: number): Promise<GripSet[] | null> {
  const s = await api<{ items: { song?: number; version?: number; transpose?: number }[] }>('GET', `/api/setlists/${setId}`, undefined, true);
  if (!s.ok) return null;
  const out: GripSet[] = [], seen = new Set<string>();
  for (const it of s.j.items) {
    if (!it.song || !it.transpose) continue;
    const id = it.version || it.song, k = `${id}:${it.transpose}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const d = await api<{ key?: string; sheet: { chords: Grip[] } | null }>('GET', `/api/songs/${id}`, undefined, true);
    if (!d.ok || !d.j.sheet?.chords.length) continue;
    const chords = lessonGrips(d.j.sheet.chords, d.j.key || '', it.transpose).slice(0, 200);
    if (chords.length) out.push({ song: id, transpose: it.transpose, chords });
  }
  return out;
}

/** Opens the Lesbrief panel for a setlist (a lid only). */
export async function openLesbrief(set: { id: number; date?: string; place?: string }) {
  if (!may('lesbrief') || !set.id) return;
  const base = `/api/setlists/${set.id}/lesbrief`;
  const r = await api<{ links: Link[]; takes: Own[]; now: number }>('GET', base);
  if (!r.ok) { toast(uiText('uiLiedjes.deLesbrievenLadenLukteNiet')); return }
  let links = r.j.links, fresh = '';
  const own = r.j.takes, now = r.j.now;
  const host = document.createElement('div');
  host.id = 'lbPanel';
  host.className = 'lbpanel';
  inspector(uiText('uiLiedjes.lesbriefZonderAccount')).replaceChildren(host);
  const draw = () => {
    host.innerHTML = `
      <p class="small">${uiText('uiLiedjes.voorDeLeerlingenEnOuders')}</p>
      <label class="field">${uiText('firstcard.when')} <input name="times" maxlength="120" placeholder="bv. dinsdag 15:00–16:00" value=""></label>
      <label class="field">${uiText('tabsheet.where')} <input name="place" maxlength="120" placeholder="bv. lokaal 3" value="${esc(set.place || '')}"></label>
      <p class="small">${uiText('uiLiedjes.geenNamenVanLeerlingenIn')}</p>
      <label><input type="checkbox" name="scat"> ${uiText('uiLiedjes.scatTekstOnderDeAkkoorden')}</label>
      <label class="field">${uiText('uiLiedjes.werkt')} <select name="days">${DAYS.map(([d, t]) => `<option value="${d}"${d === 90 ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <fieldset class="lbtakes"><legend class="small">${uiText('uiLiedjes.opnamesAlleenJeEigenUploads')}</legend>
        ${own.length ? own.map(t => `<div class="row lbtake" data-id="${t.id}"><span>${icon('listen')} ${esc(t.name || uiText('firstcard.recording'))} <span class="small">${esc(t.day)}</span></span>
          <select name="take-${t.id}" aria-label="${uiAttribute('uiLiedjes.opDeLesbrief')} ${esc(t.name || uiText('firstcard.recording'))}"><option value="">${uiText('uiLiedjes.nietOpDeLink')}</option>${t.lesson ? '' : `<option value="docent">${uiText('uiLiedjes.mijnOefenopname')}</option>`}<option value="les">${uiText('uiLiedjes.opnameVanDeLesMet')}</option></select></div>`).join('')
          : `<p class="small">${uiText('uiLiedjes.nogGeenEigenOpnamesNeem')}</p>`}
      </fieldset>
      <div id="lbConsent" hidden><label><input type="checkbox" name="consent"> ${uiText('uiLiedjes.deOudersVanAlleLeerlingen')}</label>
        <p class="small">${uiText('uiLiedjes.weBewarenDatJijDit')}</p></div>
      <button class="pri" data-b="make">${icon('link')} ${uiText('uiAgenda.linkMaken')}</button>
      ${fresh ? `<p class="row"><input id="lbUrl" readonly value="${esc(fresh)}" aria-label="${uiAttribute('uiAgenda.nieuweLink')}"><button class="sm" data-b="copy">${icon('copy')} ${uiText('gigsub.copy')}</button></p><p class="small">${uiText('uiLiedjes.dezeLinkZieJeMaar')}</p>` : ''}
      <h3>${uiText('uiLiedjes.linksVanDezeSetlijst')}</h3>
      <ul class="pplinks" id="lbLinks">${links.map(l => `<li data-ref="${esc(l.ref)}"><span>${icon('link')} ${l.expires < now ? 'Verlopen' : `${uiText('venue.until')} ` + esc(day(l.expires))} · ${esc(summary(l))}${l.consent_at ? ` ${uiText('uiLiedjes.toestemmingBevestigdDoor')} ${esc(l.consent_by || 'onbekend')} ${uiText('uiLiedjes.op')} ${esc(day(l.consent_at))}` : ''}</span>${app.me?.coach && !l.own ? `<span class="small">${esc(l.by)}</span>` : `<span class="row"><button class="sm" data-b="update" data-ref="${esc(l.ref)}" data-tip="${uiAttribute('uiLiedjes.naEenAndereToonsoortOp')}">${uiText('uiLiedjes.bijwerken')}</button><button class="sm" data-b="revoke" data-ref="${esc(l.ref)}">${uiText('firstchannel.withdraw')}</button></span>`}</li>`).join('') || `<li class="small">${uiText('uiAgenda.nogGeenLinks')}</li>`}</ul>`;
  };
  draw();
  const consentNeeded = () => [...host.querySelectorAll<HTMLSelectElement>('.lbtake select')].some(s => s.value === 'les');
  host.addEventListener('change', e => {
    if ((e.target as HTMLElement).matches('.lbtake select')) host.querySelector<HTMLElement>('#lbConsent')!.hidden = !consentNeeded();
  });
  host.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-b]');
    if (!b) return;
    if (b.dataset.b === 'make') {
      const val = (n: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${n}"]`)?.value ?? '';
      const on = (n: string) => !!host.querySelector<HTMLInputElement>(`input[name="${n}"]`)?.checked;
      const takes: Take[] = [];
      host.querySelectorAll<HTMLSelectElement>('.lbtake select').forEach(s => { if (s.value) takes.push({ recording: +s.closest<HTMLElement>('[data-id]')!.dataset.id!, kind: s.value as Take['kind'] }) });
      if (takes.some(t => t.kind === 'les') && !on('consent')) { toast(uiText('uiLiedjes.vinkEerstAanDatDe')); return }
      const grips = await keyGrips(set.id);
      if (!grips) { toast(uiText('uiLiedjes.deSetlijstLadenLukteNiet')); return }
      const body = { times: val('times'), place: val('place'), scat: on('scat'), days: +val('days'), takes, consent: on('consent'), grips };
      const m = await api<{ url: string; ref: string; expires: number }>('POST', base, body);
      if (!m.ok) { toast(m.status === 409 ? uiText('uiLiedjes.eenOpnameVanDeLes') : uiText('firstday.noLink')); return }
      fresh = m.j.url;
      const les = takes.some(t => t.kind === 'les');
      links.push({ ref: m.j.ref, times: body.times, place: body.place, scat: body.scat, expires: m.j.expires, takes, by: app.me?.name ?? '', created_at: Date.now() / 1000, own: true,
        ...(les ? { consent_by: app.me?.name ?? '', consent_at: Date.now() / 1000 } : {}) });
      draw();
      if (await copy(fresh)) toast(uiText('context.copied'), 2500, 'nod');
    }
    if (b.dataset.b === 'update') {
      const grips = await keyGrips(set.id);
      const d = grips && await api('PUT', `${base}/${encodeURIComponent(b.dataset.ref!)}`, { grips });
      toast(d && d.ok ? uiText('uiLiedjes.lesbriefBijgewerktDeGrepenStaan') : uiText('uiLiedjes.bijwerkenLukteNiet'), 4000, d && d.ok ? 'nod' : undefined);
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
