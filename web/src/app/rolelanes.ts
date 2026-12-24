import { t as uiText, tn } from './i18n.ts';
// Role lanes (G25 B8, DESIGN §4f): under the lane everyone writes in (Hele
// band), one lane per part that has remarks, Zang 2, Sax, Drums, under a take
// (reccomments.ts, the take page and the song dock) and under the song's
// original (reflane.ts). At a desk all are open, the part's name at the left;
// on a phone only my own part's and the one being written, the others fold to
// a thin strip with the part's initial and its marks, and + n rollen opens
// them. A click or a drag in a part's lane writes a remark for that part, and
// the draft is drawn in that lane. The grouping is lanes.ts roleLanes (pure).

import { esc } from './core.ts';
import { bindLane, roleLanes, type Range } from './lanes.ts';
import { remarkInk } from './remarkmarks.ts';
import { normWord } from '../music/instruments.ts';
import { isPhone, PHONE } from './widths.ts';
import type { RoleSet } from './remarkroles.ts';

export interface RoleLaneHooks<T extends { role?: string }> {
  /** The remarks with a time on this lane. */
  items(): readonly T[];
  /** Pins for these remarks on a lane, for the window drawn. */
  pins(items: readonly T[]): string;
  /** The song's parts (names for the order, mine for what stays open on a phone). */
  roles(): RoleSet | null;
  /** The part being written ('' Hele band), and setting it from a lane. */
  draft(): string;
  setDraft(role: string): void;
  /** The draft's overlay (it moves into the lane it is for). */
  over(): HTMLElement | null;
  time(x: number, w: number): number;
  enabled(): boolean;
  duration(): number;
  /** A click in a part's lane (the draft is already that part). */
  moment(t: number): void;
  /** A drag in a part's lane, under way (null: still a click) and ended. */
  preview(r: Range | null): void;
  range(r: Range): void;
}

export const roleKey = (r: string) => normWord(r.trim());

export function roleLaneView<T extends { role?: string }>(h: RoleLaneHooks<T>) {
  let open = false;
  let drawn: { lane: HTMLElement; extra: string } | null = null;

  /** Draw Hele band's pins (plus the host's extra marks) into lane, and the parts' lanes under it. */
  function draw(lane: HTMLElement, extra = '') {
    drawn = { lane, extra };
    const rs = h.roles(), mine = rs?.mine ?? [], draft = h.draft();
    const g = roleLanes(h.items(), { mine, names: rs?.names ?? [], wide: !isPhone(), open, draft });
    const head = g.lanes.length ? `<span class="rcrn" aria-hidden="true">${esc(uiText('roleLane.whole'))}</span>` : '';
    lane.innerHTML = head + h.pins(g.whole) + extra;
    const wrap = lane.closest<HTMLElement>('.rclw'), over = h.over();
    if (!wrap) return;
    let box = wrap.nextElementSibling as HTMLElement | null;
    if (!box?.matches('.rcroles')) {
      if (over && over.parentElement !== wrap) wrap.append(over);
      if (!g.lanes.length) return;
      box = document.createElement('div'); box.className = 'rcroles'; wrap.after(box);
    }
    const rows = new Map([...box.querySelectorAll<HTMLElement>(':scope > .rcrw')].map(r => [r.dataset.key!, r]));
    const keep = new Set<string>();
    let prev: HTMLElement | null = null;
    for (const l of g.lanes) {
      const k = roleKey(l.role);
      keep.add(k);
      const row = rows.get(k) ?? rowFor(l.role, k);
      row.classList.toggle('fold', !l.open);
      row.style.setProperty('--rlc', remarkInk(l.role).paint);
      const rl = row.querySelector<HTMLElement>('.rcl')!;
      rl.setAttribute('aria-label', uiText('roleLane.label', { role: l.role }));
      const name = l.open ? l.role : (Array.from(l.role)[0] ?? '').toLocaleUpperCase();
      rl.innerHTML = `<span class="rcrn" aria-hidden="true">${esc(name)}</span>` + h.pins(l.items);
      if (prev ? prev.nextElementSibling !== row : box.firstElementChild !== row) { if (prev) prev.after(row); else box.prepend(row) }
      prev = row;
    }
    // The draft's overlay sits in the lane it is for (moved before a stale row goes, so it is never lost).
    const target = draft ? box.querySelector<HTMLElement>(`:scope > .rcrw[data-key="${CSS.escape(roleKey(draft))}"]`) : null;
    if (over) { const home = target ?? wrap; if (over.parentElement !== home) home.append(over) }
    for (const [k, r] of rows) if (!keep.has(k)) r.remove();
    // + n rollen on a phone while parts are folded; folding them again once they were opened.
    const foldable = isPhone() && g.lanes.some(l => !mine.some(m => roleKey(m) === roleKey(l.role)) && roleKey(l.role) !== roleKey(draft));
    let more = box.querySelector<HTMLButtonElement>(':scope > .rcrmore');
    if (g.folded || (open && foldable)) {
      if (!more) { more = document.createElement('button'); more.type = 'button'; more.className = 'lnk rcrmore'; more.onclick = toggle }
      more.textContent = g.folded ? tn('roleLane.more', g.folded) : uiText('roleLane.less');
      more.setAttribute('aria-expanded', String(!g.folded));
      box.append(more);
    } else more?.remove();
    if (!g.lanes.length) box.remove();
    requestAnimationFrame(() => clearNames([lane, ...(box?.isConnected ? box.querySelectorAll<HTMLElement>(':scope > .rcrw:not(.fold) > .rcl') : [])]));
  }

  /** A part's lane: a click is a moment for that part, a drag a stretch; a folded strip opens the others. */
  function rowFor(role: string, k: string): HTMLElement {
    const row = document.createElement('div');
    row.className = 'rclw rcrw'; row.dataset.key = k; row.dataset.role = role;
    row.innerHTML = '<div class="rcl rcrl" role="group"></div>';
    const lane = row.firstElementChild as HTMLElement;
    const enabled = () => h.enabled() && !row.classList.contains('fold');
    const pick = () => { if (roleKey(h.draft()) !== k) h.setDraft(role) };
    lane.addEventListener('click', e => {
      if ((e.target as HTMLElement).closest('[data-cm]')) return;
      if (row.classList.contains('fold')) { open = true; repaint(); return }
      if (!enabled()) return;
      const b = lane.getBoundingClientRect();
      pick();
      h.moment(h.time(Math.max(0, Math.min(b.width, e.clientX - b.left)), b.width));
      repaint();
    });
    const over = h.over();
    if (over) bindLane(lane, over, {
      time: h.time, enabled, duration: h.duration,
      hover() { /* the ghost pin is Hele band's */ },
      preview(r) { if (r) pick(); h.preview(r); if (r) repaint() },
      range(r) { pick(); h.range(r); repaint() },
      grip() { /* the grips are bound once, on the overlay */ },
    }, false);
    return row;
  }

  /** Draw again as last drawn (a part chosen, the roles read, a remark posted). */
  function repaint() { if (drawn?.lane.isConnected) draw(drawn.lane, drawn.extra) }
  /** + n rollen, or folding them again. */
  function toggle() { open = !open; repaint() }
  return { draw, repaint, toggle, reset() { open = false; drawn = null } };
}

