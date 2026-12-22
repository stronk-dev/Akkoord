import { esc, formDialog, nav } from './core.ts';
import { locale, t, tn } from './i18n.ts';
import { icon } from './icons.ts';
import { coverHtml, type Release } from './releases.ts';
import { shareRelease } from './releaseinfo.ts';
import { previewLinks } from './releasesecret.ts';
import { listensLine } from './cijfers.ts';

const moment = (at: number) => new Date(at).toLocaleString(locale(), {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

// The owner's status line: since when, the notices sent and the people who
// listened (E83, cijfers.ts). listens false: a list that shows no count.
export function releaseStatus(x: Release, listens = true) {
  if (!x.mine || !x.released_at) return '';
  const parts = [t('released.since', { when: moment(x.released_at) })];
  if (x.told_count !== undefined) parts.push(tn('released.notices', x.told_count));
  if (listens && x.listened !== undefined) parts.push(listensLine(x));
  return `<span class="small" data-release-status${x.listened !== undefined && listens ? ` data-listened="${x.listened}"` : ''}>${esc(parts.join(' · '))}</span>`;
}

function confirmation(x: Release) {
  const planned = !!x.release_at;
  const title = x.title, when = planned ? moment(x.release_at!) : '';
  const headline = !planned ? t('released.now', { title }) : x.premiere ? t('released.premiere', { when }) : t('released.ready', { title, when });
  const lines: string[] = [];
  if (x.listeners) {
    const { aanhang, followers: n } = x.listeners;
    const followers = tn('plays.followers', n);
    const listeners = x.card ? followers : t('released.split', { n: aanhang, followers });
    if (!aanhang && !n) {
      lines.push(esc(x.card ? t('released.solo') : t('released.empty')));
    } else if (planned) {
      lines.push(esc(t('released.then', { listeners })));
    } else {
      lines.push(`<strong>${esc(tn('released.people', aanhang+n))}</strong> ${esc(listeners)}.`);
    }
  }
  if (planned) {
    if (x.premiere) lines.push(t('released.host'));
    lines.push(x.card ? t('released.alone') : t('released.before'));
  } else if (x.audience !== 'aanhang') lines.push(t('released.listed'));
  return `<h3>${esc(headline)}</h3><p>${lines.join(' ')}</p>`;
}

// Retain the successful release and its next steps until the publisher
// chooses where to go. A share or private preview never happens by itself.
export function releaseDone(x: Release): void {
  if (document.getElementById('relDone')) return;
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg';
  d.id = 'relDone';
  const canPreview = !x.video_locked && !x.take_gone && !x.hidden;
  const previewFirst = !!x.release_at && !x.premiere && canPreview;
  const share = `<button type="button" class="${previewFirst ? '' : 'pri'}" data-done-share>${icon('share')} ${t('setlist.share')}</button>`;
  const secret = canPreview ? `<button type="button" class="${previewFirst ? 'pri' : ''}" data-done-secret aria-expanded="false">${icon('key')} ${t('released.secret')}</button>` : '';
  d.innerHTML = `<h2>${t('publish.action')}</h2>
    <div class="ovBody"><div class="doneArt"><span class="doneSeal${x.release_at ? ' planned' : ''}">${icon(x.release_at ? 'calendar' : 'check')}</span>${coverHtml(x,64)}</div>
    ${confirmation(x)}
    <div class="doneActions">${previewFirst ? secret + share : share + secret}
      <button type="button" data-done-page>${x.premiere ? t('released.open') : t('firstcard.goRelease')} ${icon('right')}</button>
    </div>
    ${previewFirst ? `<p class="small">${t('released.tip')}</p>` : ''}
    <section hidden></section></div>`;
  d.querySelector<HTMLButtonElement>('[data-done-share]')!.onclick = () => { d.close(); shareRelease(x) };
  d.querySelector<HTMLButtonElement>('[data-done-page]')!.onclick = () => { d.close(); nav(x.page) };
  const button = d.querySelector<HTMLButtonElement>('[data-done-secret]');
  if (button) button.onclick = () => {
    const panel = d.querySelector('section')!;
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden && !panel.childElementCount) void previewLinks(panel,x,true);
  };
  document.body.append(d);
  d.onclose = () => d.remove();
  show();
  d.querySelector<HTMLButtonElement>('.ovClose')!.setAttribute('data-done-close','');
}
