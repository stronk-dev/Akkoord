// Words for a catalogue dataset's build: which step, how far, since when and
// why it stopped. Pure, so every state is unit tested. Only measured numbers
// are shown; an estimate only where bytes move at a measured rate.

export interface Progress {
  phase:string; step:number; steps:number; done?:number; total?:number; rows?:number; table?:string;
  rate?:number; started:number; phase_started:number; moved:number;
}
export interface DatasetStatus {
  id:string; download:number; disk:number; rows:number; last:number; running:boolean;
  error?:string; cause?:string; host?:string; failed?:number; need?:number; progress?:Progress;
  attempts?:number; next?:number;
}
export const PHASES:Record<string,string> = {
  resolve:'release controleren', verify:'download controleren', download:'downloaden', import:'importeren',
  merge:'samenvoegen', index:'indexeren', install:'installeren',
};
// Causes about reaching a host: the connection test can tell more.
export const NETWORK = new Set(['dns', 'blocked', 'tls']);

const nl = (n:number, digits = 1) => n.toLocaleString('nl-NL', {maximumFractionDigits: digits});
export function size(n:number) {
  if (!n) return '0 B';
  const [k, u] = n >= 1e9 ? [1e9, 'GB'] : n >= 1e6 ? [1e6, 'MB'] : [1e3, 'kB'];
  return nl(n/k) + ' ' + u;
}
export function span(s:number) {
  s = Math.max(0, Math.round(s));
  if (s < 60) return 'minder dan 1 min';
  const h = Math.floor(s/3600), m = Math.round((s % 3600)/60);
  return h ? `${h} u${m ? ' ' + m + ' min' : ''}` : `${m} min`;
}
const clock = (t:number) => new Date(t*1000).toLocaleTimeString('nl-NL', {hour:'2-digit', minute:'2-digit'});
const day = (t:number) => new Date(t*1000).toLocaleString('nl-NL', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
const rows = (n:number) => n >= 1e6 ? nl(n/1e6) + ' mln. regels' : n.toLocaleString('nl-NL') + ' regels';

export interface Line {
  state:'running'|'interrupted'|'failed'|'done'|'idle';
  head:string;         // one line in words: Bezig, Onderbroken, Mislukt, Klaar
  pct?:number;         // a bar, only when the total is known
  detail:string[];     // measured facts, then the estimate
  network?:boolean;    // offer the connection test
  retry?:boolean;      // offer Opnieuw proberen
}

// What a dataset's rows are, in words.
const ITEMS:Record<string,string> = {musicbrainz:'opnames', chordonomicon:'akkoordenschema’s', choco:'akkoordenschema’s'};
const count = (id:string, n:number) => (n >= 1e6 ? nl(n/1e6) + ' mln.' : n.toLocaleString('nl-NL')) + ' ' + (ITEMS[id] ?? 'items');
const sameDay = (a:number, b:number) => new Date(a*1000).toDateString() === new Date(b*1000).toDateString();
// When the next automatic attempt starts: '' within the minute.
export function when(next:number, now:number) {
  if (next <= now + 60) return '';
  return sameDay(next, now) ? 'om ' + clock(next) : 'op ' + day(next);
}

// now in seconds.
export function line(d:DatasetStatus, now:number):Line {
  const p = d.progress;
  if (d.running && p) {
    const phase = PHASES[p.phase] ?? p.phase;
    const detail:string[] = [];
    let pct:number|undefined;
    const done = p.done ?? 0, total = p.total ?? 0;
    if (total > 0) pct = Math.min(100, Math.floor(done*100/total));
    const head = `Bezig: ${phase}${pct != null ? ' ' + pct + ' %' : ''} · stap ${p.step} van ${p.steps}${p.table ? ' (tabel ' + p.table + ')' : ''}`;
    if (p.phase === 'download' && total) detail.push(`${size(done)} van ${size(total)}${p.rate ? ' · ' + size(p.rate) + '/s' : ''}`);
    else if (p.phase === 'import' && total) detail.push(`${pct} % van het archief gelezen`);
    else if (p.phase === 'verify' && total) detail.push(`${size(done)} van ${size(total)} gecontroleerd`);
    if (p.rows) detail.push(rows(p.rows));
    // Estimate only for streaming steps, after two minutes of measurement.
    if (['download', 'import', 'verify'].includes(p.phase) && p.rate && total > done && now - p.phase_started >= 120)
      detail.push('nog ca. ' + span((total - done)/p.rate));
    // Database steps: the size of the files they write is the progress.
    if (p.phase === 'merge' || p.phase === 'index') detail.push(`laatste stappen in de database · ${size(done)} geschreven · sinds ${clock(p.phase_started)}`);
    const quiet = now - p.moved;
    if (p.phase !== 'install' && quiet >= 120) detail.push(`geen nieuwe bytes sinds ${span(quiet)}`);
    detail.push(`gestart ${clock(p.started)} · bezig sinds ${span(now - p.started)}`);
    return {state:'running', head, pct, detail};
  }
  if (d.running) return {state:'running', head:'Bezig…', detail:[]};
  if (d.error) {
    const phase = d.progress?.phase ? 'tijdens ' + (PHASES[d.progress.phase] ?? d.progress.phase) : '';
    const at = d.failed ? day(d.failed) : '';
    if (d.cause === 'interrupted') {
      const at2 = d.next ? when(d.next, now) : '';
      const head = at2 ? `Onderbroken, gaat verder ${at2}` : 'Onderbroken, gaat zo verder';
      return {state:'interrupted', head, detail:[d.error, [phase, at].filter(Boolean).join(' · ')].filter(Boolean), retry:true};
    }
    const facts = [phase, at, d.next ? 'volgende poging ' + (when(d.next, now) || 'binnen een minuut') : ''].filter(Boolean);
    return {state:'failed', head:'Mislukt: ' + d.error, detail:facts.length ? [facts.join(' · ')] : [], network:NETWORK.has(d.cause ?? ''), retry:true};
  }
  if (d.last) return {state:'done', head:`Klaar · ${count(d.id, d.rows)}`, detail:['bijgewerkt ' + day(d.last)]};
  return {state:'idle', head:'Nog niet gebouwd', detail:[]};
}

// A short note for Server inrichten: phase and percentage, no estimate.
export function short(d:DatasetStatus):string {
  const p = d.progress;
  if (!d.running || !p) return '';
  const pct = p.total ? ' · ' + Math.min(100, Math.floor((p.done ?? 0)*100/p.total)) + ' %' : '';
  return `${PHASES[p.phase] ?? p.phase} (stap ${p.step} van ${p.steps})${pct}`;
}

// What a catalogue move still waits for on its target, in words: the
// first enabled dataset that is not built ('' when all are).
export function moveWait(ds:DatasetStatus[], enabled:(id:string)=>boolean, now:number):string {
  for (const d of ds) {
    if (!enabled(d.id)) continue;
    const p = d.progress;
    if (d.running && p) {
      const pct = p.total ? ' ' + Math.min(100, Math.floor((p.done ?? 0)*100/p.total)) + ' %' : '';
      return (PHASES[p.phase] ?? p.phase) + pct;
    }
    if (d.running) return 'bezig';
    if (d.error) {
      const at = d.next ? when(d.next, now) : '';
      return d.cause === 'interrupted' ? 'onderbroken, gaat ' + (at ? 'verder ' + at : 'zo verder') : 'mislukt, volgende poging ' + (at || 'binnen een minuut');
    }
    if (!d.rows || !d.last) return 'nog niet begonnen';
  }
  return '';
}
