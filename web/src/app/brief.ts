import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Event brief links (docs/DESIGN.md §13, docs/UX.md Draaiboek): on the day
// sheet of a confirmed gig a lid makes a read-only link for crew or an
// organiser without an account. Times, place, address and parking always; the
// contact, the catering, the Podiumplan, the setlist titles and what the band
// needs from the room (counts and kinds, never names; S87) only when ticked:
// one link for the room. The server builds the page from that list, says on
// top what changed since the link was made, and stops the day after the gig.

import { esc, api, app, arm, copy, toast, may, formDialog } from './core.ts';
import { icon } from './icons.ts';
import { fmtDay } from './played.ts';

interface Brief { ref: string; by: string; created_at: number; contact: boolean; catering: boolean; plot: boolean; setlist: boolean; needs?: boolean }
interface Ev { id: number; kind: string; state?: string; setlist?: number }

const parts = (l: Brief) => [l.contact && 'contact', l.catering && 'catering', l.plot && 'podiumplan', l.setlist && 'setlijst', l.needs && uiText('uiAgenda.spullen')].filter(Boolean).join(', ') || uiText('uiAgenda.alleenTijdenEnPlaats');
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
        <label><input type="checkbox" name="needs"> ${uiText('uiAgenda.watWeVanDeZaalNodig')}</label>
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
      const show = { contact: on('contact'), catering: on('catering'), plot: on('plot'), setlist: on('setlist'), needs: on('needs') };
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

// ---------- one link per outsider (E14, DESIGN §13) ----------
// A personal gig brief for one invaller or quiet member, made from a row of
// the gig's line-up: Brief, then Delen (two taps; an open part asks a name).
// The server builds the page; this only sends who it is for, the fee and
// whether a lid ticked Met echte tekst (W85: that one link shows the lyrics).

