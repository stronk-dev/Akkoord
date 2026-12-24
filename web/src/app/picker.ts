import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Chord library UI pieces, shared by the song inspector and the Grepen view:
// grip grid (families), detail (big diagram, notes, embellishments) and the fret editor.

import { NOTES, QUAL, IVN, ivName, rootOf, sufOf } from '../music/theory.ts';
import { tuningOf, blankGrip, stringNames, instById, instOf } from '../music/instrument.ts';
import { grips, slashGrips, chartGrip, norm, FAM } from '../music/grips.ts';
import { dia } from '../music/diagram.ts';
import { embell, nameSet, pcsOf } from '../music/embellish.ts';
import { esc, look, settings, setSetting, toast } from './core.ts';
import { icon } from './icons.ts';
import type { Grip } from '../song/resolve.ts';
import { ORN_MAX, ornTitle } from '../song/versiering.ts';

export const cpGrip = (g: Grip): Grip => ({ n: g.n, b: g.b, f: g.f.slice(), g: g.g.slice(), ...(g.s ? { s: g.s } : {}), ...(g.i ? { i: g.i } : {}) });
export const sameShape = (a: Grip | null | undefined, b: Grip | null | undefined) => !!a && !!b && a.f.join() === b.f.join() && a.b === b.b && (a.i || '') === (b.i || '');

export interface LibItem { fam: string; grp: string; cap: string; c: Grip }

/** Root + quality chips (Grepen view). */
export function chooserHtml(root: number, q: string): string {
  return `<div class="chips" data-roots>${NOTES.map((n: string, i: number) => `<button data-r="${i}" class="${i === root ? 'on' : ''}" aria-pressed="${i === root}">${n}</button>`).join('')}</div>
  <div class="quals">${[...new Set(QUAL.map((x: any) => x[3]))].map(cat => `<div class="qcat"><span class="small">${cat}</span>${QUAL.filter((x: any) => x[3] === cat).map((x: any) =>
    `<button data-q="${esc(x[0])}" class="${x[0] === q ? 'on' : ''}" aria-pressed="${x[0] === q}">${esc(NOTES[root] + x[1])}</button>`).join('')}</div>`).join('')}` +
    // A searched name outside the table (Cm7add4) gets its own chip.
    (QUAL.some((x: any) => x[0] === q) ? '' : `<div class="qcat"><span class="small">${uiText('landing.pinWanted')}</span><button data-q="${esc(q)}" class="on" aria-pressed="true">${esc(NOTES[root] + q)}</button></div>`) + `</div>`;
}

/** Grip grid with family tabs. Returns the items; clicks come back via data-i / data-fm. */
export function gridHtml(items: LibItem[], fam: string, selected: Grip | null, rename?: string): string {
  const fams = ['Alle', ...new Set(items.map(x => x.fam))];
  if (!fams.includes(fam)) fam = 'Alle';
  let h = `<div class="chips fams">${fams.map(f => `<button data-fm="${esc(f)}" class="${f === fam ? 'on' : ''}" aria-pressed="${f === fam}" title="${esc(f === 'Alle' ? uiText('uiShell.alleGrepen') : (FAM as any)[f][1])}">${esc(f === 'Alle' ? uiText('songs.all') : (FAM as any)[f][0])} <span class="small">${f === 'Alle' ? items.length : items.filter(x => x.fam === f).length}</span></button>`).join('')}</div>`;
  if (fam !== 'Alle') h += `<p class="small">${esc((FAM as any)[fam][1])}</p>`;
  let last = '';
  items.forEach((x, i) => {
    if (fam !== 'Alle' && x.fam !== fam) return;
    if (x.grp !== last) { h += (last ? '</div>' : '') + `<div class="grp">${esc(x.grp)}</div><div class="hs">`; last = x.grp }
    const c = rename ? { ...x.c, n: rename } : x.c;
    const simple = x.c.dropped?.length ? `${uiText('uiShell.vereenvoudigdZonder')} ${new Intl.ListFormat(locale(), { type: 'conjunction' }).format(x.c.dropped)}` : '';
    h += `<button class="gb${sameShape(x.c, selected) ? ' cur' : ''}" data-i="${i}"${simple ? ` title="${esc(simple)}"` : ''} aria-label="${esc(c.n)}, ${esc(x.grp)}, ${esc(simple || x.cap)}">${dia(c, { ...look(), title: false })}<span class="cap">${esc(x.cap)}</span></button>`;
  });
  return h + (last ? '</div>' : '');
}

