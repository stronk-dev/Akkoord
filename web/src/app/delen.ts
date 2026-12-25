import { copy, esc, modal, pagePath, toast } from './core.ts';
import { icon } from './icons.ts';
import { t } from './i18n.ts';
import { shareText } from './delenpure.ts';
// Naar de groepsapp (E11, UX §4ax): one Delen action on a date ask, a date,
// a set, a werklijst and a take. The OS share sheet when the browser has one
// (local, rule 5: nothing leaves the device but through the app the member
// picks), else the line on the clipboard with a toast that says so, else the
// line shown to copy by hand. The link is the page under the band
// (/b/{slug}/…): signed in it opens the page, signed out the sign-in keeps
// the path and returns there.

/** The Delen button: data-share marks it for the sheet proxies and the tests. */
export const shareButton = (attrs: string, cls = 'sm', label = t('delen.label')) =>
  `<button type="button" class="${cls}" data-share ${attrs} data-tip="${esc(t('delen.tip'))}">${icon('share')} ${label}</button>`;

/** The absolute link of an app path, under this tab's band. */
export const shareUrl = (path: string) => location.origin + pagePath(path);

/** Hand line and link to the share sheet, or copy them. */
export const delen = (line: string, path: string, title = 'Akkoord') => shareLink(line, shareUrl(path), title);

/** The same with an absolute link that is not an app page (a group link, G22). */
export async function shareLink(line: string, url: string, title = 'Akkoord') {
  const text = shareText(line, url);
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title, text }); return }
    catch (e) { if ((e as DOMException)?.name === 'AbortError') return }
  }
  if (await copy(text)) { toast(t('delen.copied'), 5000, 'nod'); return }
  await modal({ title: t('delen.copyTitle'), icon: 'share', note: `<span class="selectall">${esc(text)}</span>`, ok: t('delen.done') });
}
