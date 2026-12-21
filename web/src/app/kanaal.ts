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

import { $, api, esc, toast, arm } from './core.ts';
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

const AUD: Record<string, string> = { aanhang: 'Band en aanhang', scene: 'Iedereen die is ingelogd', public: 'Iedereen, ook zonder account' };
const PUBLIC_ON = 'Ook op jullie openbare bandpagina en in jullie RSS-feed, zonder reacties. Reageren kan alleen wie is ingelogd.';
const PUBLIC_OFF = 'Jullie openbare bandpagina staat uit (Band → Bandpagina). Tot die aan staat, zien alleen ingelogde mensen dit bericht.';
const REPLIES: [Post['replies'], string, string][] = [
  ['on', 'Iedereen', 'Iedereen die het bericht ziet kan reageren'],
  ['aanhang', 'Aanhang', 'Alleen jullie band en jullie aanhang'],
  ['off', 'Uit', 'Niemand buiten de band reageert nog'],
];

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

const when = (ms: number) => new Date(ms).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const clip = (s: string, n: number) => [...s].length > n ? [...s].slice(0, n).join('') + '…' : s;

/** Band posts on a band's page: the composer for a lid of this band, the posts
 *  the viewer may see. The releases lead the page. Resolves the band's name, or null
 *  when nothing of the band is visible. */
export async function bandChannel(el: HTMLElement, band: number, workspace = false): Promise<{ name: string; followed?: boolean; own?: boolean } | null> {
  css();
  const r = await api<{ name: string; posts: Post[]; may_post: boolean; followed?: boolean; own?: boolean; public_page?: string }>('GET', `/api/directory/${band}/channel`, undefined, true);
  if (!r.ok) { el.textContent = workspace ? 'Berichten laden lukte niet.' : ''; return null }
  const { posts, may_post } = r.j, pubPage = r.j.public_page ?? '';
  const rel = document.createElement('div');
  if (!workspace) await bandReleases(rel, band);
  const who = { name: r.j.name, followed: r.j.followed, own: r.j.own };
  if (!workspace && !posts.length && !may_post && !rel.innerHTML) { el.innerHTML = ''; return who }
  const prefix = workspace ? 'bk' : 'kn';
  el.innerHTML = `<section id="${prefix}Channel" aria-labelledby="${workspace ? 'kanaalH' : 'knH'}">${workspace ? '' : `<h3 id="knH">${icon('chat')} ${pubText('publish.bandPosts')}</h3>`}
    ${may_post ? workspace ? composerHtml(pubPage) : '<a class="btn sm" href="/band/bandpagina#knCompose">Bericht plaatsen op de bandpagina</a>' : ''}
    ${posts.length ? `<ul class="knlist" id="${prefix}Posts" tabindex="-1">${posts.map(postItem).join('')}</ul>` : `<p class="small" id="${prefix}None" tabindex="-1">${may_post ? 'Nog geen berichten. Kies voor elk bericht wie het mag lezen.' : 'Nog geen berichten.'}</p>`}
    ${may_post ? `<details class="knlog" id="${prefix}Log"><summary class="small">${pubText('publish.log')}</summary><div class="small">Laden…</div></details>` : ''}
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
    <label class="dlgf"><span>Nieuw bericht van de band</span><textarea name="body" maxlength="2000" rows="3" placeholder="Een optreden, een vraag, nieuws uit de oefenruimte…" required></textarea>
      <span class="small">Geen songtekst. Iedereen die het mag zien kan reageren, tenzij je dat hieronder uitzet.</span></label>
    <div class="row">
      <label class="small">Voor <select name="audience" id="knAudience"><option value="aanhang">${AUD.aanhang}</option><option value="scene">${AUD.scene}</option><option value="public">${AUD.public}</option></select></label>
      <label class="small">Reacties <select name="replies">${REPLIES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <label class="check small"><input type="checkbox" name="as_band" checked> Als de band (zonder je naam)</label>
      <button class="pri sm" id="knSend">${icon('send')} Plaatsen</button>
    </div>
    <p class="small" id="knPublicNote" data-on="${pubPage ? '1' : ''}" hidden>${icon(pubPage ? 'globe' : 'lock')} ${pubPage ? PUBLIC_ON : PUBLIC_OFF}</p></form>`;
}

