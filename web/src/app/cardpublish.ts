import { serverProblem } from './serverproblem.ts';
import { t as tx, tn } from './i18n.ts';
// The musician publishes as a person, independently of the active band.
import { api, app, bp, esc, toast } from './core.ts';
import { previewHtml } from './preview.ts';
import { locale } from './i18n.ts';
import { icon } from './icons.ts';
import { coverHtml, type Release } from './releases.ts';
import { channelLog, postItem, type Post } from './kanaal.ts';
import { followersLine, type BandNumbers } from './cijfers.ts';

export interface CardChannel {
  releases: Release[];
  channel_posts: Post[];
  public_url?: string;
}
export interface MyChannel extends CardChannel {
  settings: { on: boolean; photo: boolean; indexable: boolean; ask: boolean; follow: boolean };
  pages_on: boolean;
  covers_on: boolean;
  mail_follow?: boolean; // the server's use is on (Volgen per e-mail, M64)
  mail_followers?: number; // a count, never who
}

const webLink = (path?: string) => path ? `<a class="btn sm" href="${esc(path)}" target="_blank" rel="noopener">${icon('globe')} ${tx('firstchannel.public')}</a>` : '';
const posts = (items: Post[]) => items.length ? `<section><h3>${tx('firstchannel.posts')}</h3><ul class="knlist">${items.map(postItem).join('')}</ul></section>` : '';

export function cardMusic(c: CardChannel) {
  const visible = c.releases.filter(x => !!x.audio && !x.hidden);
  if (!c.public_url && !visible.length && !c.channel_posts.length) return '';
  return `<section class="mpchannel" id="mpChannel" aria-label="${esc(tx('firstchannel.channel'))}">${webLink(c.public_url)}
    ${visible.length ? `<section><div class="row"><h3>${tx('firstchannel.listen')}</h3><button data-channel-play>${icon('play')} ${tx('firstchannel.play')}</button></div>${visible.map(x => `<div class="mptrack" data-release="${x.id}">${coverHtml(x)}
      <span class="grow"><a href="${esc(x.page)}"><b>${esc(x.title)}</b></a></span>
      ${previewHtml(bp(x.audio!), x.title, x.band_name || tx('firstchannel.listen'), x.duration ?? 0, true)}</div>`).join('')}</section>` : ''}
    ${posts(c.channel_posts)}</section>`;
}

// Vraag deze muzikant (E59): what visitors of the public page asked. Only the
// musician sees it; kept 90 days or until Weghalen. No reply from here: the
// visitor left a phone number or address.
interface Question { id: number; name: string; contact: string; period?: string; body: string; at: number }
const contactLink = (c: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c) ? `<a href="mailto:${esc(c)}">${esc(c)}</a>`
  : /^[+\d][\d ()-]{5,}$/.test(c) ? `<a href="tel:${esc(c.replace(/[^\d+]/g, ''))}">${esc(c)}</a>` : esc(c);
function asked(qs: Question[], on: boolean) {
  const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
  return `<section id="mkVragen" aria-labelledby="mkVragenH"><h3 id="mkVragenH">${tx('cardask.h')}${qs.length ? ` (${qs.length})` : ''}</h3>
    <p class="small">${tx(on ? 'cardask.intro' : 'cardask.off')}</p>
    ${qs.length ? `<ul class="mkqs">${qs.map(q => `<li data-question="${q.id}"><div><b>${esc(q.name)}</b> · ${contactLink(q.contact)} <span class="small">· ${esc(day(q.at))}</span></div>
      ${q.period ? `<div class="small">${tx('cardask.when')}: ${esc(q.period)}</div>` : ''}<p>${esc(q.body)}</p>
      <button class="sm" data-q-remove="${q.id}">${icon('x')} ${tx('cardask.remove')}</button></li>`).join('')}</ul>` : `<p class="small" id="mkVragenNone">${tx('cardask.none')}</p>`}</section>`;
}