/** The library for a chord; with a slash bass, the shapes with that note lowest come first (guitar). */
export function library(root: number, q: string, bass?: number): LibItem[] {
  const slash = bass === undefined ? [] : slashGrips(root, q, bass), chart = chartGrip(root, q);
  const rest = grips(root, q).filter((x: any) => !chart || x.c.f.join() !== chart.c.f.join());
  return [...slash, ...(chart ? [chart] : []), ...rest].map((x: any) => ({ fam: x.fam, grp: x.grp, cap: x.cap, c: x.c }));
}

function notesHtml(c: Grip): string {
  const rt = rootOf(c.n), q = sufOf(c.n), TUN = tuningOf(c).tun, N = c.f.length, sn = stringNames(instById(c.i).midi);
  let h = '';
  for (let s = 0; s < N; s++) {
    if (c.f[s] < 0) continue;
    const pc = (TUN[s] + c.f[s]) % 12, iv = rt !== null ? ivName(q, (pc - rt + 12) % 12) : '';
    h += `<span title="${NOTES[pc]}${iv ? ' = ' + esc((IVN as any)[iv] || iv) : ''} · ${uiText('adminMsg.string', {n:N-s,note:esc(sn[s])})}"><b>${NOTES[pc]}</b><i>${iv ? esc(iv) : '&nbsp;'}</i></span>`;
  }
  return h;
}

/**
 * How the Versieringen list behaves. In the library (Grepen) a tick only
 * previews a versiering on the big diagram. In a song (`song`) a tick marks
 * it on this chord in the song (at most ORN_MAX): it is written in the song's
 * text (DESIGN §4) and drawn as a blue h/p mark wherever the chord's diagram
 * shows. The song list is always open beside the diagram and never changes
 * the grip: replacing the grip is the panel's own Bibliotheek or Zelf aanpassen.
 */
export interface DetailOpts {
  song?: {
    /** Keys ("s/f") of the versieringen this song suggests for the chord. */
    saved: () => Set<string>;
    /** Suggested notes ("B3") that do not fit the grip shown. */
    stale: () => string[];
    /** '' when this member may change the band's text, else why not (Dutch). */
    lock: () => string;
    toggle: (n: { s: number; f: number }) => void;
  };
  /** The labelled action of a library row ("Openen als eigen greep"); a song panel has none. */
  open?: { label: string; hint: string };
}

// The list stays open across redraws once a member opened it.
let ornOpen = false;

/**
 * Detail: big diagram, notes and embellishments for one grip.
 * onOpen(grip) is called with the embellished grip when a row's action is used.
 */
