import { locale, t as uiText } from './i18n.ts';
// Band opheffen (Bandinstellingen; docs/DESIGN.md §10.2e, UX §4q; the
// server's bandclose.go). A lid downloads the export, proposes; every lid
// agrees; then 30 days read-only in which any lid (or the admin) undoes it;
// after that everything of the band is deleted. One lid saying no ends the
// proposal. Only lids see this section; the others see the band's bar
// (badges.ts) and a line in their channel.
import { t } from './i18n.ts';
import { esc, api, toast, arm, bp, may } from './core.ts';
import { icon } from './icons.ts';

interface Closure {
  phase: '' | 'voorstel' | 'bedenktijd'; started_by?: string; started_at?: number;
  agreed: string[]; waiting: string[]; mine: boolean; wipe_at?: number;
  exported?: number; exported_by?: string; fresh: boolean; blocked?: boolean; resting?: boolean; spaces: string[];
}

const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const names = (xs: string[]) => xs.length ? xs.map(esc).join(', ') : 'niemand';

/** What closing means, for whom: the journey written out before anyone agrees. */
function what(c: Closure): string {
  const spaces = c.spaces.length ? `<li><b>${uiText('uiBand.gedeeldeRuimtes')}</b> (${names(c.spaces)}${uiText('uiBand.deBandVerlaatZeWat')}</li>`
    : `<li><b>${uiText('uiBand.gedeeldeRuimtes')}</b> ${uiText('uiBand.metAndereBandsDeBand')}</li>`;
  return `<details class="clWhat" id="closeWhat"><summary>${uiText('uiBand.watErGebeurtEnVoor')}</summary>
    <ul class="small">
      <li><b>${t('publish.closing')}</b></li>
      <li><b>${uiText('uiBand.totDan')}</b> ${uiText('uiBand.isDeBandAlleenLezen')}</li>
      <li><b>${uiText('uiBand.ledenEnInvallers')}</b>${uiText('uiBand.deBandVerdwijntUitHun')} ${esc(t('own.closed'))}</li>
      <li><b>${uiText('gigsub.fan')}</b> ${uiText('uiBand.volgtDeBandNietMeer')}</li>
      ${spaces}
      <li><b>${t('talk.directs')}</b> ${uiText('uiBand.n1Op1EnEigen')}</li>
    </ul></details>`;
}

