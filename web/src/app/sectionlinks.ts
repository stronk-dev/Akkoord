// Recall is for the main navigation only. A link, browser history entry,
// notification or back row opens its own destination unchanged.
import { app, load, removeStored, store } from './core.ts';
import { tabKey, tabPath, type Section } from './sectiontabs.ts';
import { secPhone } from './seclist.ts';

const roots = new Map<string, Section>([
  ['/agenda', 'agenda'], ['/band', 'band'], ['/ik', 'ik'], ['/scene', 'scene'],
  ['/beheer', 'beheer'], ['/oefenen', 'oefenen'], ['/opnames', 'opnames'],
]);

export function sectionHome(root: string) {
  const section = roots.get(root);
  if (!section) return root;
  const key = tabKey(app.me, section);
  if (!key) return root;
  return tabPath(app.me, section, load(key, null), secPhone()) ?? root;
}

function remember(section: Section, value?: string) {
  const key = tabKey(app.me, section);
  if (!key || !value) return;
  if (tabPath(app.me, section, value, secPhone())) store(key, value);
  else removeStored(key); // an intentional return to the landing tab
}

// Capture before a pane redraw can remove a clicked button. Keyboard tab
// selection and the narrow admin selector activate the same buttons.
export function rememberTab(e: MouseEvent) {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return;
  const el = e.target.closest<HTMLElement>('a,button');
  if (!el?.closest('.view.active') || el.matches(':disabled,[target=_blank],[download]')) return;
  const d = el.dataset;
  if (el.matches('.agseg [data-agseg]')) remember('agenda', d.agseg);
  else if (el.matches('#bTabs a,#bSecs a,#bBack a')) remember('band', d.tab ?? 'overzicht');
  else if (el.matches('#ikTabs a,#ikSecs a,#ikBack a')) remember('ik', d.tab ?? 'overzicht');
  else if (el.matches('#scTabs a,#scGuide a')) remember('scene', d.tab);
  else if (el.matches('#vPrac [data-tab]')) remember('oefenen', d.tab);
  else if (el.matches('#rLib [data-oscope]')) remember('opnames', d.oscope);
  else if (el.matches('#admWrap .admtabs [data-tab]')) remember('beheer', d.tab);
  else if (el.matches('#admWrap .admsubs [data-view]')) {
    const tab = document.querySelector<HTMLElement>('#admWrap .admtabs [aria-selected=true]')?.dataset.tab;
    if (tab) remember('beheer', tab + '.' + d.view);
  }
}
