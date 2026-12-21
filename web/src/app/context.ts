// Context actions for the signed-in app shell. A feature's own onCtx
// handler gets first refusal. Never synthesize a click merely from arbitrary
// row text, inspect hidden commands, or derive a URL from the current page.
import { t as tr } from './i18n.ts';
import { app, band, copy, onCtx, pagePath, toast, type CtxItem } from './core.ts';

type Action = [selector: string, key: string, icon: string];
const available = (b: HTMLElement) => b.isConnected && !b.matches(':disabled,[aria-disabled=true]') &&
  !b.closest('[inert],[hidden],[aria-hidden=true]') && !!b.getClientRects().length && getComputedStyle(b).visibility === 'visible';

/** The same control the member can already use. Check it again after live
 *  updates, so a detached row never acts on its replacement. */
export function contextActions(row: ParentNode, commands: Action[]): CtxItem[] {
  const items: CtxItem[] = [];
  for (const [selector, key, icon] of commands) {
    const b = row.querySelector<HTMLElement>(selector);
    if (!b || !available(b)) continue;
    items.push({ label: tr(key), icon, run: () => {
      if (available(b)) b.click();
      else toast(tr('context.changed'));
    } });
  }
  return items;
}

/** Only dedicated in-app row links use this. Ordinary links retain the
 *  browser menu, including downloads, external addresses and invites. */
export function contextLink(a: HTMLAnchorElement, label: string, icon = 'right', replay = false): CtxItem[] {
  if (a.hasAttribute('data-switch') || a.origin !== location.origin || a.pathname.startsWith('//') || a.hasAttribute('download') || !available(a)) return [];
  // A replay opens the public player outside the workspace. Its revocable
  // key is never offered as a reusable internal link.
  const path = replay ? a.pathname : pagePath(a.pathname + a.search + a.hash);
  const url = new URL(path, location.origin).href;
  const items: CtxItem[] = [
    { label, icon, run: () => { if (available(a)) a.click(); else toast(tr('context.changed')) } },
    { label: tr('context.newTab'), icon: 'newtab', run: () => { window.open(url, '_blank', 'noopener') } },
  ];
  const copyLabel = /\/liedjes\/\d+\/?$/.test(a.pathname) ? tr('terms.song')
    : /\/opnames\/\d+\/?$/.test(a.pathname) ? tr('terms.recording') : tr('context.copyLink');
  if (!replay) items.push({ label: copyLabel, icon: 'copy', run: async () => toast(await copy(url) ? tr('context.copied') : tr('context.copyFailed')) });
  return items;
}

const rows: [selector: string, actions: Action[]][] = [
  ['#agList .agrow', [
    ['.agwhen', 'context.event', 'calendar'], ['.aganswer', 'context.answer', 'check'],
    ['.agset', 'context.setlist', 'list'], ['.aglearn', 'context.gigPractice', 'flag'],
    ['.agstill', 'context.confirm', 'check'],
  ]],
  ['#prWork li[data-id]', [
    ['.prq-a[href]', 'set.open', 'note'], ['[data-wissel]', 'context.changes', 'repeat'],
    ['[data-note]', 'context.editNote', 'pencil'], ['.prbtns a', 'context.listen', 'listen'],
    ['[data-done]', 'context.done', 'check'],
  ]],
  ['.ritems .ritem', [
    ['.rtitle a', 'context.song', 'note'], ['.jlinks a', 'rail.oefenen', 'repeat'],
    ['[data-a=work]', 'context.myList', 'list'], ['[data-a=assign]', 'context.assign', 'people'],
  ]],
  ['.rl-night', [
    ['[data-sa=all]', 'context.playAll', 'play'], ['[data-sa=edit]', 'context.source', 'pencil'],
  ]],
  ['.rl-nbody .rl-t', [
    ['[data-sa=one]', 'context.playFrom', 'play'], ['[data-sa=edit]', 'songs.editLabel', 'pencil'],
  ]],
  ['#plAll .plcard', [
    ['.grow a', 'context.forum', 'chat'],
    ['.acts [data-pa=join][aria-pressed=false]', 'invite.go', 'plus'],
    ['.acts [data-pa=join]:not([aria-pressed])[data-on="0"]', 'context.mute', 'belloff'],
    ['.acts [data-pa=join]:not([aria-pressed])[data-on="1"]', 'context.unmute', 'bell'],
  ]],
  ['.ntl li', [['button[data-n]', 'context.notice', 'bell']]],
  ['.tkl li', [['.tkrow[data-open]', 'context.topic', 'chat']]],
];
const rowLinks = 'nav.rail [data-nav], .snLine, #vToday .tnrow, .snTasks .jdrow';
const discoveryRows = 'a.bc-link, a[data-live-chip], .bc-next, .bc-event a[href], #ovLive a, #mkLive a, #mpHost a, #tCardReleases [data-release], #mpChannel .mptrack[data-release]';
const pressTargets = rows.map(([selector]) => selector).join(',') + ',' + rowLinks + ',' + discoveryRows;

