// Aanvullen: the review of one proposal for the whole song (docs/AANVULLEN.md
// §5.2, A2). It takes the place of the text field in the editor while it is
// open: the song as a diff, every change inline (old struck through, new in the
// suggestion colour, a bar to check dashed with a "?"), with Overnemen and Laten
// per change and per section, filter chips per kind, Vorige and Volgende, and
// Alleen een deel. The sheet beside it shows the song as it would be saved.
// Saving (Alles overnemen in the Proberen bar), undo and a stale base belong
// to songs.ts; this module only keeps the choices.

import { esc } from './core.ts';
import { icon } from './icons.ts';
import { applyProposal, buildProposal, counts, proposalLabel, reviewOrder, taken, unsure, type Change, type Proposal, type Scope } from '../song/proposal.ts';
import { headRow, parseSong } from '../song/parse.ts';

export interface FillOptions {
  scope?: Scope;
  /** Source rows [from, to) selected in the editor when it opened: offered as a part. */
  selection?: [number, number] | null;
  /** Show the text as it would be saved now (the sheet and the read-only editor). */
  show(text: string): void;
}

export interface FillCtl {
  /** The text with the taken changes. */
  text(): string;
  /** The revision label ("Aangevuld: …"), empty when nothing is taken. */
  label(): string;
  scope(): Scope;
  /** The base changed on the server: say so, offer to start again on the newest version. */
  stale(retry: () => void): void;
  close(): void;
}

type Filter = 'all' | 'bars' | 'field' | 'check';
const LEVEL: Record<string, string> = { Zeker: 'Zeker', Waarschijnlijk: 'Waarschijnlijk', Nakijken: 'Nakijken' };
const CONTEXT = 2; // unchanged rows shown around a change
let open: FillCtl | null = null;

/** Close a proposal that is still open (another song, a reload of the text). */
export function closeFill() { open?.close() }

/** The editor toolbar button: icon, label, badge with what the proposal would offer. */
export function fillButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.id = 'edFill';
  b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-label', 'Aanvullen: ontbrekende akkoorden, maatstrepen, tekst of timing voorstellen');
  b.dataset.tip = 'Aanvullen: ontbrekende akkoorden, maatstrepen, tekst of timing voorstellen. Je ziet eerst het voorstel; niets wordt bewaard tot Alles overnemen.';
  b.innerHTML = `${icon('fill')}<span class="efl"> Aanvullen</span><span class="fbadge" id="edFillN" hidden></span>`;
  return b;
}

let badgeT = 0;
/** Count what the proposal would offer, a moment after the text settles. */
export function fillBadge(text: () => string, on: boolean) {
  clearTimeout(badgeT);
  const n = document.getElementById('edFillN');
  if (!n) return;
  if (!on) { n.hidden = true; return }
  badgeT = window.setTimeout(() => {
    let k = 0;
    try { k = buildProposal(text()).changes.length } catch { k = 0 }
    n.hidden = !k;
    n.textContent = String(k);
    document.getElementById('edFill')?.setAttribute('aria-label', `Aanvullen: ontbrekende akkoorden, maatstrepen, tekst of timing voorstellen${k ? ` (${k} voorstel${k > 1 ? 'len' : ''})` : ''}`);
  }, 500);
}

const levelChip = (c: { level: string }) =>
  `<span class="flv lv-${c.level}">${c.level === 'Nakijken' ? '<b class="fq" aria-hidden="true">?</b> ' : ''}${LEVEL[c.level] ?? c.level}</span>`;

/** A changed row: the bars to check get a dashed "?" mark on their "|". */
function newLine(c: Change, i: number, line: string): string {
  const cols = unsure(c).get(i);
  if (!cols?.size) return esc(line);
  let out = '';
  for (let k = 0; k < line.length; k++) out += cols.has(k) ? `<span class="fqb" title="Nakijken">${esc(line[k])}</span>` : esc(line[k]);
  return out;
}

