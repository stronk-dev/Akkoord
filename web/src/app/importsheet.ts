import { t as uiText, uiAttribute } from './i18n.ts';
// The import preview as chords over lyrics, with guessed chord placements
// marked, so they are fixed (drag, Uitlijnen) before the song is saved. Reads
// the draft text only; every fix goes through the draft textarea.

import { tokenize } from '../song/chord.ts';
import { placements } from '../song/review.ts';
import { sectionsOf } from '../song/realign.ts';
import { unsureChords } from '../song/spread.ts';
import { english } from '../song/syllable.ts';
import { esc } from './core.ts';
import { icon } from './icons.ts';
import { openAlign, type AlignHost } from './uitlijnen.ts';
import { verb } from './touch.ts';

/**
 * Chord-line rows whose placement is a guess: rows the review flags (chords
 * on spaces, several on one word, placed without word timing) and lines the
 * importer spread or re-measured itself (respace.ts doubt, by lyric text).
 */
export function doubtRows(body: string, guessed: string[] = []): Set<number> {
  const out = new Set<number>();
  // Without lyric timing every chord from a chart plus lyrics is an estimate; plain charts only get the real problems.
  const timed = /^line +times\s*:/im.test(body);
  try { for (const p of placements(body)) if (timed || p.severity === 'check') out.add(p.row) } catch { /* not a valid sheet yet */ }
  const lines = body.split('\n'), want = new Set(guessed.map(s => s.trim()));
  for (const s of sectionsOf(body)) for (const p of s.pairs) if (want.has((lines[p.row + 1] ?? '').trim())) out.add(p.row);
  return out;
}

/** A host for Uitlijnen on a plain textarea (the import draft). */
export function textareaHost(ta: HTMLTextAreaElement, guessed: () => string[]): AlignHost {
  return {
    text: () => ta.value,
    apply: next => { ta.value = next; ta.dispatchEvent(new Event('input')) },
    editable: () => !ta.readOnly && !ta.hidden,
    doubt: () => doubtRows(ta.value, guessed()),
  };
}

/** Draw the draft's sung lines; a click on a line opens Uitlijnen there. */
export function drawImportSheet(root: HTMLElement, host: AlignHost) {
  const body = host.text();
  const secs = sectionsOf(body).filter(s => s.pairs.length);
  root.hidden = !secs.length || !host.editable();
  if (root.hidden) { root.replaceChildren(); return }
  const doubt = host.doubt?.() ?? new Set<number>();
  const n = [...doubt].length;
  // On a guessed line, the chords most likely wrong get a "?" (spread.ts), as in Aanvullen; it goes once the chord is moved.
  const all = secs.flatMap(s => s.pairs);
  const marks = unsureChords(all, english(body.split('\n')));
  const q = new Map(all.map((p, i) => [p.row, doubt.has(p.row) ? marks[i] : []]));
  const nq = [...q.values()].reduce((a, m) => a + m.filter(Boolean).length, 0);
  const how = `${verb('click')} ${uiText('uiLiedjes.opEenRegelOmDe')}`;
  root.innerHTML = `<div class="row"><b>${uiText('uiLiedjes.akkoordenOpDeTekst')}</b><span class="small">${n ? `${n} ${n === 1 ? 'regel is' : uiText('uiLiedjes.regelsZijn')} geschat (gestreept)${nq ? `${uiText('uiLiedjes.kijkVooralNaar')} ${nq === 1 ? uiText('uiLiedjes.hetAkkoord') : `de ${nq} akkoorden`} ${uiText('uiLiedjes.metEenVraagteken')}` : ''}. ${how}` : how}</span></div>` +
    secs.map(s => `<div class="imSec">${s.name ? `<span class="small">${esc(s.name)}</span>` : ''}${s.pairs.map(p => {
      let c = '', at = 0;
      const mq = q.get(p.row) ?? [];
      tokenize(p.chords).forEach((t, k) => { c += esc(p.chords.slice(at, t.col)) + (mq[k] ? `<b class="q" title="${uiAttribute('uiLiedjes.onzekerControleerDitAkkoord')}">${esc(t.text)}</b>` : `<b>${esc(t.text)}</b>`); at = t.col + t.text.length });
      return `<button type="button" class="imPair${doubt.has(p.row) ? ' doubt' : ''}" data-row="${p.row}"${doubt.has(p.row) ? ` data-tip="${uiAttribute('uiLiedjes.geschattePlaatsControleerDezeAkkoorden')}"` : ''}>${c}\n${esc(p.lyric)}</button>`;
    }).join('')}</div>`).join('') +
    `<div class="row"><button type="button" class="sm" data-align>${icon('align')} ${uiText('uiLiedjes.uitlijnen')}</button>${n ? `<button type="button" class="sm" data-first>${icon('warn')} ${uiText('uiLiedjes.eersteGeschatteRegel')}</button>` : ''}</div>`;
  root.onclick = e => {
    const t = e.target as HTMLElement;
    const p = t.closest<HTMLElement>('[data-row]');
    if (p) { openAlign(host, +p.dataset.row!); return }
    if (t.closest('[data-align]')) openAlign(host, secs[0].pairs[0].row);
    if (t.closest('[data-first]')) openAlign(host, Math.min(...doubt));
  };
}

export const IMPORT_SHEET_CSS = `
#imSheet{display:grid;gap:6px;max-height:40dvh;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:8px 10px;background:var(--card)}
#imSheet .imSec{display:grid;gap:1px}
#imSheet .imPair{display:block;text-align:left;white-space:pre;font:13px/1.3 ui-monospace,Menlo,Consolas,"Courier New",monospace;min-height:0;padding:3px 6px;border-color:transparent;background:transparent;overflow:hidden}
#imSheet .imPair:hover{border-color:var(--line);background:var(--bg)}
#imSheet .imPair b{color:var(--accent-text)}
#imSheet .imPair b.q{position:relative;text-decoration:underline dashed #b07d00;text-underline-offset:2px}
#imSheet .imPair b.q::after{content:"?";position:absolute;top:-.45em;right:-.55em;font:700 10px/1 system-ui,sans-serif;color:#8a6200;background:#f5b40040;border-radius:6px;padding:1px 2px}
#imSheet .imPair.doubt{background:repeating-linear-gradient(135deg,#f5b40014 0 6px,transparent 6px 12px);box-shadow:inset 3px 0 0 #f5b400}
`;
