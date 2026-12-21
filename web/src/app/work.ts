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
    case 'probe': return { name: 'Gegevens lezen', tip: 'Lengte, formaat en kanalen van het geüploade bestand meten' };
    case 'peaks': return { name: 'Golfvorm', tip: 'Het plaatje van het geluid, om in te zoomen en precies te knippen' };
    case 'rlow': return { name:'Zuinige luisterkopie', tip:'Een kleinere versie voor onderweg (Opus, 48 kbit/s).' };
    case 'proxy': return { name: 'Luisterkopie', tip: 'Een lichtere versie om snel te luisteren, ook onderweg. Het origineel blijft bewaard.' };
    case 'short': return { name: 'Ingekorte versie', tip: 'De opname zonder de stukken die je overslaat, voor de band' };
    case 'chapter': return { name: 'Hoofdstuk-download', tip: 'Eén nummer als los bestand om te downloaden' };
    case 'publish': return { name: 'Takes maken', tip: 'Van elk gekozen nummer een losse take voor de band' };
    case 'parts': return { name: musicText('music.stems'), tip: 'De opname gesplitst in zang, bas, drums en de rest' };
    case 'align': return { name: 'Timingvoorstel', tip: 'Schatten wanneer de regels van het liedje beginnen' };
    case 'align-vocal': return { name: 'Timingvoorstel met zang', tip: 'De timing verder verfijnen met de losse zangpartij' };
    case 'mclean': return { name: 'Locatie weghalen', tip: 'De plek waar het gemaakt is uit het bestand halen, voordat er iets anders mee gebeurt' };
    case 'mprep': return media === 'video'
      ? { name: 'Video klaarmaken', tip: 'Lengte meten en een stilstaand beeld kiezen' }
      : { name: 'Foto klaarmaken', tip: 'De foto omzetten zodat elke browser hem kan tonen' };
    case 'mstream': return { name: 'Videokopie', tip: 'Een kopie die op elke telefoon en browser afspeelt. Het origineel blijft bewaard.' };
  }
  return { name: kind, tip: '' };
}

/** A failure's reason in plain Dutch. */
export function reasonNL(reason?: string): string {
  switch (reason) {
    case 'decode': case 'input': return 'het bestand kon niet gelezen worden';
    case 'encode': case 'gpu': return 'de kopie kon niet gemaakt worden';
    case 'timeout': return 'duurde te lang';
    case 'cancelled': return 'gestopt door de beheerder';
    case 'disk': return 'te weinig opslagruimte';
  }
  return 'er ging iets mis';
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
    case 'running': return `Bezig ${Math.floor(j.progress * 100)} %${eta ? ` · nog ${eta}` : ''}`;
    case 'queued': return j.held ? 'Wacht tot de verwerking weer beschikbaar is' : `Wacht${eta ? ` · klaar over ${eta}` : ''}`;
    case 'failed': return `Mislukt: ${reasonNL(j.reason)}`;
  }
  return 'Klaar';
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
  const parts = [busy ? `${busy} bezig` : '', bad ? `${bad} mislukt` : ''].filter(Boolean);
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
