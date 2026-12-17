// Fixed controls keep their existing parent, listeners and playback session.
// Measure visible slots, not combinations of controls or guessed bar heights.
// Navigation is already in the shell grid, so only reserve the rows above it.
import { $ } from './core.ts';

export function initBottom() {
  const tabs = document.querySelector<HTMLElement>('nav.rail')!;
  const main = document.querySelector<HTMLElement>('body > main')!;
  const stage = $('stageNav'), player = $('recNow'), mini = $('recMini');
  const lead = $('leadBar'), ink = $('inkBar'), toast = $('toast'), inspector = $('insp');
  const songs = $('vSongs');
  const phone = matchMedia('(max-width:700px)');
  const gap = 6;
  const undo = $('sheetUndo');
  let frame = 0;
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
    const tools = [lead, ink, undo].filter(node => node.offsetHeight);
    // Meespelen is a floating panel. Its source list, mixer and provider
    // can change height during playback. Never feed that height back into
    // the sheet fitter or move the drawing and live controls with it.
    const floating = player.classList.contains('np-along') && songs.classList.contains('active') &&
      !onStage && transport.offsetHeight > 0;
    main.classList.toggle('along-float', floating);
    const order = floating ? [...tools, transport] : [transport, ...tools];
    const rows = order.map(node => ({ node, height: node.offsetHeight }));
    const fixed = tools.reduce((total, node) => total + node.offsetHeight + gap, nav);
    let offset = nav;
    for (const {node, height} of rows) {
      if (!height) continue;
      set(node, '--below', offset + gap);
      offset += gap + height;
    }
    const reserved = offset === nav ? 0 : offset - nav + gap;
    set(player, '--fixed-bars', fixed);
    set(toast, '--below', offset + 10);
    set(ink, '--bars', offset);
    const docked = floating ? (tools.length ? fixed - nav + gap : 0) : reserved;
    set(main, '--reserved', onStage ? 0 : docked);
    set(main, '--along-overlap', onStage ? 0 : reserved - docked);
    set(inspector, '--reserved', onStage ? 0 : docked);
    // A modal sheet covers navigation when it is the only bottom surface.
    // Keep an active transport and contextual controls reachable otherwise.
    set(inspector, '--bars', reserved ? offset : 0);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(layout);
  }
  const sizes = new ResizeObserver(schedule);
  for (const node of [tabs, stage, player, mini, lead, ink, undo]) sizes.observe(node);
  phone.addEventListener('change', schedule);
  // A mounted frame and the mini can have identical dimensions across a
  // collapse. Watch that transition separately from intrinsic size changes.
  const visibility = new MutationObserver(schedule);
  visibility.observe(player, { attributes: true, attributeFilter: ['class', 'hidden'] });
  visibility.observe(songs, { attributes: true, attributeFilter: ['class'] });
  layout();
}