export function postItem(p: Post) {
  css();
  return `<li data-post="${p.id}"><span class="knmeta small"><b>${esc(p.author)}</b> · ${esc(when(p.at))}${p.audience === 'aanhang' ? ` · ${icon('eye')} ${AUD.aanhang}` : ''}${p.replies === 'off' ? ' · Reacties uit' : ''}</span>
    ${p.hidden ? '<p class="knbody small"><i>Verborgen door beheer</i></p>' : `<p class="knbody">${esc(clip(p.body, 280))}</p>`}
    <span class="knmeta small">${p.release ? `<a href="${esc(p.release.page)}">${icon('send')} ${esc(p.release.title)}</a>` : ''}${p.public ? `<a href="${esc(p.public)}" class="knpublic" target="_blank" rel="noopener">${icon('globe')} Openbaar</a>` : ''}<a href="${esc(p.page)}" class="knopen">${icon('reply')} ${p.may_reply ? 'Lezen en reageren' : 'Lezen'}</a></span></li>`;
}

function wireComposer(el: HTMLElement, band: number) {
  const f = el.querySelector<HTMLFormElement>('#knCompose')!;
  const aud = f.elements.namedItem('audience') as HTMLSelectElement, note = f.querySelector<HTMLElement>('#knPublicNote')!;
  aud.onchange = () => { note.hidden = aud.value !== 'public' };
  f.onsubmit = async e => {
    e.preventDefault();
    const body = (f.elements.namedItem('body') as HTMLTextAreaElement).value.trim();
    if (!body) { toast('Schrijf eerst iets.', 4000, 'shake'); return }
    const btn = $('knSend') as HTMLButtonElement;
    btn.disabled = true;
    const r = await api<Post & { lyrics?: boolean; reach?: string; message?: string; limit?: boolean }>('POST', '/api/band/posts', {
      body, audience: (f.elements.namedItem('audience') as HTMLSelectElement).value, replies: (f.elements.namedItem('replies') as HTMLSelectElement).value,
      as_band: (f.elements.namedItem('as_band') as HTMLInputElement).checked,
    });
    btn.disabled = false;
    if (!r.ok) {
      toast(r.j?.message ?? (r.j?.lyrics ? 'Geen songtekst in een openbaar bericht.' : r.j?.limit ? 'Genoeg berichten voor vandaag. Morgen weer.' : 'Plaatsen lukte niet.'), 6000, 'shake');
      return;
    }
    toast(r.j.public ? 'Geplaatst, ook op jullie openbare bandpagina.' : 'Geplaatst.', 3000, 'nod');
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
    if (!r.ok) { box.textContent = 'Het logboek is er alleen voor leden.'; return }
    const what: Record<string, string> = { verborgen: 'verborg een reactie', teruggezet: 'zette een reactie terug', verwijderd: 'verwijderde een bericht',
      'reacties-on': 'zette reacties aan', 'reacties-aanhang': 'zette reacties op alleen aanhang', 'reacties-off': 'zette reacties uit' };
    box.innerHTML = r.j.log.length ? `<ul>${r.j.log.map(x => `<li>${esc(when(x.at))}: <b>${esc(x.actor)}</b> ${esc(what[x.action] ?? x.action)}${x.snapshot ? `: “${esc(clip(x.snapshot, 80))}”` : ''}${x.reason ? ` (${esc(x.reason)})` : ''}</li>`).join('')}</ul>` : 'Nog niets gebeurd.';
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
    main.innerHTML = `<header><a class="sm btn tkback" href="${backTo}" aria-label="Terug">${icon('back')}</a><h2>Bericht</h2></header>
      <p class="tkpanel" id="knGone">Dit bericht bestaat niet (meer) of is niet voor jou zichtbaar.</p>`;
    return;
  }
  const { post: p, replies } = r.j;
  document.title = `${p.band_name} · ${pubText('publish.bandPosts')} · Akkoord`;
  const earlier = replies.filter(x => !x.hidden && !x.moderated && !x.blocked).map(x => ({ id: x.id, who: x.author, text: x.body }));
  replies.forEach((x, i) => reportContext('message', x.id, { label: x.author, earlier: earlier.filter(e => replies.findIndex(y => y.id === e.id) < i) }));
  const closed = card ? 'Reacties staan uit voor dit bericht.' : p.replies === 'off' ? 'De band heeft reacties op dit bericht uitgezet.' : 'Reageren kan hier alleen voor de band en haar aanhang.';
  main.innerHTML = `<header><a class="sm btn tkback" href="${backTo}" aria-label="Terug naar ${esc(p.band_name)}">${icon('back')}</a><h2>${esc(p.band_name)}</h2></header>
    <div class="tkpanel knpost" id="knPost" data-post="${p.id}">
      <p class="knmeta small"><b id="knAuthor">${esc(p.author)}</b> · ${esc(when(p.at))}${p.edited_at ? ' · bewerkt' : ''} · ${icon('eye')} ${esc(AUD[p.audience] ?? p.audience)}</p>
      ${p.hidden ? '<p class="knbody small"><i>Verborgen door beheer</i></p>' : `<p class="knbody" id="knBody">${esc(p.body)}</p>`}
      ${p.release ? `<p class="small"><a href="${esc(p.release.page)}" id="knRelease">${icon('send')} ${esc(p.release.title)}</a></p>` : ''}
      ${p.public ? `<p class="small"><a href="${esc(p.public)}" id="knPublic" target="_blank" rel="noopener">${icon('globe')} Openbare pagina van dit bericht</a> · zonder reacties, voor iedereen</p>` : ''}
      <div class="knacts">${p.lid ? `<span class="small">Reacties</span><span class="knseg" role="group" aria-label="Wie mag reageren" id="knReplies">${REPLIES.filter(([k]) => !card || k !== "aanhang").map(([k, l, tip]) => `<button type="button" data-replies="${k}" aria-pressed="${p.replies === k}" data-tip="${esc(card && k === "off" ? "Alleen jij kunt reageren" : tip)}">${l}</button>`).join('')}</span>
        <button type="button" class="sm" data-a="edit">${icon('pencil')} Bewerken</button><button type="button" class="sm" data-a="delete">${icon('x')} Verwijderen</button>`
        : reportButton('message', p.message).replace('class="ctxi"', 'class="sm"')}</div>
      <h3>Reacties</h3>
      ${replies.length ? `<ul class="knreplies" id="knReplyList">${replies.map(x => replyItem(x, p)).join('')}</ul>` : '<p class="small" id="knNoReplies">Nog geen reacties.</p>'}
      ${p.may_reply ? `<form class="knreply" id="knReplyForm" novalidate><label class="dlgf"><span>Reageren</span><textarea name="text" maxlength="500" rows="2" placeholder="Je reactie…" required></textarea></label>
        <div class="row"><span class="small">Iedereen die dit bericht ziet, leest je reactie. Links kunnen pas na je eerste twee weken.</span><button class="pri sm" id="knReplySend">${icon('reply')} Reageren</button></div></form>`
        : `<p class="small" id="knClosed">${closed}</p>`}
    </div>`;
  wirePost(main, p, band);
}

