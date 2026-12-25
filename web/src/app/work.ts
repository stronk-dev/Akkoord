import { t as uiText } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// What the server does with a recording, photo or video, in words a
// musician understands (DESIGN §9, "Verwerking"): the step, its state, a
// rounded estimate and a failure's reason. Never where a step runs or how
// many others wait. Pure: no DOM, tested in work.test.ts.

export interface Work {
  id: number; kind: string; state: 'queued' | 'running' | 'done' | 'failed'; progress: number;
  reason?: string; eta_s?: number; held?: boolean; result?: number; chapter?: string;
}

/** The step's name and a one-line explanation (the tooltip). */
export function stepOf(kind: string, media?: 'photo' | 'video' | ''): { name: string; tip: string } {
  switch (kind) {
    case 'probe': return { name: uiText('uiLiedjes.gegevensLezen'), tip: uiText('uiLiedjes.lengteFormaatEnKanalenVan') };
    case 'peaks': return { name: uiText('copy.waveform'), tip: uiText('uiLiedjes.hetPlaatjeVanHetGeluid') };
    case 'rlow': return { name:uiText('uiLiedjes.zuinigeLuisterkopie'), tip:uiText('uiLiedjes.eenKleinereVersieVoorOnderweg') };
    case 'proxy': return { name: uiText('copy.listening'), tip: uiText('uiLiedjes.eenLichtereVersieOmSnel') };
    case 'short': return { name: uiText('uiLiedjes.ingekorteVersie'), tip: uiText('uiLiedjes.deOpnameZonderDeStukken') };
    case 'chapter': return { name: uiText('uiLiedjes.hoofdstukDownload'), tip: uiText('uiLiedjes.eenNummerAlsLosBestand') };
    case 'publish': return { name: uiText('uiLiedjes.takesMaken'), tip: uiText('uiLiedjes.vanElkGekozenNummerEen') };
    case 'parts': return { name: musicText('music.stems'), tip: uiText('uiLiedjes.deOpnameGesplitstInZang') };
    case 'align': return { name: uiText('guess.timing'), tip: uiText('uiLiedjes.schattenWanneerDeRegelsVan') };
    case 'align-vocal': return { name: uiText('uiLiedjes.timingvoorstelMetZang'), tip: uiText('uiLiedjes.deTimingVerderVerfijnenMet') };
    case 'mclean': return { name: uiText('uiLiedjes.locatieWeghalen'), tip: uiText('uiLiedjes.dePlekWaarHetGemaakt') };
    case 'mprep': return media === 'video'
      ? { name: uiText('uiLiedjes.videoKlaarmaken'), tip: uiText('uiLiedjes.lengteMetenEnEenStilstaand') }
      : { name: uiText('uiLiedjes.fotoKlaarmaken'), tip: uiText('uiLiedjes.deFotoOmzettenZodatElke') };
    case 'mstream': return { name: uiText('uiLiedjes.videokopie'), tip: uiText('uiLiedjes.eenKopieDieOpElke') };
  }
  return { name: kind, tip: '' };
}

/** A failure's reason in plain Dutch. */
export function reasonNL(reason?: string): string {
  switch (reason) {
    case 'decode': case 'input': return uiText('uiLiedjes.hetBestandKonNietGelezen');
    case 'encode': case 'gpu': return uiText('uiLiedjes.deKopieKonNietGemaakt');
    case 'timeout': return uiText('journeyAdmin.workerTimeout');
    case 'cancelled': return uiText('uiLiedjes.gestoptDoorDeBeheerder');
    case 'disk': return uiText('uiBeheer.teWeinigOpslag');
  }
  return uiText('uiLiedjes.erGingIetsMis');
}

/** "± 5 min", "± 1 uur"; '' without an estimate. */
export function etaNL(s?: number): string {
  if (!s || s <= 0) return '';
  if (s < 3600) return `± ${Math.max(1, Math.round(s / 60))} min`;
  const h = Math.round(s / 3600);
  return `± ${h} uur`;
}

/** The state of one step: "Bezig 40 % · nog ± 2 min", "Wacht · klaar over ± 5 min", "Mislukt: …", "Klaar". */
export function stateNL(j: Work): string {
  const eta = etaNL(j.eta_s);
  switch (j.state) {
    case 'running': return `${uiText('uiOpnames.bezig')} ${Math.floor(j.progress * 100)} %${eta ? ` ${uiText('uiLiedjes.nog')} ${eta}` : ''}`;
    case 'queued': return j.held ? uiText('uiLiedjes.wachtTotDeVerwerkingWeer') : `${uiText('uiAgenda.wacht')}${eta ? ` ${uiText('uiLiedjes.klaarOver')} ${eta}` : ''}`;
    case 'failed': return `${uiText('uiLiedjes.mislukt2')} ${reasonNL(j.reason)}`;
  }
  return uiText('uiOpnames.klaar');
}

/** One timing pass may span a whole set of chapters. Keep one line per
 * pass and state instead of repeating indistinguishable chapter rows. */
export function processingRows(js: Work[]): { step: Work; count: number }[] {
  const rows: { step: Work; count: number }[] = [];
  for (const step of js) {
    const timing = step.kind === 'align' || step.kind === 'align-vocal';
    const match = timing && rows.find(({ step: x }) => x.kind === step.kind && x.state === step.state &&
      x.held === step.held && x.reason === step.reason && x.progress === step.progress && x.eta_s === step.eta_s);
    if (match) match.count++;
    else rows.push({ step, count: 1 });
  }
  return rows;
}

/** The disclosure's summary: "2 bezig, 1 mislukt", or "klaar". */
export function summaryNL(js: Work[]): string {
  const busy = js.filter(j => j.state === 'queued' || j.state === 'running').length;
  const bad = js.filter(j => j.state === 'failed').length;
  const parts = [busy ? `${busy} ${uiText('copy.busy')}` : '', bad ? `${bad} ${uiText('copy.failed')}` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : 'klaar';
}

/** Sporen has its own visibility and retry policy. A deferred request or
 * an unavailable separator is not a running task. */
export function partsStep(s?: { state: 'deferred' | 'queued' | 'running' | 'failed' | 'ready'; available: boolean; progress: number; retry: boolean; reason?: string }): (Work & { retry: boolean }) | undefined {
  if (!s || s.state === 'deferred' || s.reason === 'plan' || (!s.available && s.state === 'queued')) return;
  return { kind: 'parts', id: 0, state: s.state === 'ready' ? 'done' : s.state,
    progress: s.progress, retry: s.state === 'failed' && s.retry };
}

/** Steps a recording's uploader and helpers may start again here. */
export const RETRY_KINDS = ['probe', 'peaks', 'proxy', 'rlow', 'short'];