export class Detail {
  el: HTMLElement; g: Grip; emb: any[] = []; pin = new Set<number>(); hov = -1; all = false;
  onOpen: (g: Grip) => void; o: DetailOpts;
  constructor(el: HTMLElement, g: Grip, onOpen: (g: Grip) => void, o: DetailOpts = {}) {
    this.el = el; this.g = g; this.onOpen = onOpen; this.o = o;
    el.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      const u = t.closest<HTMLElement>('[data-ou]');
      if (u) {
        const o = this.emb[+u.dataset.ou!], c = cpGrip(this.g);
        c.f[o.s] = o.f; c.g[o.s] = o.g;
        c.n = nameSet(rootOf(this.g.n), pcsOf(c.f)) || `${this.g.n}(add${String(o.iv).replace(/^b(?=\d)|^#/, '')})`;
        norm(c); this.onOpen(c); return;
      }
      const rm = t.closest<HTMLElement>('[data-ornrm]');
      if (rm && this.o.song) { const [s, f] = rm.dataset.ornrm!.split('/').map(Number); this.o.song.toggle({ s, f }); return }
      const p = t.closest<HTMLElement>('[data-o]');
      if (p) {
        const i = +p.dataset.o!;
        if (this.inSong()) {
          const why = this.o.song!.lock();
          if (why) { toast(why, 5000); return }
          if (!this.on(i) && this.count() >= ORN_MAX) { toast(uiText('adminMsg.ornaments', {n:ORN_MAX}), 5000); return }
          this.o.song!.toggle({ s: this.emb[i].s, f: this.emb[i].f }); return;
        }
        this.pin.has(i) ? this.pin.delete(i) : this.pin.add(i);
        this.draw(); this.el.querySelector<HTMLElement>(`[data-o="${i}"]`)?.focus({ preventScroll: true }); return;
      }
      if (t.closest('[data-ornall]')) { this.all = !this.all; this.draw() }
    });
    el.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.matches?.('details.orn')) ornOpen = d.open }, true);
    el.addEventListener('focusin', e => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-o]');
      this.hov = row ? +row.dataset.o! : -1; this.drawDia();
    });
    const clear = () => { if (this.hov >= 0) { this.hov = -1; this.drawDia() } };
    el.addEventListener('focusout', clear); el.addEventListener('pointerleave', clear);
    el.addEventListener('pointerover', e => {
      if (e.pointerType !== 'mouse') return;
      const p = (e.target as HTMLElement).closest<HTMLElement>('[data-o]');
      const i = p ? +p.dataset.o! : -1;
      if (i !== this.hov) { this.hov = i; this.drawDia() }
    });
    this.set(g);
  }
  /** Ticks write to the song: a song panel on a guitar grip (the text's grip table is guitar). */
  inSong() { return !!this.o.song && instOf(this.g) === 'guitar' && this.g.f.length === 6 }
  /** Versieringen on this chord in the song, also written ones that do not fit the grip shown. */
  count() { return this.emb.filter((_, i) => this.on(i)).length + (this.inSong() ? this.o.song!.stale().length : 0) }
  on(i: number) { return this.inSong() ? this.o.song!.saved().has(`${this.emb[i].s}/${this.emb[i].f}`) : this.pin.has(i) }
  set(g: Grip) { this.g = g; this.emb = embell(g); this.pin.clear(); this.hov = -1; this.draw() }
  ghosts() { return this.emb.filter((_, i) => this.all || this.on(i) || this.hov === i) }
  drawDia() { const d = this.el.querySelector('.bigdia'); if (d) d.innerHTML = dia(this.g, { ...look(), title: false, ghost: this.ghosts() }) }
  draw() {
    if (this.inSong()) { this.drawSong(); return }
    const song = this.inSong(), lock = song ? this.o.song!.lock() : '', open = this.o.open ?? { label: uiText('uiShell.openenAlsEigenGreep'), hint: uiText('uiShell.opentDeGreepMetDeze') };
    const n = this.emb.filter((_, i) => this.on(i)).length, stale = song ? this.o.song!.stale() : [];
    const intro = song
      ? (lock ? `${uiText('uiShell.voorgesteldInDitLiedjeStaat')} ${esc(lock)}`
        : uiText('uiShell.vinkEenVersieringAanOm'))
      : this.o.song ? uiText('uiShell.aanvinkenLaatHemAlleenHier')
      : uiText('uiShell.aanvinkenLaatHemOpHet');
    this.el.innerHTML = `<div class="bigdia"></div><div class="nts">${notesHtml(this.g)}</div>` +
      (this.emb.length || stale.length ? `<details class="orn"><summary>${uiText('uiShell.versieringen')} <span class="small">(${this.emb.length}${song && n ? ` · ${n} voorgesteld` : ''})</span></summary>
        <p class="small">${intro}</p>
        <button class="sm${this.all ? ' on' : ''}" data-ornall aria-pressed="${this.all}" title="${uiAttribute('uiShell.laatAlleVersieringenOpHet')}">${uiText('uiShell.allesOpDiagram')} <span class="small">${uiText('uiShell.alleenBekijken')}</span></button>
        <div class="ornl">${this.emb.map((e, i) => { const on = this.on(i); return `<div class="oi${on ? ' pin' : ''}"><button type="button" style="text-align:left;white-space:normal;flex:1" data-o="${i}" aria-pressed="${on}"${song && lock ? ' aria-disabled="true"' : ''}><b>${on ? icon('check') + ' ' : ''}${esc(e.lab)}</b>${song && on ? ` <span class="small" style="color:var(--sup)">${uiText('uiShell.voorgesteldInDitLiedje')}</span>` : ''}<span class="small">${esc(e.txt)}</span></button>` +
          (song && lock ? '' : `<button class="sm" data-ou="${i}" title="${esc(open.hint)}">${esc(open.label)}</button>`) + `</div>` }).join('')}</div>` +
        (stale.length ? `<p class="small">${uiText('uiShell.voorgesteldMaarPastNietBij')} ${stale.map(x => `<b>${esc(x)}</b>`).join(', ')}.${lock ? '' : ` ${stale.map(x => `<button class="sm" data-ornrm="${esc(staleKey(x))}">${esc(x)} weghalen</button>`).join(' ')}`}</p>` : '') +
        `<p class="small">${uiText('uiShell.blauwVersieringEenExtraNoot')}${song && !lock ? ` ${esc(open.hint)}` : ''}</p></details>` : '');
    const d = this.el.querySelector('details'); if (d && (ornOpen || n || this.all || stale.length)) d.open = true;
    this.drawDia();
  }
  /** A song panel: the chord's diagram with its versieringen beside it, always open. */
  drawSong() {
    const lock = this.o.song!.lock(), n = this.count(), stale = this.o.song!.stale(), full = n >= ORN_MAX;
    const intro = lock ? `${uiText('uiShell.aangevinktStaatBijDitAkkoord')} ${esc(lock)}`
      : uiText('adminMsg.ornamentsHelp', {n:ORN_MAX});
    const rows = this.emb.map((e, i) => {
      const on = this.on(i), off = !!lock || (full && !on);
      return `<div class="oi${on ? ' pin' : ''}"><button type="button" style="text-align:left;white-space:normal" data-o="${i}" aria-pressed="${on}"${off ? ' aria-disabled="true"' : ''}>` +
        `<b>${on ? icon('check') + ' ' : ''}${esc(ornTitle(e))}</b>${on ? ` <span class="small" style="color:var(--sup)">${uiText('uiShell.aanBijDitAkkoord')}</span>` : ''}<span class="small">${esc(e.txt)}</span></button></div>`;
    }).join('');
    this.el.innerHTML = `<div class="ornwrap"><div class="ornbig"><div class="bigdia"></div><div class="nts">${notesHtml(this.g)}</div></div>` +
      (this.emb.length || stale.length ? `<section class="orn" aria-label="${uiAttribute('uiShell.versieringen')}"><h3>${uiText('uiShell.versieringen')} <span class="small">${n} ${uiText('uiBeheer.van')} ${ORN_MAX} ${uiText('uiBeheer.aan')}</span></h3>
        <p class="small">${intro}</p><div class="ornl">${rows}</div>` +
        (full && !lock ? `<p class="small">${uiText('uiShell.tweeIsHetMaximumZet')}</p>` : '') +
        (stale.length ? `<p class="small">${uiText('uiShell.aangevinktMaarPastNietBij')} ${stale.map(x => `<b>${esc(x)}</b>`).join(', ')}.${lock ? '' : ` ${stale.map(x => `<button class="sm" data-ornrm="${esc(staleKey(x))}">${esc(x)} weghalen</button>`).join(' ')}`}</p>` : '') +
        `</section>` : '') + `</div>`;
    this.drawDia();
  }
}
const staleKey = (tok: string) => `${['E', 'A', 'D', 'G', 'B', 'e'].indexOf(tok[0])}/${tok.slice(1)}`;