function replyItem(x: Reply, p: Post) {
  const hidden = p.card ? 'Reactie verborgen' : 'Verborgen door de band';
  const body = x.moderated ? '<i>Verborgen door beheer</i>'
    : x.blocked ? '<i>Van iemand die je blokkeerde</i>'
    : x.hidden && !x.body ? `<i>${hidden}</i>`
    : esc(x.body);
  const note = x.hidden && x.body ? `<span class="small" data-hidden-note>${hidden}${x.reason ? `: ${esc(x.reason)}` : ''}. Alleen jij ziet dit nog.</span>` : '';
  const acts: string[] = [];
  if (x.mine) acts.push(`<button type="button" class="sm" data-a="rdel">${icon('x')} Verwijderen</button>`);
  if (p.lid && !x.mine && !x.moderated) acts.push(x.hidden ? `<button type="button" class="sm" data-a="unhide">Terugzetten</button>` : `<button type="button" class="sm" data-a="hide">${icon('eye')} Verbergen</button>`);
  if (p.lid && !x.mine && x.member) acts.push(`<button type="button" class="sm" data-a="block" data-member="${x.member}" data-name="${esc(x.author)}">${icon('block')} Blokkeren</button>`);
  if (!x.mine && !x.moderated) acts.push(reportButton('message', x.id).replace('class="ctxi"', 'class="sm"'));
  return `<li data-reply="${x.id}" class="${x.hidden || x.moderated ? 'hid' : ''}"><span class="knmeta small"><b>${esc(x.author)}</b> · ${esc(when(x.at))}${x.edited_at ? ' · bewerkt' : ''}</span>
    <p class="knbody">${body}</p>${note}<span class="knacts">${acts.join('')}</span></li>`;
}

