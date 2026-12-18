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
  state:'running'|'failed'|'done'|'idle';
  head:string;         // one line: state, step, phase
  pct?:number;         // a bar, only when the total is known
  detail:string[];     // measured facts, then the estimate
  network?:boolean;    // offer the connection test
}

// now in seconds.
export function line(d:DatasetStatus, now:number):Line {
  const p = d.progress;
  if (d.running && p) {
    const phase = PHASES[p.phase] ?? p.phase;
    const head = `Bezig · stap ${p.step} van ${p.steps} · ${phase}${p.table ? ' (tabel ' + p.table + ')' : ''}`;
    const detail:string[] = [];
    let pct:number|undefined;
    const done = p.done ?? 0, total = p.total ?? 0;
    if (total > 0) pct = Math.min(100, Math.floor(done*100/total));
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
    const at = d.failed ? ' · ' + day(d.failed) : '';
    const phase = d.progress?.phase ? ' · tijdens ' + (PHASES[d.progress.phase] ?? d.progress.phase) : '';
    return {state:'failed', head:`Mislukt${at}${phase}`, detail:[d.error], network:NETWORK.has(d.cause ?? '')};
  }
  if (d.last) return {state:'done', head:'Bijgewerkt ' + day(d.last), detail:[]};
  return {state:'idle', head:'Nog niet bijgewerkt', detail:[]};
}

// A short note for Server inrichten: phase and percentage, no estimate.
export function short(d:DatasetStatus):string {
  const p = d.progress;
  if (!d.running || !p) return '';
  const pct = p.total ? ' · ' + Math.min(100, Math.floor((p.done ?? 0)*100/p.total)) + ' %' : '';
  return `${PHASES[p.phase] ?? p.phase} (stap ${p.step} van ${p.steps})${pct}`;
}