const generations = new WeakMap<HTMLElement, number>();
export async function publishPanel(el: HTMLElement, on: boolean) {
  const account = app.me?.account;
  const turn = (generations.get(el) ?? 0) + 1;
  generations.set(el, turn);
  el.hidden = !on;
  if (!on) {
    el.replaceChildren();
    return;
  }
  const [ch, nr, qs] = await Promise.all([
    api<MyChannel>('GET', '/api/me/releases', undefined, true),
    api<BandNumbers>('GET', '/api/me/numbers', undefined, true),
    api<{ questions: Question[] }>('GET', '/api/me/muzikantkaart/vragen', undefined, true),
  ]);
  if (!el.isConnected || generations.get(el) !== turn || account !== app.me?.account) return;
  if (!ch.ok) { el.textContent = tx('firstchannel.load'); return }
  const c = ch.j, p = c.settings, nums = nr.ok ? nr.j : null, questions = qs.ok ? qs.j.questions : [];
  const refresh = () => publishPanel(el, true);
  const checked = (v: boolean) => v ? ' checked' : '';
  const previous = el.querySelector<HTMLFormElement>('#mkCompose');
  const draft = previous && new FormData(previous);
  el.innerHTML = `<div><h3>${tx('firstchannel.mine')}</h3>
    ${nums ? `<p class="small" id="mkNumbers">${tx('firstchannel.private')} · ${followersLine(nums)}</p>` : ''}
    </div>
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
        <label class="check"><input type="checkbox" name="ask"${checked(p.ask)}>${tx('cardask.toggle')}</label>
        ${c.mail_follow ? `<label class="check"><input type="checkbox" name="follow"${checked(p.follow)}>${tx('cardfollow.toggle')}</label>` : ''}
        <button>${tx('firstchannel.save')}</button></form>
        ${c.mail_follow && c.public_url ? `<p class="small" id="mkFollowers" data-follow-count="${c.mail_followers ?? 0}"><b>${esc(tn('cardfollow.count', c.mail_followers ?? 0, { n: c.mail_followers ?? 0 }))}</b> ${tx(p.follow ? 'cardfollow.note' : 'cardfollow.off')}</p>` : ''}
      </details></section>` : ''}
    ${c.public_url || questions.length ? asked(questions, p.ask) : ''}
    ${posts(c.channel_posts)}
    ${c.channel_posts.length ? `<details class="knlog" id="mkLog"><summary>${tx('firstchannel.log')}</summary><div class="small">${tx('firstguide.loading')}</div></details>` : ''}`;
  channelLog(el, '/api/me/posts/log');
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
    const r = await api<{ lyrics?: boolean }>('PUT', '/api/me/muzikantkaart/public', { on: f.has('on'), photo: f.has('photo'), indexable: f.has('indexable'), ask: f.has('ask'), ...(c.mail_follow ? { follow: f.has('follow') } : {}) }, true);
    if (!r.ok) { toast(r.j?.lyrics ? tx('firstchannel.cardLyrics') : tx('firstchannel.saveError'), 4500, 'shake'); return }
    toast(f.has('on') ? tx('firstchannel.visible') : tx('firstchannel.paused'), 4000, 'nod');
    void refresh();
  };
  el.querySelectorAll<HTMLButtonElement>('[data-q-remove]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const r = await api('DELETE', '/api/me/muzikantkaart/vragen/' + b.dataset.qRemove, undefined, true);
    if (!r.ok && r.status !== 404) { b.disabled = false; toast(tx('cardask.removeError'), 4000, 'shake'); return }
    toast(tx('cardask.removed'), 3000, 'nod');
    void refresh();
  });
  if (turn === 1 && location.hash === '#mkPosts') el.scrollIntoView({ block: 'start' });
  if (turn === 1 && location.hash === '#mkVragen') el.querySelector('#mkVragen')?.scrollIntoView({ block: 'start' });
}
