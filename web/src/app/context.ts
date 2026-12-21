// Context actions for the signed-in app shell. A feature's own onCtx
// handler gets first refusal. Never synthesize a click merely from arbitrary
// row text, inspect hidden commands, or derive a URL from the current page.
import { app, copy, onCtx, pagePath, toast, type CtxItem } from './core.ts';

type Action = [selector: string, label: string, icon: string];
const available = (b: HTMLElement) => b.isConnected && !b.matches(':disabled,[aria-disabled=true]') &&
  !b.closest('[inert],[hidden],[aria-hidden=true]') && !!b.getClientRects().length && getComputedStyle(b).visibility === 'visible';

/** The same control the member can already use. Check it again after live
 *  updates, so a detached row never acts on its replacement. */
export function contextActions(row: ParentNode, commands: Action[]): CtxItem[] {
  const items: CtxItem[] = [];
  for (const [selector, label, icon] of commands) {
    const b = row.querySelector<HTMLElement>(selector);
    if (!b || !available(b)) continue;
    items.push({ label, icon, run: () => {
      if (available(b)) b.click();
      else toast('De lijst is veranderd. Kies de regel opnieuw.');
    } });
  }
  return items;
}

/** Only dedicated in-app row links use this. Ordinary links retain the
 *  browser menu, including downloads, external addresses and invites. */
export function contextLink(a: HTMLAnchorElement, label: string, icon = 'right'): CtxItem[] {
  if (a.hasAttribute('data-switch') || a.origin !== location.origin || a.pathname.startsWith('//') || a.hasAttribute('download') || !available(a)) return [];
  const path = pagePath(a.pathname + a.search + a.hash);
  const url = new URL(path, location.origin).href;
  return [
    { label, icon, run: () => { if (available(a)) a.click(); else toast('De lijst is veranderd. Kies de regel opnieuw.') } },
    { label: 'Openen in nieuw tabblad', icon: 'newtab', run: () => { window.open(url, '_blank', 'noopener') } },
    { label: 'Link kopiëren', icon: 'copy', run: async () => toast(await copy(url) ? 'Link gekopieerd.' : 'Kopiëren lukte niet.') },
  ];
}

const rows: [selector: string, actions: Action[]][] = [
  ['#agList .agrow', [
    ['.agwhen', 'Afspraak openen', 'calendar'], ['.aganswer', 'Mijn antwoord', 'check'],
    ['.agset', 'Setlijst openen', 'list'], ['.aglearn', 'Oefenen voor dit optreden', 'flag'],
    ['.agstill', 'Mijn antwoord klopt nog', 'check'],
  ]],
  ['#prWork li[data-id]', [
    ['.prq-a[href]', 'Openen', 'note'], ['[data-wissel]', 'Wissels oefenen', 'repeat'],
    ['[data-note]', 'Notitie bewerken', 'pencil'], ['.prbtns a', 'Referentie beluisteren', 'listen'],
    ['[data-done]', 'Afvinken', 'check'],
  ]],
  ['.ritems .ritem', [
    ['.rtitle a', 'Liedje openen', 'note'], ['.jlinks a', 'Oefenen', 'repeat'],
    ['[data-a=work]', 'Op mijn werklijst', 'list'], ['[data-a=assign]', 'Op leerlijst van…', 'people'],
  ]],
  ['.rl-night', [
    ['[data-sa=all]', 'Alles afspelen', 'play'], ['[data-sa=edit]', 'Bron bewerken', 'pencil'],
  ]],
  ['.rl-nbody .rl-t', [
    ['[data-sa=one]', 'Afspelen vanaf hier', 'play'], ['[data-sa=edit]', 'Bewerken', 'pencil'],
  ]],
  ['#plAll .plcard', [
    ['.grow a', 'Plein openen', 'chat'],
    ['.acts [data-pa=join][aria-pressed=false]', 'Meedoen', 'plus'],
    ['.acts [data-pa=join]:not([aria-pressed])[data-on="0"]', 'Dempen', 'belloff'],
    ['.acts [data-pa=join]:not([aria-pressed])[data-on="1"]', 'Dempen opheffen', 'bell'],
  ]],
  ['.ntl li', [['button[data-n]', 'Melding openen', 'bell']]],
  ['.tkl li', [['.tkrow[data-open]', 'Onderwerp openen', 'chat']]],
];
const rowLinks = 'nav.rail [data-nav], .snLine, #vToday .tnrow, .snTasks .jdrow';
const pressTargets = rows.map(([selector]) => selector).join(',') + ',' + rowLinks;