interface Person { member: number; person: string; role: string; fee: number; lyrics?: boolean; ref: string; created_at: number; answer?: 'ja' | 'nee' }
interface Briefs { links: (Brief & Partial<Person>)[]; until: string; fees: Record<string, number>; songs: number; refs: number; cut: boolean }
interface Gig { id: number; day: string; kind: string; state?: string }

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const euro = (cents: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format(cents / 100);

/** May this date get personal briefs: a lid, a confirmed gig or rehearsal (W33: a quiet member or a dep
 *  before a rehearsal gets the same briefing as for a gig), today or later. */
export const personalBriefs = (e: Gig) => may('beheer') && (e.kind === 'optreden' || e.kind === 'repetitie') && e.state === 'bevestigd' && e.day >= today();

/** The Brief button on a line-up row (member 0: an open part); a rehearsal's says it has no fee. */
export const briefButton = (event: number, member: number, role: string, name: string, kind = 'optreden') =>
  `<button class="sm" data-a="brief" data-id="${event}" data-member="${member || 0}" data-role="${esc(role)}" data-name="${esc(name)}" data-tip="${esc(uiText(kind === 'repetitie' ? 'pbrief.tipReh' : 'pbrief.tip'))}">${icon('link')} <span>${uiText('pbrief.button')}</span></button>`;

const feeText = (cents: number) => cents ? (cents / 100).toFixed(2).replace('.', ',') : '';
const mine = (l: Partial<Person>, member: number, role: string) => !!l.person && (member ? l.member === member : !l.member && (l.role ?? '') === role);

/** An outsider's link on their row: who, and whether they confirmed on the page
 *  (the part counts as filled only once they did: Ik speel mee). */
const outsider = (l: Partial<Person>) => uiText(l.answer === 'ja' ? 'pbrief.playing' : l.answer === 'nee' ? 'pbrief.notPlaying' : 'pbrief.pending', { name: l.person ?? '' });

/** Marks the rows whose person already has a link (Brief gedeeld · name). */
export async function markBriefs(host: HTMLElement, event: number) {
  const bs = [...host.querySelectorAll<HTMLButtonElement>(`[data-a=brief][data-id="${event}"]`)];
  if (!bs.length) return;
  const r = await api<Briefs>('GET', `/api/planner/events/${event}/briefs`, undefined, true);
  if (!r.ok) return;
  for (const b of bs) {
    if (!b.isConnected) continue;
    const l = r.j.links.find(l => mine(l, +b.dataset.member!, b.dataset.role ?? ''));
    b.classList.toggle('on', !!l);
    b.querySelector('span')!.textContent = l ? (+b.dataset.member! ? uiText('pbrief.shared') : outsider(l)) : uiText('pbrief.button');
    // Someone outside the band who confirmed fills the part: the row names them.
    const who = b.closest('.plslot')?.querySelector('.plsn');
    if (l && !+b.dataset.member! && l.answer === 'ja' && who) who.textContent = l.person ?? '';
  }
}

/** The personal brief sheet for one line-up row. An open part's row may carry
 *  who fills it (data-name: a picked scene sub, A2 BC-19) and the fee the
 *  request offered (data-fee, cents): both are filled in, still editable. */
export async function openPersonBrief(b: HTMLElement, ev: Gig) {
  if (!personalBriefs(ev) || document.getElementById('pbDlg')) return;
  const member = +(b.dataset.member ?? 0), role = b.dataset.role ?? '', known = b.dataset.name ?? '';
  const base = `/api/planner/events/${ev.id}/briefs`;
  const r = await api<Briefs>('GET', base, undefined, true);
  if (!r.ok) { toast(uiText('firstday.noLink'), 4000, 'shake'); return }
  // A rehearsal's briefing carries no fee (W33): the band pays for gigs.
  const reh = ev.kind === 'repetitie', info = r.j, memberFee = member && !reh ? info.fees[String(member)] ?? 0 : 0;
  const { dialog: d, show } = formDialog('ask');
  d.id = 'pbDlg'; d.className = 'dlg'; d.setAttribute('aria-labelledby', 'pbT');
  let old = info.links.find(l => mine(l, member, role));
  const name = () => (member ? known : d.querySelector<HTMLInputElement>('#pbName')?.value.trim()) || '';
  const parts = [uiText('pbrief.has1'), uiText('pbrief.has2'), uiText(old?.lyrics ? 'pbrief.has3Lyrics' : 'pbrief.has3')];
  if (info.refs) parts.push(uiText('pbrief.hasRefs', { n: info.refs, total: info.songs }));
  d.innerHTML = `<form method="dialog">
    <h2 id="pbT">${icon('link')} ${member || known ? esc(uiText('pbrief.title', { name: known })) : esc(uiText('pbrief.titleOpen', { role }))}</h2>
    <p class="small">${esc(uiText('pbrief.lead', { until: until(info.until) }))}</p>
    <ul class="small pbhas">${parts.map(p => `<li>${icon('check')} ${esc(p)}</li>`).join('')}</ul>
    ${member ? '' : `<label class="field"><span>${uiText('pbrief.name')}</span><input id="pbName" maxlength="60" autocomplete="off" required placeholder="${esc(uiText('pbrief.namePh'))}" value="${esc(old?.person ?? known)}"></label>`}
    ${reh ? '' : memberFee ? `<p class="small" id="pbFeeFixed">${icon('euro')} ${esc(uiText('pbrief.feeFixed', { fee: euro(memberFee) }))}</p>`
      : `<label class="field"><span>${uiText('pbrief.fee')}</span><input id="pbFee" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${feeText(old?.fee || +(b.dataset.fee ?? 0))}"></label>`}
    ${info.songs ? `<label class="check" id="pbLyr"><input type="checkbox" id="pbLyrics"${old?.lyrics ? ' checked' : ''}><span>${uiText('pbrief.lyrics')}<span class="small">${esc(uiText('pbrief.lyricsLine'))}</span></span></label>` : ''}
    <p class="small" id="pbOld"${old ? '' : ' hidden'}>${old ? esc(uiText('pbrief.old', { name: old.person ?? '', day: new Date(old.created_at * 1000).toLocaleDateString(locale()) }) + (old.lyrics ? ` (${uiText('pbrief.withLyrics')})` : '')) : ''}
      ${old && !member ? `<b class="pbans">${esc(outsider(old))}</b>` : ''}
      ${old ? `<button type="button" class="sm" data-b="revoke">${uiText('firstchannel.withdraw')}</button>` : ''}</p>
    <div role="status" id="pbResult" hidden></div>
    <div class="dlga"><button value="close">${uiText('common.close')}</button><button type="button" class="pri" data-b="share">${icon('share')} ${uiText('pbrief.share')}</button></div>
  </form>`;
  document.body.append(d);
  const result = d.querySelector<HTMLElement>('#pbResult')!;
  // The has-list follows the tick: chords with sounds, or with the lyrics.
  const has3 = d.querySelectorAll<HTMLElement>('.pbhas li')[2];
  d.querySelector<HTMLInputElement>('#pbLyrics')?.addEventListener('change', e => {
    if (has3) has3.innerHTML = `${icon('check')} ${esc(uiText((e.target as HTMLInputElement).checked ? 'pbrief.has3Lyrics' : 'pbrief.has3'))}`;
  });
  d.onclose = () => { d.remove(); if (b.isConnected) { b.focus({ preventScroll: true }); const host = b.closest<HTMLElement>('.plslots')?.parentElement; if (host) void markBriefs(host, ev.id) } };
  d.addEventListener('click', async e => {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-b]');
    if (!t) return;
    if (t.dataset.b === 'revoke' && old) {
      const ref = old.ref!;
      arm(t, uiText('uiAgenda.echtIntrekken'), async () => {
        const x = await api('DELETE', `${base}/${encodeURIComponent(ref)}`);
        if (!x.ok && x.status !== 404) { toast(uiText('uiAgenda.intrekkenLukteNiet'), 4000, 'shake'); return }
        old = undefined; d.querySelector<HTMLElement>('#pbOld')!.hidden = true;
        toast(uiText('uiAgenda.linkIngetrokkenHijWerktNiet'), 4000, 'nod');
      });
      return;
    }
    if (t.dataset.b === 'share') {
      const who = name();
      if (!who) { d.querySelector<HTMLInputElement>('#pbName')?.reportValidity(); return }
      const raw = d.querySelector<HTMLInputElement>('#pbFee')?.value.trim().replace(/\s|€/g, '').replace(',', '.') ?? '';
      const fee = raw ? Math.round(+raw * 100) : 0;
      if (!Number.isFinite(fee) || fee < 0 || fee > 10_000_000) { result.hidden = false; result.textContent = uiText('gigsub.invalid'); return }
      t.disabled = true;
      const lyrics = !!d.querySelector<HTMLInputElement>('#pbLyrics')?.checked;
      const m = await api<{ url: string; ref: string }>('POST', base, { person: { member, name: member ? '' : who, role, fee, lyrics } });
      t.disabled = false;
      result.hidden = false;
      if (!m.ok) { result.textContent = m.status === 409 ? uiText('uiAgenda.alleenEenBevestigdOptredenKrijgt') : uiText('firstday.noLink'); return }
      old = { ref: m.j.ref, person: who, member, role, fee, lyrics, created_at: Date.now() / 1000 };
      d.querySelector<HTMLElement>('#pbOld')!.hidden = true;
      d.querySelectorAll<HTMLInputElement>('#pbName,#pbFee').forEach(i => { i.readOnly = true }); // the link is made: a change is a new link
      const tick = d.querySelector<HTMLInputElement>('#pbLyrics');
      if (tick) tick.disabled = true;
      result.innerHTML = `<label class="field"><span>${uiText('pbrief.link', { name: who })}</span><input id="pbUrl" readonly value="${esc(m.j.url)}"></label>
        <div class="row"><button type="button" class="sm" data-b="copy">${icon('copy')} ${uiText('gigsub.copy')}</button><a class="btn sm" href="${esc(m.j.url)}" target="_blank" rel="noopener">${icon('eye')} ${uiText('pbrief.view')}</a></div>`;
      t.innerHTML = `${icon('share')} ${uiText('pbrief.shareAgain')}`;
      t.dataset.b = 'again';
      await send(m.j.url, who);
      return;
    }
    if (t.dataset.b === 'again') { await send(d.querySelector<HTMLInputElement>('#pbUrl')!.value, old?.person ?? name()); return }
    if (t.dataset.b === 'copy' && await copy(d.querySelector<HTMLInputElement>('#pbUrl')!.value)) toast(uiText('context.copied'), 2500, 'nod');
  });
  const send = async (url: string, who: string) => {
    const text = uiText('pbrief.message', { name: who, day: until(ev.day), band: app.me?.workspace.name ?? '' });
    if ('share' in navigator) { try { await navigator.share({ title: app.me?.workspace.name ?? 'Akkoord', text, url }); return } catch { /* cancelled: the link stays below */ } }
    if (await copy(url)) toast(uiText('context.copied'), 2500, 'nod');
  };
  show();
  (d.querySelector<HTMLInputElement>('#pbName') && !member ? d.querySelector<HTMLInputElement>('#pbName') : d.querySelector<HTMLButtonElement>('[data-b=share]'))?.focus();
}
