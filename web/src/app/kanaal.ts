import { serverProblem } from './serverproblem.ts';
import { locale, localizeLabel, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { t as pubText } from './i18n.ts';
// A band's channel (DESIGN §7.0.5, docs/SOCIAL.md §6): the band writes short
// posts; anyone signed in whom the post reaches replies at once. The band
// moderates: a lid hides a reply, switches replies on, to the aanhang or off
// in one tap, blocks a person; anyone reports a post or reply (Melden).
//
//   bandChannel(el, band)      Band posts on a band's page: the composer (a lid
//                              of that band), its posts and its releases
//   showPost(main, band, id)   a post with its replies: /scene/bands/{band}/bericht/{id}
//
// Journey: Anna (lid of De Wolven) writes "Nieuwe drummer gezocht" on the
// band's page under Berichten van de band, for everyone signed in, as the band. Olga, who
// plays in another band and joined last week, opens the post and replies
// at once ("Olga · De Kraaien"). The lids get one bell line per post per
// hour. Someone replies rudely: a lid taps Verbergen (others see "Verborgen
// door de band", the writer still sees the text and why), Blokkeren, or
// switches Reacties to Uit; any reader can Melden. Nothing is counted: no
// numbers of replies, readers or followers anywhere.

import { $, api, esc, toast, owner } from './core.ts';
import { sceneOwner } from './drafts.ts';
import { bindComposer, sent } from './composer.ts';
import { deleteLater, deleting } from './undo.ts';
import { icon } from './icons.ts';
import { bandReleases } from './releases.ts';
import { reportButton, reportContext, blockPerson } from './report.ts';

export interface Post {
  card?: number;
  id: number; band: number; band_name: string; message: number; author: string; as_band?: boolean; body: string; hidden?: boolean;
  at: number; edited_at?: number; audience: 'aanhang' | 'scene' | 'public'; replies: 'on' | 'aanhang' | 'off'; may_reply: boolean; lid?: boolean;
  release?: { id: number; title: string; page: string }; page: string;
  /** Its page without an account (/p/{slug}/bericht/{id}), while it shows there. */
  public?: string;
}
export interface Reply {
  id: number; member?: number; author: string; body: string; at: number; edited_at?: number; mine?: boolean;
  hidden?: boolean; reason?: string; moderated?: boolean; blocked?: boolean;
}

const AUD: Record<string, string> = uiTable(() => ({ aanhang: uiText('talk.audAanhang'), scene: uiText('firstchannel.users'), public: uiText('firstchannel.web') }));
let PUBLIC_ON: string;
localizeLabel(() => { PUBLIC_ON = uiText('uiOverleg.ookOpJullieOpenbareBandpagina') });
let PUBLIC_OFF: string;
localizeLabel(() => { PUBLIC_OFF = uiText('uiOverleg.jullieOpenbareBandpaginaStaatUit') });
const REPLIES: [Post['replies'], string, string][] = uiTable(() => ([
  ['on', uiText('landing.whoIedereen'), uiText('uiOverleg.iedereenDieHetBerichtZiet')],
  ['aanhang', uiText('gigsub.fan'), uiText('uiOverleg.alleenJullieBandEnJullie')],
  ['off', uiText('firstday.off'), uiText('uiOverleg.niemandBuitenDeBandReageert')],
]));

const CSS = `
.kncompose{display:grid;gap:8px;border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--card)}
.kncompose textarea,.knreply textarea{width:100%;font:inherit;min-height:72px;resize:vertical}
.kncompose .row,.knreply .row{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:center}
.kncompose select{max-width:100%}
.knlist{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.knlist>li{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--card);display:grid;gap:4px;min-width:0}
.knlist .knbody{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
.knlist .knmeta{display:flex;gap:6px 10px;flex-wrap:wrap;align-items:center}
.knlist .knmeta a{color:inherit}
.knpost{display:grid;gap:10px}
.knpost .knbody{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:16px}
.knacts{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.knseg{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}
.knseg button{border:0;border-radius:0;min-height:30px;padding:0 12px;background:none}
.knseg button[aria-pressed=true]{background:var(--accent-soft,#e8e2d6);font-weight:700}
.knreplies{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.knreplies>li{border-left:3px solid var(--line);padding:4px 0 4px 10px;display:grid;gap:2px;min-width:0}
.knreplies>li.hid{opacity:.75}
.knreplies .knbody{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
.knreplies .knacts button{min-height:28px}
.knlog summary{cursor:pointer}
.knlog ul{margin:6px 0 0;padding-left:18px}
`;
function css() {
  if (document.getElementById('kanaalCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'kanaalCss', textContent: CSS }));
}

const when = (ms: number) => new Date(ms).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const clip = (s: string, n: number) => [...s].length > n ? [...s].slice(0, n).join('') + '…' : s;

/** Band posts on a band's page: the composer for a lid of this band, the posts
 *  the viewer may see. The releases lead the page. Resolves the band's name, or null
 *  when nothing of the band is visible. */
export async function bandChannel(el: HTMLElement, band: number, workspace = false): Promise<{ name: string; followed?: boolean; own?: boolean } | null> {
  css();
  const r = await api<{ name: string; posts: Post[]; may_post: boolean; followed?: boolean; own?: boolean; public_page?: string }>('GET', `/api/directory/${band}/channel`, undefined, true);
  if (!r.ok) { el.textContent = workspace ? uiText('uiOverleg.berichtenLadenLukteNiet') : ''; return null }
  const { posts, may_post } = r.j, pubPage = r.j.public_page ?? '';
  const rel = document.createElement('div');
  if (!workspace) await bandReleases(rel, band);
  const who = { name: r.j.name, followed: r.j.followed, own: r.j.own };
  if (!workspace && !posts.length && !may_post && !rel.innerHTML) { el.innerHTML = ''; return who }
  const prefix = workspace ? 'bk' : 'kn';
  el.innerHTML = `<section id="${prefix}Channel" aria-labelledby="${workspace ? 'kanaalH' : 'knH'}">${workspace ? '' : `<h3 id="knH">${icon('chat')} ${pubText('publish.bandPosts')}</h3>`}
    ${may_post ? workspace ? composerHtml(pubPage) : `<a class="btn sm" href="/band/bandpagina#knCompose">${uiText('uiOverleg.berichtPlaatsenOpDeBandpagina')}</a>` : ''}
    ${posts.length ? `<ul class="knlist" id="${prefix}Posts" tabindex="-1">${posts.map(postItem).join('')}</ul>` : `<p class="small" id="${prefix}None" tabindex="-1">${may_post ? uiText('uiOverleg.nogGeenBerichtenKiesVoor') : uiText('talk.noMessages')}</p>`}
    ${may_post ? `<details class="knlog" id="${prefix}Log"><summary class="small">${pubText('publish.log')}</summary><div class="small">${uiText('firstguide.loading')}</div></details>` : ''}
    </section>`;
  el.prepend(...rel.childNodes);
  if (may_post && workspace) wireComposer(el, band);
  else if (may_post) channelLog(el, '/api/band/posts/log');
  // From Band → Bandpagina: Bericht plaatsen lands on the composer, Berichten bekijken on the posts.
  const at = location.hash === '#knCompose' && may_post ? el.querySelector<HTMLElement>('#knCompose') : location.hash === '#knChannel' ? el.querySelector<HTMLElement>('#knChannel') : null;
  if (at) requestAnimationFrame(() => { at.scrollIntoView({ block: 'start' }); at.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true }) });
  return who;
}

function composerHtml(pubPage: string) {
  return `<form class="kncompose" id="knCompose" novalidate>
    <label class="dlgf"><span>${uiText('uiOverleg.nieuwBerichtVanDeBand')}</span><textarea name="body" maxlength="2000" rows="3" placeholder="${uiAttribute('uiOverleg.eenOptredenEenVraagNieuws')}" required></textarea>
      <span class="small">${uiText('uiOverleg.geenSongtekstIedereenDieHet')}</span></label>
    <div class="row">
      <label class="small">${uiText('firstchannel.for')} <select name="audience" id="knAudience"><option value="aanhang">${AUD.aanhang}</option><option value="scene">${AUD.scene}</option><option value="public">${AUD.public}</option></select></label>
      <label class="small">${uiText('uiOverleg.reacties')} <select name="replies">${REPLIES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <label class="check small"><input type="checkbox" name="as_band" checked> ${uiText('uiOverleg.alsDeBandZonderJe')}</label>
      <button class="pri sm" id="knSend">${icon('send')} ${uiText('firstchannel.post')}</button>
    </div>
    <p class="small" id="knPublicNote" data-on="${pubPage ? '1' : ''}" hidden>${icon(pubPage ? 'globe' : 'lock')} ${pubPage ? PUBLIC_ON : PUBLIC_OFF}</p></form>`;
}

export function postItem(p: Post) {
  css();
  if (deleting(`/api/band/posts/${p.id}`) || deleting(`/api/me/posts/${p.id}`)) return ''; // waiting for its Ongedaan maken
  return `<li data-post="${p.id}"><span class="knmeta small"><b>${esc(p.author)}</b> · ${esc(when(p.at))}${p.audience === 'aanhang' ? ` · ${icon('eye')} ${AUD.aanhang}` : ''}${p.replies === 'off' ? ` ${uiText('uiOverleg.reactiesUit')}` : ''}</span>
    ${p.hidden ? `<p class="knbody small"><i>${uiText('uiOverleg.verborgenDoorBeheer')}</i></p>` : `<p class="knbody">${esc(clip(p.body, 280))}</p>`}
    <span class="knmeta small">${p.release ? `<a href="${esc(p.release.page)}">${icon('send')} ${esc(p.release.title)}</a>` : ''}${p.public ? `<a href="${esc(p.public)}" class="knpublic" target="_blank" rel="noopener">${icon('globe')} ${uiText('firstchannel.everyone')}</a>` : ''}<a href="${esc(p.page)}" class="knopen">${icon('reply')} ${p.may_reply ? uiText('channel.readAndReply') : uiText('uiOverleg.lezen')}</a></span></li>`;
}

function wireComposer(el: HTMLElement, band: number) {
  const f = el.querySelector<HTMLFormElement>('#knCompose')!;
  const aud = f.elements.namedItem('audience') as HTMLSelectElement, note = f.querySelector<HTMLElement>('#knPublicNote')!;
  aud.onchange = () => { note.hidden = aud.value !== 'public' };
  // One composer (W37): a half post survives a reload or a band switch (W54). No mentions: the readers are followers, not people the band tells.
  const bodyField = f.elements.namedItem('body') as HTMLTextAreaElement, postDraft = { kind: 'post' as const, id: band };
  bindComposer(bodyField, { draft: postDraft });
  f.onsubmit = async e => {
    e.preventDefault();
    const body = (f.elements.namedItem('body') as HTMLTextAreaElement).value.trim();
    if (!body) { toast(uiText('uiOverleg.schrijfEerstIets'), 4000, 'shake'); return }
    const btn = $('knSend') as HTMLButtonElement;
    btn.disabled = true;
    const r = await api<Post & { lyrics?: boolean; reach?: string; message?: string; limit?: boolean }>('POST', '/api/band/posts', {
      body, audience: (f.elements.namedItem('audience') as HTMLSelectElement).value, replies: (f.elements.namedItem('replies') as HTMLSelectElement).value,
      as_band: (f.elements.namedItem('as_band') as HTMLInputElement).checked,
    });
    btn.disabled = false;
    if (!r.ok) {
      toast(serverProblem(r.j) ?? (r.j?.lyrics ? uiText('uiOverleg.geenSongtekstInEenOpenbaar') : r.j?.limit ? uiText('uiOverleg.genoegBerichtenVoorVandaagMorgen') : uiText('uiOverleg.plaatsenLukteNiet')), 6000, 'shake');
      return;
    }
    sent(bodyField, postDraft);
    toast(r.j.public ? uiText('uiOverleg.geplaatstOokOpJullieOpenbare') : uiText('channel.posted'), 3000, 'nod');
    bandChannel(el, band, true);
  };
  channelLog(el, '/api/band/posts/log');
}

export function channelLog(el: HTMLElement, path: string) {
  const log = el.querySelector<HTMLDetailsElement>('.knlog');
  log?.addEventListener('toggle', async () => {
    if (!log.open) return;
    const r = await api<{ log: { at: number; actor: string; action: string; reason?: string; snapshot?: string }[] }>('GET', path, undefined, true);
    const box = log.querySelector('div')!;
    if (!r.ok) { box.textContent = uiText('uiOverleg.hetLogboekIsErAlleen'); return }
    const what: Record<string, string> = { verborgen: uiText('uiOverleg.verborgEenReactie'), teruggezet: uiText('uiOverleg.zetteEenReactieTerug'), verwijderd: uiText('uiOverleg.verwijderdeEenBericht'),
      'reacties-on': uiText('uiOverleg.zetteReactiesAan'), 'reacties-aanhang': uiText('uiOverleg.zetteReactiesOpAlleenAanhang'), 'reacties-off': uiText('uiOverleg.zetteReactiesUit') };
    box.innerHTML = r.j.log.length ? `<ul>${r.j.log.map(x => `<li>${esc(when(x.at))}: <b>${esc(x.actor)}</b> ${esc(what[x.action] ?? x.action)}${x.snapshot ? `: “${esc(clip(x.snapshot, 80))}”` : ''}${x.reason ? ` (${esc(x.reason)})` : ''}</li>`).join('')}</ul>` : uiText('uiOverleg.nogNietsGebeurd');
  });
}

// ---------- the post page ----------

/** A post with its replies: /scene/bands/{band}/bericht/{id}. */
export async function showPost(main: HTMLElement, band: number, id: number, card = 0) {
  css();
  const backTo = card ? `/scene/muzikanten/${card}` : `/scene/bands/${band}`;
  const r = await api<{ post: Post; replies: Reply[] }>('GET', `/api/posts/${id}`, undefined, true);
  if (!r.ok || r.j.post.band !== band || (r.j.post.card ?? 0) !== card) {
    document.title = 'Bericht · Akkoord';
    main.innerHTML = `<header><a class="sm btn tkback" href="${backTo}" aria-label="${uiAttribute('venue.back')}">${icon('back')}</a><h2>${uiText('firstcard.message')}</h2></header>
      <p class="tkpanel" id="knGone">${uiText('uiOverleg.ditBerichtBestaatNietMeer')}</p>`;
    return;
  }
  const { post: p, replies } = r.j;
  document.title = `${p.band_name} · ${pubText('publish.bandPosts')} · Akkoord`;
  const earlier = replies.filter(x => !x.hidden && !x.moderated && !x.blocked).map(x => ({ id: x.id, who: x.author, text: x.body }));
  replies.forEach((x, i) => reportContext('message', x.id, { label: x.author, earlier: earlier.filter(e => replies.findIndex(y => y.id === e.id) < i) }));
  const closed = card ? uiText('uiOverleg.reactiesStaanUitVoorDit') : p.replies === 'off' ? uiText('uiOverleg.deBandHeeftReactiesOp') : uiText('uiOverleg.reagerenKanHierAlleenVoor');
  main.innerHTML = `<header><a class="sm btn tkback" href="${backTo}" aria-label="${uiAttribute('uiOverleg.terugNaar')} ${esc(p.band_name)}">${icon('back')}</a><h2>${esc(p.band_name)}</h2></header>
    <div class="tkpanel knpost" id="knPost" data-post="${p.id}">
      <p class="knmeta small"><b id="knAuthor">${esc(p.author)}</b> · ${esc(when(p.at))}${p.edited_at ? ` · ${uiText('copy.edited')}` : ''} · ${icon('eye')} ${esc(AUD[p.audience] ?? p.audience)}</p>
      ${p.hidden ? `<p class="knbody small"><i>${uiText('uiOverleg.verborgenDoorBeheer')}</i></p>` : `<p class="knbody" id="knBody">${esc(p.body)}</p>`}
      ${p.release ? `<p class="small"><a href="${esc(p.release.page)}" id="knRelease">${icon('send')} ${esc(p.release.title)}</a></p>` : ''}
      ${p.public ? `<p class="small"><a href="${esc(p.public)}" id="knPublic" target="_blank" rel="noopener">${icon('globe')} ${uiText('uiOverleg.openbarePaginaVanDitBericht')}</a> ${uiText('uiOverleg.zonderReactiesVoorIedereen')}</p>` : ''}
      <div class="knacts">${p.lid ? `<span class="small">${uiText('uiOverleg.reacties')}</span><span class="knseg" role="group" aria-label="${uiAttribute('uiOverleg.wieMagReageren')}" id="knReplies">${REPLIES.filter(([k]) => !card || k !== "aanhang").map(([k, l, tip]) => `<button type="button" data-replies="${k}" aria-pressed="${p.replies === k}" data-tip="${esc(card && k === "off" ? uiText('uiOverleg.alleenJijKuntReageren') : tip)}">${l}</button>`).join('')}</span>
        <button type="button" class="sm" data-a="edit">${icon('pencil')} ${uiText('firstchannel.edit')}</button><button type="button" class="sm" data-a="delete">${icon('x')} ${uiText('firstday.delete')}</button>`
        : reportButton('message', p.message).replace('class="ctxi"', 'class="sm"')}</div>
      <h3>${uiText('uiOverleg.reacties')}</h3>
      ${replies.length ? `<ul class="knreplies" id="knReplyList">${replies.map(x => replyItem(x, p)).join('')}</ul>` : `<p class="small" id="knNoReplies">${uiText('uiOverleg.nogGeenReacties')}</p>`}
      ${p.may_reply ? `<form class="knreply" id="knReplyForm" novalidate><label class="dlgf"><span>${uiText('uiOpnames.reageren')}</span><textarea name="text" maxlength="500" rows="2" placeholder="${uiAttribute('uiOverleg.jeReactie')}" required></textarea></label>
        <div class="row"><span class="small">${uiText('uiOverleg.iedereenDieDitBerichtZiet')}</span><button class="pri sm" id="knReplySend">${icon('reply')} ${uiText('uiOpnames.reageren')}</button></div></form>`
        : `<p class="small" id="knClosed">${closed}</p>`}
    </div>`;
  wirePost(main, p, band);
}

function replyItem(x: Reply, p: Post) {
  if (deleting(`/api/messages/${x.id}`)) return ''; // waiting for its Ongedaan maken
  const hidden = p.card ? uiText('uiOverleg.reactieVerborgen') : uiText('uiOverleg.verborgenDoorDeBand');
  const body = x.moderated ? `<i>${uiText('uiOverleg.verborgenDoorBeheer')}</i>`
    : x.blocked ? `<i>${uiText('uiOverleg.vanIemandDieJeBlokkeerde')}</i>`
    : x.hidden && !x.body ? `<i>${hidden}</i>`
    : esc(x.body);
  const note = x.hidden && x.body ? `<span class="small" data-hidden-note>${hidden}${x.reason ? `: ${esc(x.reason)}` : ''}${uiText('uiOverleg.alleenJijZietDitNog2')}</span>` : '';
  const acts: string[] = [];
  if (x.mine) acts.push(`<button type="button" class="sm" data-a="rdel">${icon('x')} ${uiText('firstday.delete')}</button>`);
  if (p.lid && !x.mine && !x.moderated) acts.push(x.hidden ? `<button type="button" class="sm" data-a="unhide">${uiText('uiLiedjes.terugzetten')}</button>` : `<button type="button" class="sm" data-a="hide">${icon('eye')} ${uiText('uiAgenda.verbergen')}</button>`);
  if (p.lid && !x.mine && x.member) acts.push(`<button type="button" class="sm" data-a="block" data-member="${x.member}" data-name="${esc(x.author)}">${icon('block')} ${uiText('request.block')}</button>`);
  if (!x.mine && !x.moderated) acts.push(reportButton('message', x.id).replace('class="ctxi"', 'class="sm"'));
  return `<li data-reply="${x.id}" class="${x.hidden || x.moderated ? 'hid' : ''}"><span class="knmeta small"><b>${esc(x.author)}</b> · ${esc(when(x.at))}${x.edited_at ? ` · ${uiText('copy.edited')}` : ''}</span>
    <p class="knbody">${body}</p>${note}<span class="knacts">${acts.join('')}</span></li>`;
}

function wirePost(main: HTMLElement, p: Post, band: number) {
  const endpoint = p.card ? '/api/me/posts' : '/api/band/posts';
  const reload = () => showPost(main, band, p.id, p.card);
  const form = main.querySelector<HTMLFormElement>('#knReplyForm');
  // A musician's own post is outside any band: its reply draft is kept under the account (W54).
  const who = p.card ? sceneOwner() : owner();
  const replyDraft = { kind: 'reply' as const, id: p.id, who };
  if (form) bindComposer(form.elements.namedItem('text') as HTMLTextAreaElement, { draft: replyDraft });
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const ta = form.elements.namedItem('text') as HTMLTextAreaElement, text = ta.value.trim();
    if (!text) { toast(uiText('uiOverleg.schrijfEerstEenReactie'), 4000, 'shake'); return }
    const btn = $('knReplySend') as HTMLButtonElement;
    btn.disabled = true;
    const r = await api<{ message?: string; replies_off?: boolean; limit?: boolean }>('POST', `/api/convs/${p.id}/messages`, { text }, true);
    btn.disabled = false;
    if (!r.ok) {
      toast(serverProblem(r.j) ?? (r.j?.replies_off ? uiText('uiOverleg.reagerenIsHierUitgezet') : r.j?.limit || r.status === 429 ? uiText('uiOverleg.evenRustigAanProbeerHet') : uiText('uiLiedjes.reagerenLukteNiet')), 6000, 'shake');
      if (r.j?.replies_off) reload();
      return;
    }
    sent(ta, replyDraft);
    reload();
  };
  main.querySelector('#knPost')!.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const seg = t.closest<HTMLButtonElement>('[data-replies]');
    if (seg) {
      const r = await api('PUT', `${endpoint}/${p.id}`, { replies: seg.dataset.replies });
      if (!r.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); return }
      toast(seg.dataset.replies === 'off' ? uiText('uiOverleg.reactiesStaanUit') : seg.dataset.replies === 'aanhang' ? uiText('uiOverleg.alleenDeBandEnDe') : uiText('uiOverleg.iedereenDieHetZietKan'), 3500, 'nod');
      reload();
      return;
    }
    const b = t.closest<HTMLButtonElement>('[data-a]');
    if (!b) return;
    const li = b.closest<HTMLElement>('[data-reply]'), rid = li ? +li.dataset.reply! : 0;
    switch (b.dataset.a) {
      case 'edit': {
        const body = (main.querySelector('#knBody')?.textContent ?? p.body);
        const ta = document.createElement('textarea');
        ta.maxLength = 2000; ta.rows = 4; ta.value = body; ta.id = 'knEdit'; ta.setAttribute('aria-label', uiText('uiOverleg.berichtBewerken'));
        const save = Object.assign(document.createElement('button'), { type: 'button', className: 'pri sm', textContent: uiText('firstcard.save'), id: 'knEditSave' });
        main.querySelector('#knBody')?.replaceWith(ta);
        b.replaceWith(save);
        ta.focus();
        save.onclick = async () => {
          const r = await api<{ lyrics?: boolean; message?: string }>('PUT', `${endpoint}/${p.id}`, { body: ta.value }, true);
          if (!r.ok) { toast(r.j?.lyrics ? uiText('uiOverleg.geenSongtekstInEenBericht') : serverProblem(r.j) ?? uiText('firstchannel.saveError'), 5000, 'shake'); return }
          reload();
        };
        return;
      }
      case 'delete': {
        // At once, with a moment to take it back (W37): the page goes back to the band, Ongedaan maken returns here.
        const here = location.pathname + location.search;
        const go = (to: string) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')) };
        deleteLater({
          path: `${endpoint}/${p.id}`, label: uiText('uiOverleg.hetBerichtEnDeReacties'),
          hide: () => go(p.card ? `/scene/muzikanten/${p.card}` : `/scene/bands/${band}`),
          restore: () => go(here),
        });
        return;
      }
      case 'hide': case 'unhide': {
        const r = await api('POST', `${p.card ? endpoint : "/api/posts"}/${p.id}/replies/${rid}/hide`, { hide: b.dataset.a === 'hide' });
        if (!r.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); return }
        toast(b.dataset.a === 'hide' ? uiText('uiOverleg.reactieVerborgen') : uiText('copy.restored'), 4000, 'nod');
        reload();
        return;
      }
      case 'rdel':
        // At once, with a moment to take it back (W37).
        deleteLater({ path: `/api/messages/${rid}`, label: uiText('undo.replyDeleted'), hide: () => li?.remove(), restore: reload, done: ok => { if (ok) reload() } });
        return;
      case 'block':
        if (await blockPerson(+b.dataset.member!, b.dataset.name!)) reload();
        return;
    }
  });
}
