import { serverProblem } from './serverproblem.ts';
import { t as tx } from './i18n.ts';
// The musician publishes as a person, independently of the active band.
import { api, arm, bp, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { coverHtml, releaseDialog, type Release } from './releases.ts';
import { channelLog, postItem, type Post } from './kanaal.ts';
import { summary, playsLine, type BandNumbers } from './cijfers.ts';

export interface CardChannel {
  releases: Release[];
  channel_posts: Post[];
  public_url?: string;
}
interface MyChannel extends CardChannel {
  settings: { on: boolean; photo: boolean; indexable: boolean };
  pages_on: boolean;
  covers_on: boolean;
}
interface Upload { upload: boolean; shareable: boolean; id: number; name: string; day: string }

const webLink = (path?: string) => path ? `<a class="btn sm" href="${esc(path)}" target="_blank" rel="noopener">${icon('globe')} ${tx('firstchannel.public')}</a>` : '';
const posts = (items: Post[]) => items.length ? `<section><h3>${tx('firstchannel.posts')}</h3><ul class="knlist">${items.map(postItem).join('')}</ul></section>` : '';

export function cardMusic(c: CardChannel) {
  const visible = c.releases.filter(x => !!x.audio && !x.hidden);
  if (!c.public_url && !visible.length && !c.channel_posts.length) return '';
  return `<section class="mpchannel" id="mpChannel" aria-label="${esc(tx('firstchannel.channel'))}">${webLink(c.public_url)}
    ${visible.length ? `<section><div class="row"><h3>${tx('firstchannel.listen')}</h3><button data-channel-play>${icon('play')} ${tx('firstchannel.play')}</button></div>${visible.map(x => `<div class="mptrack" data-release="${x.id}">${coverHtml(x)}
      <span class="grow"><a href="${esc(x.page)}"><b>${esc(x.title)}</b></a></span>
      <audio controls preload="none" aria-label="${esc(x.title)}" src="${esc(bp(x.audio!))}"></audio></div>`).join('')}</section>` : ''}
    ${posts(c.channel_posts)}</section>`;
}

const generations = new WeakMap<HTMLElement, number>();
export async function publishPanel(el: HTMLElement, on: boolean, recordings: Upload[]) {
  const turn = (generations.get(el) ?? 0) + 1;
  generations.set(el, turn);
  el.hidden = !on;
  if (!on) {
    el.replaceChildren();
    return;
  }
  const [ch, nr] = await Promise.all([
    api<MyChannel>('GET', '/api/me/releases', undefined, true),
    api<BandNumbers>('GET', '/api/me/numbers', undefined, true),
  ]);
  if (!el.isConnected || generations.get(el) !== turn) return;
  if (!ch.ok) { el.textContent = tx('firstchannel.load'); return }
  const c = ch.j, p = c.settings, nums = nr.ok ? nr.j : null, stats = nums && summary(nums);
  const target = location.hash.match(/^#mkChannel-(\d+)$/);
  const wanted = target ? Number(target[1]) : 0;
  const available = recordings.filter(x => x.upload && x.shareable && !c.releases.some(r => r.recording === x.id));
  const refresh = () => publishPanel(el, true, recordings);
  const checked = (v: boolean) => v ? ' checked' : '';
  const previous = el.querySelector<HTMLFormElement>('#mkCompose');
  const draft = previous && new FormData(previous);
  el.innerHTML = `<div><h3>${tx('firstchannel.mine')}</h3>
    ${stats ? `<p class="small" id="mkNumbers">${tx('firstchannel.private')} · ${stats.followers} · ${stats.week}</p>` : ''}
    </div>
    <section><h3>${tx('firstchannel.releases')}</h3>
      ${available.length ? `<form id="mkPublish">
        <label class="field">${tx('firstchannel.own')}<select name="recording">${available.map(x => `<option value="${x.id}"${x.id === wanted ? ' selected' : ''}>${esc(x.name)} · ${esc(x.day)}</option>`).join('')}</select></label>
        <div class="mpacts"><button class="pri">${icon('send')} ${tx('firstchannel.publish')}</button><a class="btn sm" href="/ik/opnames">${tx('firstchannel.go')}</a></div>
        </form>` : `<p class="small">${recordings.some(x => x.upload && !x.shareable) ? tx('firstchannel.wait') : tx('firstchannel.pick')}</p><a class="btn sm" href="/ik/opnames">${icon('upload')} ${tx('firstchannel.add')}</a>`}
      ${c.releases.map(x => `<div class="mptrack" data-release="${x.id}">
        ${coverHtml(x, 44)}<span class="grow">${x.hidden || !x.audio ? `<b>${esc(x.title)}</b> · ${tx('firstchannel.hidden')}` : `<a href="${esc(x.page)}"><b>${esc(x.title)}</b></a>`}
        <br><small>${x.public_url ? tx('firstchannel.everyone') : tx('firstchannel.signed')}${nums ? ' · ' + playsLine(nums.releases.find(r => r.id === x.id), nums.week) : ''}</small></span>
        <div class="mpacts"><button type="button" class="sm" data-edit="${x.id}">${tx('firstchannel.edit')}</button><button type="button" class="sm" data-withdraw="${x.id}">${tx('firstchannel.withdraw')}</button></div>
      </div>`).join('')}
    </section>
    <form id="mkCompose">
      <label class="field"><b>${tx('firstchannel.compose')}</b><textarea name="body" rows="3" maxlength="2000" required placeholder="${esc(tx('firstchannel.prompt'))}"></textarea></label>
      <label class="field">${tx('firstchannel.for')}<select name="audience"><option value="scene">${tx('firstchannel.users')}</option>${c.public_url ? `<option value="public">${tx('firstchannel.web')}</option>` : ''}</select></label>
      <label class="check"><input type="checkbox" name="replies">${tx('firstchannel.replies')}</label>
      <div class="mpacts"><button class="pri">${icon('send')} ${tx('firstchannel.post')}</button></div>
    </form>
    ${c.pages_on || p.on ? `<section>${webLink(c.public_url)}
      <details id="mkPublic"><summary>${tx('firstchannel.public')} · ${c.public_url ? tx('firstchannel.on') : tx('firstchannel.off')}</summary>
        <form><p class="small">${tx('firstchannel.audience')}</p>
        <label class="check"><input type="checkbox" name="on"${checked(p.on)}>${tx('firstchannel.enable')}</label>
        <label class="check"><input type="checkbox" name="photo"${checked(p.photo)}>${tx('firstchannel.photo')}</label>
        <label class="check"><input type="checkbox" name="indexable"${checked(p.indexable)}>${tx('firstchannel.index')}</label>
        <button>${tx('firstchannel.save')}</button></form>
      </details></section>` : ''}
    ${posts(c.channel_posts)}
    ${c.channel_posts.length ? `<details class="knlog" id="mkLog"><summary>${tx('firstchannel.log')}</summary><div class="small">${tx('firstguide.loading')}</div></details>` : ''}`;
  channelLog(el, '/api/me/posts/log');
  const publish = el.querySelector<HTMLFormElement>('#mkPublish');
  if (publish) publish.onsubmit = async e => {
    e.preventDefault();
    const rec = available.find(x => x.id === Number(new FormData(publish).get('recording')));
    if (rec && await releaseDialog(rec, undefined, c.covers_on, c.public_url, true)) void refresh();
  };
  for (const b of el.querySelectorAll<HTMLButtonElement>('[data-edit]')) b.onclick = async () => {
    const x = c.releases.find(x => x.id === Number(b.dataset.edit))!;
    if (await releaseDialog({ id: x.media_id ?? x.recording!, name: x.title, day: x.day }, x, c.covers_on, c.public_url, true)) void refresh();
  };
  for (const b of el.querySelectorAll<HTMLButtonElement>('[data-withdraw]')) b.onclick = () => arm(b, tx('firstchannel.really'), async () => {
    const r = await api('PUT', `/api/me/releases/${b.dataset.withdraw}`, { state: 'withdrawn' });
    if (r.ok) { toast(tx('firstchannel.withdrawn'), 4000, 'nod'); void refresh() }
    else toast(tx('firstchannel.failed'), 4000, 'shake');
  });
  const compose = el.querySelector<HTMLFormElement>('#mkCompose')!;
  if (draft) {
    compose.querySelector('textarea')!.value = String(draft.get('body') ?? '');
    compose.querySelector<HTMLInputElement>('[name=replies]')!.checked = draft.has('replies');
    if (c.public_url) compose.querySelector('select')!.value = String(draft.get('audience'));
  }
  compose.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(compose), b = compose.querySelector('button')!;
    b.disabled = true;
    const r = await api<{ lyrics?: boolean; message?: string }>('POST', '/api/me/posts', { body: f.get('body'), audience: f.get('audience'), replies: f.has('replies') ? 'on' : 'off' }, true);
    b.disabled = false;
    if (r.ok) { toast(tx('firstchannel.posted'), 3500, 'nod'); compose.reset(); void refresh() }
    else toast(r.j?.lyrics ? tx('firstchannel.lyrics') : serverProblem(r.j) ?? tx('firstchannel.error'), 5000, 'shake');
  };
  const page = el.querySelector<HTMLFormElement>('#mkPublic form');
  if (page) page.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(page);
    const r = await api<{ lyrics?: boolean }>('PUT', '/api/me/muzikantkaart/public', { on: f.has('on'), photo: f.has('photo'), indexable: f.has('indexable') }, true);
    if (!r.ok) { toast(r.j?.lyrics ? tx('firstchannel.cardLyrics') : tx('firstchannel.saveError'), 4500, 'shake'); return }
    toast(f.has('on') ? tx('firstchannel.visible') : tx('firstchannel.paused'), 4000, 'nod');
    void refresh();
  };
  if (turn === 1 && location.hash.startsWith('#mkChannel')) {
    const release = c.releases.find(x => x.recording === wanted);
    const focus = release && el.querySelector<HTMLElement>(`[data-release="${release.id}"]`);
    (focus || el).scrollIntoView({ block: 'start' });
  }
}
