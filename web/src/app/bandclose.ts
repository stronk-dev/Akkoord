// Band opheffen (Bandinstellingen; docs/DESIGN.md §10.2e, UX §4q; the
// server's bandclose.go). A lid downloads the export, proposes; every lid
// agrees; then 30 days read-only in which any lid (or the admin) undoes it;
// after that everything of the band is deleted. One lid saying no ends the
// proposal. Only lids see this section; the others see the band's bar
// (badges.ts) and a line in their channel.
import { esc, api, toast, arm, tier, bp } from './core.ts';
import { icon } from './icons.ts';

interface Closure {
  phase: '' | 'voorstel' | 'bedenktijd'; started_by?: string; started_at?: number;
  agreed: string[]; waiting: string[]; mine: boolean; wipe_at?: number;
  exported?: number; exported_by?: string; fresh: boolean; blocked?: boolean; resting?: boolean; spaces: string[];
}

const day = (ms: number) => new Date(ms).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
const names = (xs: string[]) => xs.length ? xs.map(esc).join(', ') : 'niemand';

/** What closing means, for whom: the journey written out before anyone agrees. */
function what(c: Closure): string {
  const spaces = c.spaces.length ? `<li><b>Gedeelde ruimtes</b> (${names(c.spaces)}): de band verlaat ze. Wat jullie daar deelden verdwijnt; jullie berichten blijven staan onder je eigen naam, zonder de band. De ruimte blijft voor de andere bands. Een liedje dat een andere band al kopieerde, blijft van hen.</li>`
    : '<li><b>Gedeelde ruimtes</b> met andere bands: de band verlaat ze; wat jullie deelden verdwijnt, jullie berichten blijven onder je eigen naam, de ruimte blijft voor de anderen. Een liedje dat een andere band al kopieerde, blijft van hen.</li>';
  return `<details class="clWhat" id="closeWhat"><summary>Wat er gebeurt, en voor wie</summary>
    <ul class="small">
      <li><b>Na 30 dagen wordt alles van de band gewist</b>: liedjes met al hun versies, setlijsten, de planner, opnames en takes (ook privé-opnames van leden), foto's en video's, Partijen, alle kanalen en berichten, de pot, de bandafspraken, de bandpagina en uitgaven. Ook de kopieën op de opslag van de beheerder. Dit kan daarna niet meer terug.</li>
      <li><b>Tot dan</b> is de band alleen-lezen. Iedereen kan nog lezen, afspelen en (leden) exporteren, en elk lid kan het terugdraaien. De beheerder van de server ook.</li>
      <li><b>Leden en invallers</b>: de band verdwijnt uit hun lijst. Hun eigen gegevens (ook privé-opnames) downloaden ze zelf onder Ik → Instellingen → Je gegevens en hulp → Mijn gegevens downloaden. Wie in geen andere band speelt, blijft ingelogd met een lege thuis.</li>
      <li><b>Aanhang</b> volgt de band niet meer. Ze lezen het in het aanhangkanaal zodra alle leden akkoord zijn.</li>
      ${spaces}
      <li><b>Gesprekken</b> (1-op-1) en eigen berichten op een plein zijn van de persoon: iedereen houdt ze, ook wie in geen andere band speelt.</li>
    </ul></details>`;
}