function wirePost(main: HTMLElement, p: Post, band: number) {
  const endpoint = p.card ? '/api/me/posts' : '/api/band/posts';
  const reload = () => showPost(main, band, p.id, p.card);
  const form = main.querySelector<HTMLFormElement>('#knReplyForm');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const ta = form.elements.namedItem('text') as HTMLTextAreaElement, text = ta.value.trim();
    if (!text) { toast('Schrijf eerst een reactie.', 4000, 'shake'); return }
    const btn = $('knReplySend') as HTMLButtonElement;
    btn.disabled = true;
    const r = await api<{ message?: string; replies_off?: boolean; limit?: boolean }>('POST', `/api/convs/${p.id}/messages`, { text }, true);
    btn.disabled = false;
    if (!r.ok) {
      toast(r.j?.message ?? (r.j?.replies_off ? 'Reageren is hier uitgezet.' : r.j?.limit || r.status === 429 ? 'Even rustig aan: probeer het zo nog eens.' : 'Reageren lukte niet.'), 6000, 'shake');
      if (r.j?.replies_off) reload();
      return;
    }
    reload();
  };
  main.querySelector('#knPost')!.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const seg = t.closest<HTMLButtonElement>('[data-replies]');
    if (seg) {
      const r = await api('PUT', `${endpoint}/${p.id}`, { replies: seg.dataset.replies });
      if (!r.ok) { toast('Dat lukte niet.', 4000, 'shake'); return }
      toast(seg.dataset.replies === 'off' ? 'Reacties staan uit.' : seg.dataset.replies === 'aanhang' ? 'Alleen de band en de aanhang reageren nog.' : 'Iedereen die het ziet kan reageren.', 3500, 'nod');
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
        ta.maxLength = 2000; ta.rows = 4; ta.value = body; ta.id = 'knEdit'; ta.setAttribute('aria-label', 'Bericht bewerken');
        const save = Object.assign(document.createElement('button'), { type: 'button', className: 'pri sm', textContent: 'Bewaren', id: 'knEditSave' });
        main.querySelector('#knBody')?.replaceWith(ta);
        b.replaceWith(save);
        ta.focus();
        save.onclick = async () => {
          const r = await api<{ lyrics?: boolean; message?: string }>('PUT', `${endpoint}/${p.id}`, { body: ta.value }, true);
          if (!r.ok) { toast(r.j?.lyrics ? 'Geen songtekst in een bericht.' : r.j?.message ?? 'Bewaren lukte niet.', 5000, 'shake'); return }
          reload();
        };
        return;
      }
      case 'delete':
        arm(b, 'Echt verwijderen?', async () => {
          const r = await api('DELETE', `${endpoint}/${p.id}`);
          if (!r.ok) { toast('Verwijderen lukte niet.', 4000, 'shake'); return }
          toast('Het bericht en de reacties zijn weg.', 4000);
          history.pushState(null, '', p.card ? `/scene/muzikanten/${p.card}` : `/scene/bands/${band}`); dispatchEvent(new PopStateEvent('popstate'));
        });
        return;
      case 'hide': case 'unhide': {
        const r = await api('POST', `${p.card ? endpoint : "/api/posts"}/${p.id}/replies/${rid}/hide`, { hide: b.dataset.a === 'hide' });
        if (!r.ok) { toast('Dat lukte niet.', 4000, 'shake'); return }
        toast(b.dataset.a === 'hide' ? 'Reactie verborgen.' : 'Teruggezet.', 4000, 'nod');
        reload();
        return;
      }
      case 'rdel':
        arm(b, 'Echt verwijderen?', async () => {
          const r = await api('DELETE', `/api/messages/${rid}`);
          if (!r.ok) { toast('Verwijderen lukte niet.', 4000, 'shake'); return }
          reload();
        });
        return;
      case 'block':
        if (await blockPerson(+b.dataset.member!, b.dataset.name!)) reload();
        return;
    }
  });
}