/** Finger value, button label (a message key for the thumb) and the message key of its name. */
const FN: [number, string, string][] = [[0, '–', 'setlist.none'], [1, '1', 'learn.index'], [2, '2', 'learn.middle'], [3, '3', 'learn.ring'], [4, '4', 'learn.little'], [5, 'picker.thumb', 'learn.thumb']];

/** Fret editor: tap to place a finger, drag to move, tap above the nut for open/muted. */
export class FretEditor {
  el: HTMLElement; ed: Grip; pf = 1; rootMode = false;
  drag: any = null;
  onChange: (g: Grip) => void;
  constructor(el: HTMLElement, g: Grip, onChange: (g: Grip) => void) {
    this.el = el; this.ed = cpGrip(g); this.onChange = onChange;
    el.innerHTML = `<label class="small">${uiText('set.name')} <input class="nm" autocomplete="off" spellcheck="false"></label>
      <div class="big" aria-label="${uiAttribute('uiShell.fretboardTikOmEenVinger')}"></div>
      <div class="row fing"></div>
      <div class="row"><button class="sm rootT">${uiText('uiShell.grondtoonAanwijzen')}</button>
        <span class="small">${uiText('uiShell.startfret')}</span><button class="sm" data-k="bm" aria-label="${uiAttribute('uiShell.startfretOmlaag')}">−</button><b class="bv"></b><button class="sm" data-k="bp" aria-label="${uiAttribute('uiShell.startfretOmhoog')}">+</button>
        <button class="sm" data-k="tm" title="${uiAttribute('uiShell.heleGreepHalveToonOmlaag')}">−½</button><button class="sm" data-k="tp" title="${uiAttribute('uiShell.heleGreepHalveToonOmhoog')}">+½</button><button class="sm" data-k="clr">${uiText('uiShell.leeg')}</button></div>
      <p class="small">${uiText('uiShell.tikEenVakOmEen')}</p>`;
    const nm = el.querySelector<HTMLInputElement>('.nm')!;
    nm.value = this.ed.n;
    nm.addEventListener('input', () => { this.ed.n = nm.value; this.changed() });
    const big = el.querySelector<HTMLElement>('.big')!;
    const cellAt = (x: number, y: number) => {
      const t = (document.elementFromPoint(x, y) as Element | null)?.closest?.('.big [data-s]') as HTMLElement | null;
      return t ? { s: +t.dataset.s!, r: +t.dataset.r! } : null;
    };
    big.addEventListener('pointerdown', e => {
      const c = cellAt(e.clientX, e.clientY); if (!c) return; e.preventDefault();
      const ed = this.ed;
      this.drag = { c0: c, cur: c, moved: false, has: !this.rootMode && c.r >= 0 && ed.f[c.s] === ed.b + c.r, f0: ed.f.slice(), g0: ed.g.slice() };
      try { big.setPointerCapture(e.pointerId) } catch { /* */ }
    });
    big.addEventListener('pointermove', e => {
      const d = this.drag; if (!d || !d.has) return;
      const c = cellAt(e.clientX, e.clientY); if (!c || c.r < 0 || (c.s === d.cur.s && c.r === d.cur.r)) return;
      const o = d.c0, f = d.f0.slice(), g = d.g0.slice(), fg = g[o.s];
      if (c.s !== o.s) { f[o.s] = -1; g[o.s] = 0 }
      f[c.s] = this.ed.b + c.r; g[c.s] = fg; this.ed.f = f; this.ed.g = g; d.cur = c; d.moved = true; this.changed();
    });
    big.addEventListener('pointerup', () => { const d = this.drag; this.drag = null; if (d && !d.moved) this.tap(d.c0.s, d.c0.r) });
    big.addEventListener('pointercancel', () => { this.drag = null });
    el.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      const f = t.closest<HTMLElement>('[data-f]');
      if (f) { this.pf = +f.dataset.f!; this.rootMode = false; this.draw(); return }
      if (t.closest('.rootT')) { this.rootMode = !this.rootMode; this.draw(); return }
      const k = t.closest<HTMLElement>('[data-k]')?.dataset.k;
      const ed = this.ed;
      if (k === 'bm' && ed.b > 1) ed.b--;
      else if (k === 'bp' && ed.b < 20) ed.b++;
      else if (k === 'tm' || k === 'tp') return this.shift(k === 'tp' ? 1 : -1);
      else if (k === 'clr') { ed.f = ed.f.map(() => 0); ed.g = ed.g.map(() => 0); ed.b = 1 }
      else return;
      this.changed();
    });
    this.draw();
  }
  setRootPc(pc: number) {
    const m = /^([A-G][b#♭♯]?)(.*)$/.exec(this.ed.n || '');
    this.ed.n = NOTES[pc] + (m ? m[2] : (this.ed.n || ''));
    this.el.querySelector<HTMLInputElement>('.nm')!.value = this.ed.n;
  }
  tap(s: number, r: number) {
    const ed = this.ed;
    if (this.rootMode) {
      const fr = r < 0 ? (ed.f[s] === 0 ? 0 : null) : (ed.f[s] === ed.b + r ? ed.f[s] : null);
      if (fr === null) return;
      this.setRootPc((tuningOf(ed).tun[s] + fr) % 12); this.rootMode = false; this.changed(); return;
    }
    if (r < 0) { ed.f[s] = ed.f[s] === 0 ? -1 : 0; ed.g[s] = 0 }
    else {
      const fr = ed.b + r;
      if (ed.f[s] === fr) { if (ed.g[s] !== this.pf && this.pf !== 0) ed.g[s] = this.pf; else { ed.f[s] = 0; ed.g[s] = 0 } }
      else { ed.f[s] = fr; ed.g[s] = this.pf }
    }
    this.changed();
  }
  shift(d: number) {
    const ed = this.ed;
    if (ed.f.some(f => f > 0 && f + d < 1)) return;
    ed.f = ed.f.map(f => f > 0 ? f + d : f);
    if (ed.f.some(f => f > 0)) ed.b = Math.max(1, ed.b + d);
    const m = /^([A-G][b#♭♯]?)(.*)$/.exec(ed.n), r = rootOf(ed.n);
    if (m && r !== null) { ed.n = NOTES[(r + d + 12) % 12] + m[2]; this.el.querySelector<HTMLInputElement>('.nm')!.value = ed.n }
    norm(ed); this.changed();
  }
  changed() { this.draw(); this.onChange(cpGrip(this.ed)) }
  draw() {
    this.el.querySelector('.big')!.innerHTML = dia(this.ed, { ...look(), edit: true, title: false });
    this.el.querySelector('.bv')!.textContent = String(this.ed.b);
    this.el.querySelector('.fing')!.innerHTML = `<span class="small">${uiText('uiShell.vinger')}</span>` + FN.map(([v, l, a]) => `<button class="sm${this.pf === v ? ' on' : ''}" data-f="${v}" aria-pressed="${this.pf === v}" aria-label="${uiAttribute('uiShell.vinger2')} ${uiAttribute(a)}">${v === 5 ? esc(uiText(l)) : l}</button>`).join('');
    const rt = this.el.querySelector<HTMLElement>('.rootT')!;
    rt.classList.toggle('on', this.rootMode); rt.textContent = this.rootMode ? uiText('uiShell.tikNuDeGrondtoon') : uiText('uiShell.grondtoonAanwijzen');
  }
}

/** Small settings row used in several places: hand + dot labels. */
export function lookControls(): string {
  return `<div class="row"><button class="sm${!settings.lefty ? ' on' : ''}" data-hand="r">${uiText('set.rightHanded')}</button><button class="sm${settings.lefty ? ' on' : ''}" data-hand="l">${uiText('set.leftHanded')}</button>
    <select data-lab aria-label="${uiAttribute('set.dots')}">${[['g', uiText('set.dotsFingers')], ['i', uiText('set.dotsIntervals')], ['n', uiText('set.dotsNotes')], ['-', uiText('set.dotsNone')]].map(([v, l]) => `<option value="${v}"${settings.lab === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`;
}
export function bindLook(el: HTMLElement) {
  el.addEventListener('click', e => { const h = (e.target as HTMLElement).closest<HTMLElement>('[data-hand]'); if (h) setSetting('lefty', h.dataset.hand === 'l') });
  el.addEventListener('change', e => { const s = e.target as HTMLSelectElement; if (s.matches('[data-lab]')) setSetting('lab', s.value as any) });
}