export async function closePane(box: HTMLElement) {
  if (tier() !== 'lid') { box.innerHTML = ''; return }
  const r = await api<Closure>('GET', '/api/band/opheffen', undefined, true);
  if (!r.ok) { box.innerHTML = ''; return }
  const c = r.j;
  let body = '';
  if (c.phase === 'bedenktijd') {
    body = `<p id="closeState"><b>De band wordt op ${day(c.wipe_at!)} opgeheven.</b> Alle leden waren akkoord (${names(c.agreed)}). Tot die dag is alles alleen-lezen; exporteren werkt nog.</p>
      ${what(c)}
      <div class="row"><button class="pri" id="closeUndo">${icon('undo')} Opheffen terugdraaien</button></div>`;
  } else if (c.phase === 'voorstel') {
    body = `<p id="closeState">${esc(c.started_by ?? 'Een lid')} stelt voor de band op te heffen. Akkoord: ${names(c.agreed)}. Nog niet: ${names(c.waiting)}. Het gaat alleen door als elk lid akkoord is; één lid dat nee zegt, haalt het voorstel van tafel.</p>
      ${what(c)}
      <div class="row">${c.mine ? `<span class="small">Je bent akkoord.</span>` : `<button class="danger" id="closeAgree">${icon('check')} Ik ga akkoord</button>`}
      <button id="closeNo">${icon('x')} ${c.mine ? 'Toch niet opheffen' : 'Niet opheffen'}</button></div>`;
  } else if (c.blocked) {
    body = `<p class="small" id="closeState">De band is alleen-lezen gezet door de beheerder (of het plan is verlopen). Opheffen kan pas als de band weer actief is.</p>`;
  } else {
    const exported = c.exported ? `Gedownload door ${esc(c.exported_by || 'een lid')} op ${day(c.exported)}.` : 'Nog niet gedownload.';
    body = `<p class="small">Stopt de band voorgoed? ${c.resting ? '' : 'Wil je het later misschien nog eens proberen, laat de band dan rusten (hierboven). '}Opheffen wist alles van de band, na 30 dagen bedenktijd. Elk lid moet akkoord zijn.</p>
      ${what(c)}
      <ol class="small clSteps">
        <li id="closeStep1">Download eerst de export: alles van de band in één zip. ${c.fresh ? `<span id="closeExported">${icon('check')} ${exported}</span>` : `<span id="closeExported">${exported} Opheffen voorstellen kan tot 24 uur na de download.</span>`}
          <div class="row"><a class="btn" id="closeExport" href="${bp('/api/band/export')}" download>${icon('download')} Export downloaden</a></div></li>
        <li>Stel het voor. De andere leden zien het hier en in het ledenkanaal.
          <div class="row"><button class="danger" id="closeGo"${c.fresh ? '' : ' disabled'}>${icon('leave')} Band opheffen voorstellen</button></div></li>
      </ol>`;
  }
  box.innerHTML = `<section id="opheffen"><h3 id="closeH">Band opheffen</h3>${body}</section>`;
  box.onclick = e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button, a#closeExport');
    if (!t) return;
    if (t.id === 'closeExport') { waitForExport(box); return }
    const b = t as HTMLButtonElement;
    if (b.id === 'closeGo' || b.id === 'closeAgree') {
      const last = c.phase === 'voorstel' && c.waiting.length === 1;
      arm(b, b.id === 'closeGo' ? 'Echt voorstellen?' : last ? 'Echt opheffen?' : 'Echt akkoord?', async () => {
        const r = await api<{ started: boolean }>('POST', '/api/band/opheffen');
        if (!r.ok) { toast(r.j?.export ? 'Download eerst de export (opnieuw).' : 'Dat lukte niet.', 5000, 'shake'); closePane(box); return }
        if (r.j.started) { toast('Alle leden zijn akkoord. De band wordt over 30 dagen opgeheven.', 7000, 'nod'); setTimeout(() => location.reload(), 600); return }
        toast(b.id === 'closeGo' ? 'Voorgesteld. De andere leden moeten nog akkoord gaan.' : 'Je bent akkoord.', 6000, 'nod');
        closePane(box);
      });
    }
    if (b.id === 'closeNo' || b.id === 'closeUndo') {
      arm(b, b.id === 'closeUndo' ? 'Echt terugdraaien?' : 'Echt niet?', async () => {
        const r = await api<{ undone: boolean }>('DELETE', '/api/band/opheffen');
        if (!r.ok) { toast('Dat lukte niet.', 4000, 'shake'); closePane(box); return }
        if (r.j.undone) { toast('Teruggedraaid. De band blijft bestaan.', 6000, 'nod'); setTimeout(() => location.reload(), 600); return }
        toast('Het voorstel is van tafel.', 5000, 'nod');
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