function shellItems(t: HTMLElement): CtxItem[] | null {
  if (!app.me || t.closest('.ctx,[inert],[hidden],#print,#vAvond,#vAanvraag,#vFan')) return null;
  const a = t.closest<HTMLAnchorElement>('a[href]');
  if (a?.matches(rowLinks)) {
    const items = contextLink(a, 'Openen');
    const loose = a.closest('.snLoose');
    if (loose) items.push(...contextActions(loose, [['[data-link-night]', 'Afspraak van maken', 'calendar']]));
    return items;
  }
  // Normal links (e.g. the song title in a rehearsal) stay native. A
  // dedicated agenda or work-list row also offers the link actions below.
  if (a && !a.matches('.agwhen,.prq-a,#plAll .plcard .grow a')) return null;
  for (const [selector, commands] of rows) {
    const row = t.closest(selector);
    if (!row) continue;
    const items = contextActions(row, commands);
    if (row.matches('.rl-t')) items.unshift({ label: 'Opname openen', icon: 'wave', run: () => { if (row.isConnected) (row as HTMLElement).click() } });
    if (a) items.push(...contextLink(a, 'Openen').slice(1));
    if (items.length) return items;
  }
  if (a) return null;
  const dialog = t.closest<HTMLDialogElement>('dialog[open]');
  if (dialog) return [{ label: 'Sluiten', icon: 'x', run: () => {
    if (dialog.requestClose) dialog.requestClose();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  } }];
  const items: CtxItem[] = [];
  // A secondary click can open the same labelled overflow menu. Never
  // auto-run submit, delete, confirm or any other generic button action.
  const more = t.closest<HTMLButtonElement>('button[aria-haspopup=menu]');
  if (more && !more.matches('#sAdd,#tkInboxAdd,#whoBtn') && available(more)) items.push({ label: more.getAttribute('aria-label') || 'Meer opties', icon: 'dots', run: () => { if (available(more)) more.click() } });
  if (t.closest('#insp')) items.push(...contextActions(document, [['#inspX', 'Paneel sluiten', 'x']]));
  const view = t.closest('.view.active');
  if (view) items.push(...contextActions(view, [
    ['#sAdd', 'Liedje toevoegen', 'plus'], ['#lNew', 'Setlijst toevoegen', 'plus'],
    ['#tkInboxAdd', 'Nieuw gesprek', 'chat'], ['#plHead [data-a=range]', 'Meerdere dagen invullen', 'calendar'],
  ]));
  items.push(...contextActions(document, [['#srchBtn', 'Zoeken in Akkoord', 'search'], ['#noticeBtn', 'Meldingen', 'bell']]));
  if (!t.closest('#vToday')) items.push(...contextActions(document, [['#logo', 'Naar Vandaag', 'star']]));
  if (!items.length) items.push(...contextActions(document, [['#whoBtn', 'Mijn account', 'user']]));
  return items;
}

export function initAppMenus() {
  // main.ts is loaded only in the Akkoord shell. Scope the fallback to
  // signed-in surfaces, leaving public pages and non-app documents alone.
  onCtx(document.body, shellItems, 'Acties', { sheet: true, pressWhen: t => !!app.me && !!t.closest(pressTargets) });
}
