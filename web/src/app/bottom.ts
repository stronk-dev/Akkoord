// Fixed controls keep their existing parent, listeners and playback session.
// Measure visible slots, not combinations of controls or guessed bar heights.
// Navigation is already in the shell grid, so only reserve the rows above it.
import { PHONE } from './widths.ts';
import { $ } from './core.ts';

// Some tools, including the pen palette, mount on first use.
const registered = new Map<HTMLElement, 'docked' | 'floating'>();
let observe: ((tool: HTMLElement) => void) | undefined;
export function bottomTool(tool: HTMLElement, placement: 'docked' | 'floating' = 'docked') {
  registered.set(tool, placement);
  observe?.(tool);
}

export function initBottom() {
  const tabs = document.querySelector<HTMLElement>('nav.rail')!;
  const main = document.querySelector<HTMLElement>('body > main')!;
  const stage = $('stageNav'), player = $('recNow'), mini = $('recMini');
  const ink = $('inkBar'), toast = $('toast'), inspector = $('insp');
  const phone = matchMedia(PHONE);
  const gap = 6;
  bottomTool(ink);
  let frame = 0, phoneMini = 0;
  function set(node: HTMLElement, key: string, px: number) {
    const value = px + 'px';
    if (node.style.getPropertyValue(key) !== value) node.style.setProperty(key, value);
  }
  function layout() {
    frame = 0;
    const onStage = !stage.hidden;
    const nav = onStage ? stage.offsetHeight + gap : phone.matches ? tabs.offsetHeight : 0;
    // In full screen the panel belongs to its dialog. A compact embed
    // remains mounted off screen but should not reserve a second row.
    const expanded = player.parentElement === document.body && !player.classList.contains('np-folded');
    const transport = expanded && player.offsetHeight ? player : mini;
    const tools = [...registered.keys()].filter(node => registered.get(node) === 'docked' && node.offsetHeight);
    // The transport always floats. Only editing tools reserve
    // layout space. Never resize the active view when playback changes.
    let offset = nav;
    for (const node of tools) {
      set(node, '--below', offset + gap);
      offset += gap + node.offsetHeight;
    }
    const docked = tools.length ? offset - nav + gap : 0;
    set(player, '--fixed-bars', offset);
    set(ink, '--bars', offset);
    const height = transport.offsetHeight;
    if (height) {
      set(transport, '--below', offset + gap);
      offset += gap + height;
    }
    // Hover brings the palette beside the tip. Reserving its height
    // would refit the sheet between aiming and pressing the pen down.
    for (const [node, placement] of registered) {
      if (placement === 'floating') set(node, '--below', offset + gap);
    }
    const overlap = height && !onStage ? offset - nav + gap - docked : 0;
    main.classList.toggle('player-float', overlap > 0);
    set(main, '--reserved', onStage ? 0 : docked);
    set(main, '--player-overlap', overlap);
    set(inspector, '--reserved', onStage ? 0 : docked);
    // Tablet and desktop panels sit beside playback. A phone inspector
    // opens above the mini. Expanding it again overlays the inspector too,
    // without shrinking the sheet or moving its header.
    if (!phone.matches || !height) phoneMini = 0;
    else if (transport === mini) phoneMini = height;
    const inset = offset - height + (height ? phoneMini : 0);
    set(inspector, '--bars', inset > nav ? inset : 0);
    set(inspector, '--overlap', phone.matches ? Math.max(0, height - phoneMini) : 0);
    set(toast, '--below', offset + 10);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(layout);
  }
  const sizes = new ResizeObserver(schedule);
  observe = tool => sizes.observe(tool);
  for (const node of [tabs, stage, player, mini, ...registered.keys()]) sizes.observe(node);
  phone.addEventListener('change', schedule);
  // A mounted frame and the mini can have identical dimensions across a
  // collapse. Watch that transition separately from intrinsic size changes.
  const visibility = new MutationObserver(schedule);
  visibility.observe(player, { attributes: true, attributeFilter: ['class', 'hidden'] });
  layout();
}