export async function closePane(box: HTMLElement) {
  if (!may('beheer')) { box.innerHTML = ''; return }
  const r = await api<Closure>('GET', '/api/band/opheffen', undefined, true);
  if (!r.ok) { box.innerHTML = ''; return }
  const c = r.j;
  let body = '';
  if (c.phase === 'bedenktijd') {
    body = `<p id="closeState"><b>${uiText('uiBand.deBandWordtOp', {date: day(c.wipe_at!)})}</b> ${uiText('uiBand.alleLedenWarenAkkoord')}${names(c.agreed)}${uiText('uiBand.totDieDagIsAlles')}</p>
      ${what(c)}
      <div class="row"><button class="pri" id="closeUndo">${icon('undo')} ${uiText('uiBand.opheffenTerugdraaien')}</button></div>`;
  } else if (c.phase === 'voorstel') {
    body = `<p id="closeState">${esc(c.started_by ?? uiText('uiAgenda.eenLid'))} ${uiText('uiBand.steltVoorDeBandOp')} ${names(c.agreed)}${uiText('uiBand.nogNiet')} ${names(c.waiting)}${uiText('uiBand.hetGaatAlleenDoorAls')}</p>
      ${what(c)}
      <div class="row">${c.mine ? `<span class="small">${uiText('uiBand.jeBentAkkoord')}</span>` : `<button class="danger" id="closeAgree">${icon('check')} ${uiText('uiBand.ikGaAkkoord')}</button>`}
      <button id="closeNo">${icon('x')} ${c.mine ? uiText('uiBand.tochNietOpheffen') : uiText('uiBand.nietOpheffen')}</button></div>`;
  } else if (c.blocked) {
    body = `<p class="small" id="closeState">${uiText('uiBand.deBandIsAlleenLezen')}</p>`;
  } else {
    const exported = c.exported ? `${uiText('uiBand.gedownloadDoor')} ${esc(c.exported_by || uiText('uiLiedjes.eenLid'))} ${uiText('uiBand.op')} ${day(c.exported)}.` : uiText('uiBand.nogNietGedownload');
    body = `<p class="small">${uiText('uiBand.stoptDeBandVoorgoed')} ${c.resting ? '' : `${uiText('uiBand.wilJeHetLaterMisschien')} `}${uiText('uiBand.opheffenWistAllesVanDe')}</p>
      ${what(c)}
      <ol class="small clSteps">
        <li id="closeStep1">${uiText('uiBand.downloadEerstDeExportAlles')} ${c.fresh ? `<span id="closeExported">${icon('check')} ${exported}</span>` : `<span id="closeExported">${exported} ${uiText('uiBand.opheffenVoorstellenKanTot24')}</span>`}
          <div class="row"><a class="btn" id="closeExport" href="${bp('/api/band/export')}" download>${icon('download')} ${uiText('uiBand.exportDownloaden')}</a></div></li>
        <li>Stel het voor. De andere leden zien het hier en in het ledenkanaal.
          <div class="row"><button class="danger" id="closeGo"${c.fresh ? '' : ' disabled'}>${icon('leave')} ${uiText('uiBand.bandOpheffenVoorstellen')}</button></div></li>
      </ol>`;
  }
  // A redraw (the settings reload when the band changes) keeps *Wat er gebeurt* open for whoever is reading it.
  const reading = !!box.querySelector<HTMLDetailsElement>('#closeWhat')?.open;
  box.innerHTML = `<section id="opheffen"><h3 id="closeH">${uiText('bandset.close')}</h3>${body}</section>`;
  if (reading) { const w = box.querySelector<HTMLDetailsElement>('#closeWhat'); if (w) w.open = true }
  box.onclick = e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button, a#closeExport');
    if (!t) return;
    if (t.id === 'closeExport') { waitForExport(box); return }
    const b = t as HTMLButtonElement;
    if (b.id === 'closeGo' || b.id === 'closeAgree') {
      const last = c.phase === 'voorstel' && c.waiting.length === 1;
      arm(b, b.id === 'closeGo' ? 'Echt voorstellen?' : last ? 'Echt opheffen?' : 'Echt akkoord?', async () => {
        const r = await api<{ started: boolean }>('POST', '/api/band/opheffen');
        if (!r.ok) { toast(r.j?.export ? uiText('uiBand.downloadEerstDeExportOpnieuw') : uiText('firstsub.failed'), 5000, 'shake'); closePane(box); return }
        if (r.j.started) { toast(uiText('uiBand.alleLedenZijnAkkoordDe'), 7000, 'nod'); setTimeout(() => location.reload(), 600); return }
        toast(b.id === 'closeGo' ? uiText('uiBand.voorgesteldDeAndereLedenMoeten') : uiText('uiBand.jeBentAkkoord'), 6000, 'nod');
        closePane(box);
      });
    }
    if (b.id === 'closeNo' || b.id === 'closeUndo') {
      arm(b, b.id === 'closeUndo' ? uiText('uiBand.echtTerugdraaien') : uiText('uiBand.echtNiet'), async () => {
        const r = await api<{ undone: boolean }>('DELETE', '/api/band/opheffen');
        if (!r.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); closePane(box); return }
        if (r.j.undone) { toast('Teruggedraaid. De band blijft bestaan.', 6000, 'nod'); setTimeout(() => location.reload(), 600); return }
        toast(uiText('uiBand.hetVoorstelIsVanTafel'), 5000, 'nod');
        closePane(box);
      });
    }
  };
}

/** After the export link: look again until the server noted the download. */
function waitForExport(box: HTMLElement) {
  let n = 0;
  const look = async () => {
    const r = await api<Closure>('GET', '/api/band/opheffen', undefined, true);
    if (r.ok && r.j.fresh && r.j.phase === '' && document.getElementById('closeGo')?.hasAttribute('disabled')) { closePane(box); return }
    if (++n < 40) setTimeout(look, 1500);
  };
  setTimeout(look, 1000);
}