/** Open the review in the editor pane. */
export function openFill(pane: HTMLElement, base: string, o: FillOptions): FillCtl {
  open?.close();
  let scope: Scope = o.scope ?? {};
  let p: Proposal = buildProposal(base, scope);
  let chosen = new Map<string, boolean>();
  let filter: Filter = 'all';
  let shown = new Set<number>(); // collapsed runs opened by the person
  let staleNote: { retry: () => void } | null = null;
  const song = parseSong(base);
  const secAt = new Map(song.sections.flatMap((s, i) => headRow.has(s) ? [[headRow.get(s)!, i] as [number, number]] : []));
  const rows = base.split('\n').map(l => l.replace(/\r$/, ''));
  // Context rows: a long field (Word times) is cut short, the sheet shows it all.
  const ctxRow = (i: number) => { const l = rows[i]; return esc(l.length > 56 && /^\s*[\p{L} ]+:/u.test(l) ? l.slice(0, 52) + ' …' : l) || ' ' };

  const root = document.createElement('div');
  root.id = 'fillPane';
  root.className = 'fillpane';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Voorstel');
  pane.querySelector('.edwrap')?.before(root);
  pane.classList.add('filling');
  document.getElementById('edFill')?.setAttribute('aria-pressed', 'true');

  const matches = (c: Change) => filter === 'all' || (filter === 'check' ? c.level === 'Nakijken' : c.kind === filter);
  const push = () => o.show(applyProposal(p, chosen));

  function scopeOptions(): string {
    const cur = scope.sections?.length === 1 ? `s${scope.sections[0]}` : scope.rows ? 'sel' : '';
    const opts = [`<option value="">Hele liedje</option>`];
    song.sections.forEach((s, i) => { if (s.name) opts.push(`<option value="s${i}"${cur === `s${i}` ? ' selected' : ''}>${esc(s.name)}</option>`) });
    const sel = o.selection ?? scope.rows;
    if (sel) opts.push(`<option value="sel"${cur === 'sel' ? ' selected' : ''}>Selectie (regel ${sel[0] + 1}${sel[1] - 1 > sel[0] ? `–${sel[1]}` : ''})</option>`);
    return opts.join('');
  }

  function plan(): string {
    const m = p.meter, used = p.used.join(' · ');
    const meter = p.changes.length || m.given ? ` Maatsoort ${m.given ? 'uit Time' : 'geschat'}: ${m.beats}/${m.unit}${m.given ? '' : ` (${m.conf >= 0.8 ? 'zeker' : m.conf >= 0.5 ? 'waarschijnlijk' : 'nakijken'})`}.` : '';
    const counted = p.source === 'count' && p.changes.some(c => c.kind === 'bars') ? ' Zonder tijden geteld: elke maat is nakijken.' : '';
    const later = p.later.length ? ` Niet in dit voorstel: ${esc(p.later.join(', '))}.` : '';
    return `Gebruikt: ${esc(used)}.${meter}${counted}${later}`;
  }

  function summary(): string {
    const n = counts(p), on = p.changes.filter(c => taken(c, chosen)).length;
    if (!n.all) return 'niets aan te vullen';
    return `${n.all} wijziging${n.all > 1 ? 'en' : ''} · ${on} overgenomen${n.check ? ` · ${n.check} nakijken` : ''}`;
  }

  function chip(f: Filter, label: string, n: number): string {
    return n || f === 'all' ? `<button class="sm${filter === f ? ' on' : ''}" data-ff="${f}" aria-pressed="${filter === f}">${label} <span class="small">${n}</span></button>` : '';
  }

  function block(c: Change): string {
    const on = taken(c, chosen), decided = chosen.has(c.id);
    const old = c.before.map(l => `<del>${esc(l.replace(/\r$/, ''))}</del>`).join('\n');
    const neu = c.after.map((l, i) => `<ins>${newLine(c, i, l.replace(/\r$/, ''))}</ins>`).join('\n');
    const what = c.kind === 'field' ? 'Veld' : 'Maatstrepen';
    return `<div class="fch ${on ? 'on' : 'off'}${decided ? ' decided' : ''}${matches(c) ? '' : ' dim'} lv-${c.level}" id="fc-${esc(c.id.replace(/:/g, '-'))}" data-id="${esc(c.id)}" tabindex="-1">` +
      `<div class="fbar">${levelChip(c)}<span class="fwhat">${what}${c.where ? ` · ${esc(c.where)}` : ''}</span><span class="fwhy small">${esc(c.why)}</span><span class="sp"></span>` +
      `<span class="seg" role="group" aria-label="${esc(what)}${c.where ? ' in ' + esc(c.where) : ''}"><button class="sm" data-take aria-pressed="${on}">${icon('check')} Overnemen</button><button class="sm" data-leave aria-pressed="${!on}">${icon('x')} Laten</button></span></div>` +
      (old ? `<pre class="fold" aria-label="Was">${old}</pre>` : '') + `<pre class="fnew" aria-label="Wordt">${neu}</pre></div>`;
  }

  function doc(): string {
    if (!p.changes.length) return `<p class="fnone">${icon('check')} Niets aan te vullen${scope.sections || scope.rows ? ' in dit deel' : ''}: elke akkoordregel heeft al maatstrepen, of er is geen akkoordregel zonder zang.</p>`;
    const at = new Map<number, Change[]>();
    for (const c of p.changes) at.set(c.from, [...(at.get(c.from) ?? []), c]);
    // Rows worth showing: headers, and a few rows around each change.
    const near = new Set<number>();
    for (const c of p.changes) for (let i = c.from - CONTEXT; i < c.to + CONTEXT; i++) near.add(i);
    const perSection = new Map<number, Change[]>();
    for (const c of p.changes) if (c.section >= 0) perSection.set(c.section, [...(perSection.get(c.section) ?? []), c]);
    let h = '', gap: number[] = [];
    const flush = () => {
      if (!gap.length) return;
      const key = gap[0];
      if (shown.has(key) || gap.length <= 2) h += gap.map(i => `<pre class="fctx">${ctxRow(i)}</pre>`).join('');
      else h += `<button class="fgap" data-gap="${key}">${icon('dots')} ${gap.length} regels zonder wijziging</button>`;
      gap = [];
    };
    for (let i = 0; i <= rows.length; i++) {
      for (const c of at.get(i) ?? []) { flush(); h += block(c) }
      const here = at.get(i)?.find(c => c.to > c.from);
      if (here) { i = here.to - 1; continue }
      if (i === rows.length) break;
      const sec = secAt.get(i);
      if (sec !== undefined) {
        flush();
        const mine = perSection.get(sec) ?? [];
        h += `<div class="fhdr"><pre class="fctx">${esc(rows[i])}</pre>${mine.length > 1 ? `<span class="seg" role="group" aria-label="Alles in ${esc(song.sections[sec]?.name ?? '')}"><button class="sm" data-sec-take="${sec}">Sectie overnemen</button><button class="sm" data-sec-leave="${sec}">Laten</button></span>` : ''}</div>`;
        continue;
      }
      if (near.has(i)) { flush(); h += `<pre class="fctx">${ctxRow(i)}</pre>` } else gap.push(i);
    }
    flush();
    return h;
  }

  function keptList(): string {
    const k = p.kept.filter(x => x.level !== 'Zeker');
    if (!k.length) return '';
    return `<details class="fkept"><summary>Laten staan (${k.length})</summary><ul>${k.map(x => `<li>${esc(x.where || 'Regel ' + (x.row + 1))} · regel ${x.row + 1}: ${esc(x.why)}</li>`).join('')}</ul></details>`;
  }

  function draw() {
    const n = counts(p);
    root.innerHTML =
      `<div class="fhd"><div class="fttl">${icon('fill')}<b>Voorstel</b><span class="small" id="fSum">${summary()}</span><span class="sp"></span>` +
      `<label class="fscope"><span class="small">Deel</span><select id="fScope" aria-label="Alleen een deel">${scopeOptions()}</select></label></div>` +
      (staleNote ? `<div class="banner fstale" role="alert">${icon('warn')} Iemand anders heeft dit liedje intussen aangepast. Er is niets bewaard. <button class="sm pri" data-retry>Opnieuw op de nieuwste versie</button></div>` : '') +
      `<p class="small fplan">${plan()}</p>` +
      (n.all ? `<div class="fnav"><span class="fchips" role="group" aria-label="Soort wijziging">${chip('all', 'Alles', n.all)}${chip('bars', 'Maatstrepen', n.bars)}${chip('field', 'Velden', n.field)}${chip('check', 'Nakijken', n.check)}</span><span class="sp"></span>` +
        `<button class="sm fstep" data-nav="-1" aria-label="Vorige wijziging" data-tip="Vorige wijziging (K)">${icon('up')}</button><button class="sm fstep" data-nav="1" aria-label="Volgende wijziging" data-tip="Volgende wijziging, eerst wat je moet nakijken (J)">${icon('down')}</button></div>` : '') +
      `</div><div class="fdoc">${doc()}</div>${keptList()}`;
  }

  function decide(ids: string[], v: boolean) {
    for (const id of ids) chosen.set(id, v);
    draw(); push();
  }

  let cursor = -1;
  function step(d: number) {
    const list = p.changes.filter(matches);
    if (!list.length) return;
    // Undecided first (Nakijken before the rest); when all are decided, walk them all.
    const open = reviewOrder(p, chosen).filter(matches);
    const seq = open.length ? open : list;
    cursor = cursor < 0 ? (d > 0 ? 0 : seq.length - 1) : (((cursor + d) % seq.length) + seq.length) % seq.length;
    const c = seq[cursor];
    const el = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(c.id)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    el?.querySelector<HTMLElement>(taken(c, chosen) ? '[data-take]' : '[data-leave]')?.focus({ preventScroll: true });
  }

  root.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const ch = t.closest<HTMLElement>('[data-id]');
    if (t.closest('[data-take]') && ch) { decide([ch.dataset.id!], true); root.querySelector<HTMLElement>(`[data-id="${CSS.escape(ch.dataset.id!)}"] [data-take]`)?.focus({ preventScroll: true }); return }
    if (t.closest('[data-leave]') && ch) { decide([ch.dataset.id!], false); root.querySelector<HTMLElement>(`[data-id="${CSS.escape(ch.dataset.id!)}"] [data-leave]`)?.focus({ preventScroll: true }); return }
    const st = t.closest<HTMLElement>('[data-sec-take],[data-sec-leave]');
    if (st) {
      const sec = +(st.dataset.secTake ?? st.dataset.secLeave!);
      decide(p.changes.filter(c => c.section === sec).map(c => c.id), st.dataset.secTake !== undefined);
      return;
    }
    const f = t.closest<HTMLElement>('[data-ff]');
    if (f) { filter = f.dataset.ff as Filter; cursor = -1; draw(); return }
    const nv = t.closest<HTMLElement>('[data-nav]');
    if (nv) { step(+nv.dataset.nav!); return }
    const g = t.closest<HTMLElement>('[data-gap]');
    if (g) { shown.add(+g.dataset.gap!); draw(); return }
    if (t.closest('[data-retry]') && staleNote) { const r = staleNote.retry; staleNote = null; r() }
  });
  root.addEventListener('change', e => {
    const s = e.target as HTMLSelectElement;
    if (s.id !== 'fScope') return;
    const v = s.value;
    scope = v.startsWith('s') ? { sections: [+v.slice(1)] } : v === 'sel' && (o.selection ?? scope.rows) ? { rows: (o.selection ?? scope.rows)! } : {};
    p = buildProposal(base, scope);
    chosen = new Map(); shown = new Set(); cursor = -1; filter = 'all';
    draw(); push();
    document.getElementById('fScope')?.focus();
  });
  // J/K and the arrow keys step through the changes at a keyboard.
  root.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches('select,input,textarea')) return;
    const d = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
    if (d) { e.preventDefault(); step(d) }
  });

  draw(); push();
  const ctl: FillCtl = {
    text: () => applyProposal(p, chosen),
    label: () => proposalLabel(p, chosen),
    scope: () => scope,
    stale(retry) { staleNote = { retry }; draw(); root.querySelector<HTMLElement>('[data-retry]')?.focus() },
    close() {
      if (open !== ctl) return;
      open = null;
      root.remove();
      pane.classList.remove('filling');
      document.getElementById('edFill')?.setAttribute('aria-pressed', 'false');
    },
  };
  open = ctl;
  return ctl;
}