/** Only the dedicated row's own destination. Do not copy a player grant,
 *  a query string, or another link embedded in a release card. */
function discoveryActions(row: Element, link?: HTMLAnchorElement | null) {
  const a = row.matches('a') ? row as HTMLAnchorElement : row.querySelector<HTMLAnchorElement>('.grow > a[href], :scope > span > a[href]');
  if (!a || (link && link !== a)) return null;
  // Focus and pointer events may already have scoped this tab's links.
  const path = a.getAttribute('href') || '';
  const mine = '/b/' + band();
  const href = band() && path.startsWith(mine + '/') ? path.slice(mine.length) : path;
  if (/^\/live\/[1-9]\d*$/.test(href)) return contextLink(a, tr('live.look'), 'play');
  if (row.matches('.bc-next') && /^\/scene\/[1-9]\d*$/.test(href)) return contextLink(a, tr('context.event'), 'calendar');
  if (/^\/scene\/(bands|muzikanten)\/[1-9]\d*\/r\/[1-9]\d*$/.test(href)) return contextLink(a, tr('set.open'));
  if (a.matches('[data-live-chip],[data-replay]') && /^\/kijken\/[0-9a-f]{32}$/.test(href)) return contextLink(a, tr('livefeed.replay'), 'play', true);
  return null;
}

function shellItems(t: HTMLElement): CtxItem[] | null {
  if (!app.me || t.closest('.ctx,[inert],[hidden],#print,#vAvond,#vAanvraag,#vFan')) return null;
  const a = t.closest<HTMLAnchorElement>('a[href]');
  const discovery = t.closest(discoveryRows);
  if (discovery && !t.closest('button')) return discoveryActions(discovery, a);
  if (a?.matches(rowLinks)) {
    const items = contextLink(a, tr('set.open'));
    const loose = a.closest('.snLoose');
    if (loose) items.push(...contextActions(loose, [['[data-link-night]', 'context.newEvent', 'calendar']]));
    return items;
  }
  // Normal links (e.g. the song title in a rehearsal) stay native. A
  // dedicated agenda or work-list row also offers the link actions below.
  if (a && !a.matches('.agwhen,.prq-a,#plAll .plcard .grow a')) return null;
  for (const [selector, commands] of rows) {
    const row = t.closest(selector);
    if (!row) continue;
    const items = contextActions(row, commands);
    if (row.matches('.rl-t')) items.unshift({ label: tr('context.recording'), icon: 'wave', run: () => { if (row.isConnected) (row as HTMLElement).click() } });
    if (a) items.push(...contextLink(a, tr('set.open')).slice(1));
    if (items.length) return items;
  }
  if (a) return null;
  const dialog = t.closest<HTMLDialogElement>('dialog[open]');
  if (dialog) return [{ label: tr('common.close'), icon: 'x', run: () => {
    if (dialog.requestClose) dialog.requestClose();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  } }];
  const items: CtxItem[] = [];
  // A secondary click can open the same labelled overflow menu. Never
  // auto-run submit, delete, confirm or any other generic button action.
  const more = t.closest<HTMLButtonElement>('button[aria-haspopup=menu]');
  if (more && !more.matches('#sAdd,#tkInboxAdd,#whoBtn') && available(more)) items.push({ label: more.getAttribute('aria-label') || tr('context.more'), icon: 'dots', run: () => { if (available(more)) more.click() } });
  if (t.closest('#insp')) items.push(...contextActions(document, [['#inspX', 'context.closePanel', 'x']]));
  const view = t.closest('.view.active');
  if (view) items.push(...contextActions(view, [
    ['#sAdd', 'songs.addLabel', 'plus'], ['#lNew', 'context.newSet', 'plus'],
    ['#tkInboxAdd', 'context.newChat', 'chat'], ['#plHead [data-a=range]', 'context.range', 'calendar'],
  ]));
  items.push(...contextActions(document, [['#srchBtn', 'context.search', 'search'], ['#noticeBtn', 'shell.noticesLabel', 'bell']]));
  if (!t.closest('#vToday')) items.push(...contextActions(document, [['#logo', 'context.today', 'star']]));
  if (!items.length) items.push(...contextActions(document, [['#whoBtn', 'context.account', 'user']]));
  return items;
}

export function initAppMenus() {
  // main.ts is loaded only in the Akkoord shell. Scope the fallback to
  // signed-in surfaces, leaving public pages and non-app documents alone.
  onCtx(document.body, shellItems, () => tr('context.actions'), { sheet: true, pressWhen: t => !!app.me && !!t.closest(pressTargets) });
}