/** A lane's name never sits under a pin: at the left, else at the right, else only in the lane's label. */
function clearNames(lanes: readonly HTMLElement[]) {
  for (const l of lanes) {
    const n = l.querySelector<HTMLElement>(':scope > .rcrn');
    if (!n) continue;
    n.classList.remove('end', 'off');
    const pins = [...l.querySelectorAll<HTMLElement>(':scope > [data-cm]')].map(p => p.getBoundingClientRect());
    const hit = () => { const r = n.getBoundingClientRect(); return pins.some(p => p.left < r.right + 2 && p.right > r.left - 2) };
    if (!hit()) continue;
    n.classList.add('end');
    if (hit()) n.classList.replace('end', 'off');
  }
}

export const ROLELANE_CSS = `
.rcl .rcrn{position:absolute;left:6px;top:50%;transform:translateY(-50%);font:600 11px Inter,system-ui,sans-serif;color:var(--mut);pointer-events:none;white-space:nowrap;max-width:40%;overflow:hidden;text-overflow:ellipsis}
.rcroles{display:grid;gap:2px;max-width:1400px;margin:-2px 0 4px}
.rcrw .rcl{margin:0;height:28px;background:color-mix(in srgb,var(--rlc) 9%,var(--card));box-shadow:inset 3px 0 0 var(--rlc)}
.rcrw .rcrn{color:var(--rlc)}
.rcrw .rcl .rcm.rng{background:color-mix(in srgb,var(--rlc) 22%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--rlc) 60%,transparent)}
.rcrw.fold .rcl{height:12px;cursor:pointer}
.rcrw.fold .rcrn{left:4px;font-size:9px;line-height:1}
.rcrw.fold .rcm{top:3px;height:6px;width:4px;min-width:4px;border-radius:2px;background:var(--rlc);box-shadow:none;pointer-events:none;overflow:hidden;padding:0}
.rcrw.fold .rcm>*{display:none}
.rcrw .rcd{inset:0}
.rcl .rcrn.end{left:auto;right:6px}
/* The parts' pen colours in their dark counterparts (as the sheet's ink in app.html), so the black pen still reads. */
:root[data-theme=dark] .rcroles{--ak-ink-0:#f4efe9;--ak-ink-1:#ff8a7a;--ak-ink-2:#8fb0ff;--ak-ink-3:#6fdc9a}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .rcroles{--ak-ink-0:#f4efe9;--ak-ink-1:#ff8a7a;--ak-ink-2:#8fb0ff;--ak-ink-3:#6fdc9a}}
.rcl .rcrn.off{display:none}
@media ${PHONE}{html body .rcrw:not(.fold) .rcl{height:44px}html body .rcrw.fold .rcl{height:14px}html body .rcrw.fold .rcl .rcm{top:4px;height:6px;width:4px}}
.rcrmore{justify-self:start;min-height:32px;padding:4px 2px}
.rcrole select{min-height:32px;padding:2px 24px 2px 8px;border-radius:16px;font-size:13px;max-width:12em}
.rcrt{font-size:12px;font-weight:600;color:var(--rlc);border:1px solid color-mix(in srgb,var(--rlc) 55%,transparent);border-radius:9px;padding:0 6px}
`;

/** The part chip in a composer: Hele band, or one of the song's parts; '' when the song has none. */
export function roleChipHtml(names: readonly string[], current: string, attr: string): string {
  if (!names.length) return '';
  const opts: [string, string][] = [['', uiText('roleLane.whole')], ...names.map(n => [n, n] as [string, string])];
  if (current && !names.some(n => roleKey(n) === roleKey(current))) opts.push([current, current]);
  return `<label class="rcrole"><span class="vh">${esc(uiText('roleLane.for'))}</span><select ${attr}>${opts.map(([v, l]) => `<option value="${esc(v)}"${roleKey(v) === roleKey(current) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
}
