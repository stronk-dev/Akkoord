// Photos of the night on the public band page (DESIGN §6.6 "Photos of the
// night", docs/SESSION_PHOTOS.md §3): in a night's album a lid picks up to 12
// shared, clean photos with one question each ("Wie staat er herkenbaar
// op?") and one tick; a photo that needs someone's yes gets a consent link;
// every lid, invaller and the uploader takes one down (only they put it back);
// a request from outside the band waits in the album for a lid to decide.
// Everything the server sends is already the band's own view.
import { t as uiText, tn, uiAttribute, locale } from './i18n.ts';
import { api, esc, toast, full, tier, copy, formDialog, arm } from './core.ts';
import { icon } from './icons.ts';

export interface PubPhoto {
  id: number; pos: number; basis: 'band' | 'known' | 'link'; state: 'on' | 'wait' | 'off' | 'none';
  by?: string; at: number; off_by?: string; off_by_id?: number; off_at?: number;
  ask_label?: string; ask_answer?: '' | 'yes' | 'no' | 'expired';
  request?: number; request_message?: string; request_contact?: string; request_count?: number;
}
export interface PubNight {
  night: string; key?: string; caption: string; rev: number; since?: number; photos: PubPhoto[];
  can_pick: boolean; refused?: 'server' | 'plan' | 'page' | 'block' | 'probation'; slug?: string; url?: string; eligible: number[]; max: number; me: number;
}
type Basis = PubPhoto['basis'];
interface Thumb { id: number; src: string; label: string }

const pubs = new Map<string, PubNight | 'loading'>();
let redraw: (key: string) => void = () => {};

/** media.ts redraws its album when a night's public state arrives. */
export function bindPublic(f: (key: string) => void) { redraw = f }

export function pubOf(key: string): PubNight | null { const p = pubs.get(key); return p && p !== 'loading' ? p : null }

/** Fetch a night's public state (band members only; nothing for aanhang). */
export async function loadPub(key: string) {
  if (!full() || pubs.get(key) === 'loading') return;
  pubs.set(key, 'loading');
  const r = await api<PubNight>('GET', `/api/media/pagina?night=${encodeURIComponent(key)}`, undefined, true);
  if (r.ok) pubs.set(key, r.j); else pubs.delete(key);
  redraw(key);
}
export function forgetPubs() { pubs.clear() }

const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const waitWho = (p: PubPhoto) => p.ask_label || uiText('pubphotos.someone');

/** The badge on an album tile: Openbaar, Wacht op ja, Weggehaald door…, Geen antwoord, Verzoek om weghalen. */
export function pubBadge(key: string, id: number): string {
  const p = pubOf(key)?.photos.find(x => x.id === id);
  if (!p) return '';
  const [cls, text] = p.request ? ['req', uiText('pubphotos.badgeRequest')]
    : p.state === 'on' ? ['on', uiText('pubphotos.badgeOn')]
    : p.state === 'wait' ? ['wait', uiText('pubphotos.badgeWait', { name: waitWho(p) })]
    : p.state === 'off' ? ['off', uiText('pubphotos.badgeOff', { name: p.off_by || '' })]
    : ['none', p.ask_answer === 'no' ? uiText('pubphotos.badgeNo', { name: waitWho(p) }) : uiText('pubphotos.badgeNone', { name: waitWho(p) })];
  return `<span class="mpub mpub-${cls}" data-pub-state="${cls}">${esc(text)}</span>`;
}

/** The album header's button: "Op de bandpagina" for a lid (or why not). */
export function pubButton(key: string, hasPhotos: boolean): string {
  const p = pubOf(key);
  if (!p || !hasPhotos || tier() !== 'lid') return '';
  if (p.can_pick) return `<button class="sm" data-pubm="pick" data-night="${esc(key)}" data-tip="${uiAttribute('pubphotos.pickTip')}">${icon('globe')} ${uiText('pubphotos.onPage')}</button>`;
  return p.refused ? `<button class="sm" data-pubm="why" data-night="${esc(key)}" data-why="${esc(p.refused)}">${icon('globe')} ${uiText('pubphotos.onPage')}</button>` : '';
}

/** The line under the album header: how many are public, who still has to say yes, requests, the page. */
export function pubLine(key: string): string {
  const p = pubOf(key);
  if (!p) return '';
  const on = p.photos.filter(x => x.state === 'on'), wait = p.photos.filter(x => x.state === 'wait');
  const reqs = p.photos.filter(x => x.request);
  const parts: string[] = [];
  if (on.length) parts.push(tn('pubphotos.public', on.length));
  for (const w of groupWait(wait)) parts.push(uiText('pubphotos.waitsFor', { n: w.n, name: w.name }));
  if (reqs.length) parts.push(tn('pubphotos.requests', reqs.length));
  if (!parts.length) return '';
  return `<p class="small mpubline" data-pub-line>${icon('globe')} ${esc(parts.join(' · '))}${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noopener" data-pubm-view>${uiText('pubphotos.viewPage')}</a>` : ''}
    ${p.since && on.length ? `<br>${esc(uiText('pubphotos.since', { date: day(p.since) }))} · <button type="button" class="lnk" data-pubm="dropnight" data-night="${esc(key)}">${uiText('pubphotos.dropNight')}</button>` : ''}</p>`;
}
function groupWait(list: PubPhoto[]) {
  const by = new Map<string, number>();
  for (const p of list) by.set(waitWho(p), (by.get(waitWho(p)) ?? 0) + 1);
  return [...by].map(([name, n]) => ({ name, n }));
}

/** The lightbox's part: take down, put back, or decide on a request. */
export function pubLightbox(key: string, id: number): string {
  const n = pubOf(key), p = n?.photos.find(x => x.id === id);
  if (!n || !p) return '';
  const status = `<span class="small mpub-lb" data-pub-lb="${p.state}">${pubBadge(key, id)}</span>`;
  if (p.request && tier() === 'lid') {
    return `${status}<div class="mpubreq" data-pub-req="${p.request}"><b>${uiText('pubphotos.badgeRequest')}</b>
      ${p.request_message ? `<span>“${esc(p.request_message)}”</span>` : ''}${p.request_contact ? `<span>${uiText('pubphotos.contact')}: ${esc(p.request_contact)}</span>` : ''}
      <span class="small">${uiText('pubphotos.requestNote')}</span>
      <span class="row"><button class="sm" data-pubm="staan" data-req="${p.request}">${uiText('pubphotos.keep')}</button><button class="sm pri" data-pubm="weg" data-req="${p.request}">${uiText('pubphotos.remove')}</button></span></div>`;
  }
  if (p.request) return `${status}<span class="small">${uiText('pubphotos.requestNote')}</span>`;
  if (p.state === 'on') return `${status}<button class="sm" data-pubm="down" data-id="${id}" data-tip="${uiAttribute('pubphotos.downTip')}">${icon('x')} ${uiText('pubphotos.down')}</button>`;
  if (p.state === 'off' && p.off_by_id === n.me) return `${status}<span class="small">${uiText('pubphotos.onlyYou')}</span><button class="sm" data-pubm="back" data-id="${id}">${uiText('pubphotos.back')}</button>`;
  if (p.basis === 'link' && (p.state === 'none' || p.state === 'wait') && n.can_pick) return `${status}<button class="sm" data-pubm="ask" data-id="${id}">${icon('link')} ${uiText(p.ask_label ? 'pubphotos.askAgain' : 'pubphotos.makeLink')}</button>`;
  return status;
}

// ---------- the picker ----------
const BASIS: Basis[] = ['band', 'known', 'link'];
const basisLong = (b: Basis) => uiText(({ band: 'pubphotos.basisBand', known: 'pubphotos.basisKnown', link: 'pubphotos.basisLink' } as const)[b]);
const basisShort = (b: Basis) => uiText(({ band: 'pubphotos.shortBand', known: 'pubphotos.shortKnown', link: 'pubphotos.shortLink' } as const)[b]);

export async function openPicker(key: string, photos: Thumb[], title: string) {
  await loadPub(key);
  const n = pubOf(key);
  if (!n || !n.can_pick) return;
  const pick = new Map<number, Basis>();
  for (const p of n.photos) if (p.state !== 'off') pick.set(p.id, p.basis);
  const usable = photos.filter(x => n.eligible.includes(x.id));
  const locked = new Set(n.photos.filter(p => p.state === 'off' && p.off_by_id !== n.me).map(p => p.id));
  const { dialog: d, show } = formDialog('panel');
  d.id = 'pubPicker'; d.className = 'dlg mpubdlg';
  let rights = false;
  d.setAttribute('aria-labelledby', 'pubPickerH');
  d.innerHTML = `<h2 id="pubPickerH">${icon('globe')} <span>${uiText('pubphotos.pickTitle')}</span></h2><form method="dialog" data-pub-body></form>`;
  const body = d.querySelector<HTMLElement>('[data-pub-body]')!;
  const draw = () => {
    const chosen = [...pick.keys()], common = chosen.length && chosen.every(id => pick.get(id) === pick.get(chosen[0])) ? pick.get(chosen[0]) : '';
    const caption = (d.querySelector<HTMLInputElement>('[name=caption]')?.value) ?? n.caption;
    const focus = (document.activeElement as HTMLElement | null)?.closest('[data-pk],[data-cycle],[data-all]') as HTMLElement | null;
    const again = focus ? `[data-${focus.dataset.pk ? 'pk' : focus.dataset.cycle ? 'cycle' : 'all'}="${focus.dataset.pk ?? focus.dataset.cycle ?? focus.dataset.all}"]` : '';
    body.innerHTML = `
      <p class="small">${esc(title)} · <b data-pub-count>${uiText('pubphotos.count', { n: chosen.length, max: n.max })}</b></p>
      <p class="small">${uiText('pubphotos.onlyClean')}</p>
      <ul class="mpubgrid">${usable.map(x => {
        const on = pick.has(x.id), lock = locked.has(x.id);
        return `<li class="${on ? 'on' : ''}${lock ? ' lock' : ''}"><button type="button" data-pk="${x.id}" aria-pressed="${on}" aria-label="${esc(x.label)}"${lock ? ' disabled' : ''}><img src="${esc(x.src)}" alt="" loading="lazy">${on ? `<span class="mpubck">${icon('check')}</span>` : ''}${lock ? `<span class="mpubck">${icon('lock')}</span>` : ''}</button>
        ${on ? `<button type="button" class="sm mpubb" data-cycle="${x.id}" data-tip="${uiAttribute('pubphotos.cycleTip')}">${esc(basisShort(pick.get(x.id)!))}</button>` : ''}</li>`;
      }).join('') || `<li class="small">${uiText('pubphotos.noneClean')}</li>`}</ul>
      ${chosen.length ? `<fieldset class="mpubq"><legend><b>${uiText('pubphotos.who')}</b> <span class="small">${uiText('pubphotos.whoHint')}</span></legend>
        ${BASIS.map(b => `<button type="button" class="mpubseg${common === b ? ' on' : ''}" data-all="${b}" aria-pressed="${common === b}">${esc(basisLong(b))}</button>`).join('')}</fieldset>` : ''}
      <label class="dlgf"><span>${uiText('pubphotos.caption')}</span><input name="caption" maxlength="140" value="${esc(caption)}" placeholder="${uiAttribute('pubphotos.captionHint')}"></label>
      <label class="chk mpubrights"><input type="checkbox" name="rights"${rights ? ' checked' : ''}> ${uiText('pubphotos.rights')}</label>
      <div class="dlga"><button type="button" data-close>${uiText('firstsub.cancel')}</button><button type="button" class="pri" data-go${!rights || !chosen.length ? ' disabled' : ''}>${uiText('pubphotos.publish')}</button></div>`;
    if (again) body.querySelector<HTMLElement>(again)?.focus();
  };
  draw();
  document.body.append(d);
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.pk) {
      const id = +b.dataset.pk;
      if (pick.has(id)) pick.delete(id);
      else if (pick.size >= n.max) { toast(uiText('pubphotos.max', { max: n.max }), 4000); return }
      else pick.set(id, (pick.size ? [...pick.values()][0] : 'band'));
      draw(); return;
    }
    if (b.dataset.cycle) { const id = +b.dataset.cycle; pick.set(id, BASIS[(BASIS.indexOf(pick.get(id)!) + 1) % 3]); draw(); return }
    if (b.dataset.all) { for (const id of pick.keys()) pick.set(id, b.dataset.all as Basis); draw(); return }
    if (b.hasAttribute('data-close')) { d.close(); return }
    if (b.hasAttribute('data-go')) {
      b.setAttribute('disabled', '');
      const caption = d.querySelector<HTMLInputElement>('[name=caption]')!.value.trim();
      const r = await api<PubNight & { error?: string }>('PUT', `/api/media/pagina?night=${encodeURIComponent(key)}`,
        { items: [...pick].map(([id, basis]) => ({ id, basis })), rights, caption, rev: n.rev }, true);
      if (!r.ok) {
        const why = (r.j as { error?: string } | undefined)?.error ?? '';
        toast(uiText(({ lyrics: 'pubphotos.errLyrics', rights: 'pubphotos.errRights', limit: 'pubphotos.max', locked: 'pubphotos.errLocked', caption: 'pubphotos.errCaption', changed: 'pubphotos.errChanged' } as Record<string, string>)[why] ?? (r.status === 409 ? 'pubphotos.errChanged' : 'firstsub.failed'), { max: n.max }), 6000, 'shake');
        b.removeAttribute('disabled');
        if (r.status === 409) { d.close(); pubs.delete(key); void loadPub(key) }
        return;
      }
      pubs.set(key, r.j); redraw(key);
      d.close();
      const waiting = r.j.photos.filter(p => p.basis === 'link' && (p.state === 'wait' || p.state === 'none') && !p.ask_label).map(p => p.id);
      const on = r.j.photos.filter(p => p.state === 'on').length;
      toast(tn('pubphotos.done', on), 4000, 'nod');
      if (waiting.length) void openAsk(key, waiting);
    }
  });
  d.addEventListener('change', e => {
    const i = e.target as HTMLInputElement;
    if (i.name === 'rights') { rights = i.checked; d.querySelector<HTMLButtonElement>('[data-go]')!.disabled = !rights || !pick.size }
  });
  d.onclose = () => d.remove();
  show({ dirty: () => false });
}

// ---------- the consent link ----------
export async function openAsk(key: string, ids: number[]) {
  const { dialog: d, show } = formDialog('ask');
  d.id = 'pubAsk'; d.className = 'dlg';
  d.setAttribute('aria-labelledby', 'pubAskH');
  d.innerHTML = `<form method="dialog"><h2 id="pubAskH">${icon('link')} <span>${uiText('pubphotos.askTitle')}</span></h2>
    <p class="small">${tn('pubphotos.askWaits', ids.length)}</p>
    <label class="dlgf"><span>${uiText('pubphotos.forWho')}</span><input name="label" maxlength="60" required autocomplete="off"></label>
    <p class="small">${uiText('pubphotos.forWhoHint')}</p>
    <div data-ask-out></div>
    <div class="dlga"><button type="button" data-close>${uiText('pubphotos.later')}</button><button type="button" class="pri" data-make>${uiText('pubphotos.makeLink')}</button></div></form>`;
  document.body.append(d);
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-close')) { d.close(); return }
    if (b.hasAttribute('data-copy')) { if (await copy(b.dataset.copy!)) toast(uiText('pubphotos.copied'), 3000, 'nod'); return }
    if (b.hasAttribute('data-share')) { try { await navigator.share({ title: uiText('pubphotos.askShare'), url: b.dataset.share! }) } catch { /* closed */ } return }
    if (b.hasAttribute('data-make')) {
      const label = d.querySelector<HTMLInputElement>('[name=label]')!.value.trim();
      if (!label) { d.querySelector<HTMLInputElement>('[name=label]')!.focus(); return }
      b.setAttribute('disabled', '');
      const r = await api<{ url: string }>('POST', '/api/media/pagina/vraag', { night: key, label, ids }, true);
      if (!r.ok) { toast(uiText('firstsub.failed'), 5000, 'shake'); b.removeAttribute('disabled'); return }
      const out = d.querySelector<HTMLElement>('[data-ask-out]')!;
      out.innerHTML = `<p class="mpublink"><code data-ask-url>${esc(r.j.url)}</code><br><span class="small">${uiText('pubphotos.linkNote')}</span></p>
        <p class="row"><button type="button" class="sm" data-copy="${esc(r.j.url)}">${icon('copy')} ${uiText('pubphotos.copy')}</button>${'share' in navigator ? `<button type="button" class="sm pri" data-share="${esc(r.j.url)}">${icon('share')} ${uiText('pubphotos.share')}</button>` : ''}</p>`;
      b.remove();
      d.querySelector<HTMLElement>('[data-close]')!.textContent = uiText('pubphotos.ready');
      pubs.delete(key); void loadPub(key);
    }
  });
  d.onclose = () => d.remove();
  show({ dirty: () => false });
}

// ---------- actions ----------
const WHY: Record<string, string> = { server: 'pubphotos.whyServer', plan: 'pubphotos.whyPlan', page: 'pubphotos.whyPage', block: 'pubphotos.whyBlock', probation: 'pubphotos.whyProbation' };

/** A click inside an album or the lightbox; true when it was ours. */
export function pubClick(b: HTMLElement, key: string, thumbs: () => Thumb[], title: string, after: () => void): boolean {
  const m = b.dataset.pubm;
  if (!m) return false;
  const reload = () => { pubs.delete(key); void loadPub(key).then(after) };
  switch (m) {
    case 'pick': void openPicker(key, thumbs(), title); break;
    case 'ask': void openAsk(key, [+b.dataset.id!]); break;
    case 'why': toast(uiText(WHY[b.dataset.why ?? ''] ?? 'pubphotos.whyPage'), 7000); break;
    case 'down': void api('DELETE', `/api/media/pagina/foto/${b.dataset.id}`).then(r => { if (r.ok) { toast(uiText('pubphotos.downDone'), 4000, 'nod'); reload() } }); break;
    case 'back': void api('PUT', `/api/media/pagina/foto/${b.dataset.id}`).then(r => { if (r.ok) reload(); else toast(uiText('firstsub.failed')) }); break;
    case 'weg': case 'staan': void api('PUT', `/api/media/pagina/verzoek/${b.dataset.req}`, { decision: m }).then(r => { if (r.ok) { toast(uiText(m === 'weg' ? 'pubphotos.downDone' : 'pubphotos.keptDone'), 5000, 'nod'); reload() } }); break;
    case 'dropnight': arm(b, uiText('pubphotos.dropSure'), () => void api('DELETE', `/api/media/pagina?night=${encodeURIComponent(key)}`).then(r => { if (r.ok) reload() })); break;
    default: return false;
  }
  return true;
}

export const PUB_CSS = `
.mpub{position:absolute;left:4px;bottom:4px;font-size:11px;font-weight:700;border-radius:999px;padding:1px 7px;background:#fff;color:#1f45c7;max-width:calc(100% - 8px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mpub-wait,.mpub-off{background:#141210;color:#fff}.mpub-none{background:#6b645c;color:#fff}.mpub-req{background:var(--warn,#c33620);color:#fff}
.mpub-lb .mpub{position:static;display:inline-block}
.mlb-pub{flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}.mlb-pub button{background:#2a2a2a;color:#fff;border-color:#444}.mlb-pub .pri{background:var(--acc)}.mlb-pub .small{color:#ccc}
.mpubline{margin:-2px 0 8px}.mpubline .lnk{all:unset;color:var(--acc);text-decoration:underline;cursor:pointer;min-height:24px}.mpubline .lnk:focus-visible{outline:2px solid var(--acc)}
.mpubreq{display:flex;flex-direction:column;gap:4px;background:#2a2a2a;border-radius:8px;padding:8px 10px;flex-basis:100%}
.mpubdlg{width:min(720px,100vw)}
.mpubgrid{list-style:none;margin:8px 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:6px;max-height:46vh;overflow:auto}
.mpubgrid li{position:relative;display:flex;flex-direction:column;gap:3px}
.mpubgrid li>button:first-child{all:unset;box-sizing:border-box;position:relative;display:block;aspect-ratio:1;border-radius:8px;overflow:hidden;cursor:pointer}
.mpubgrid li>button:first-child:focus-visible{outline:3px solid var(--acc);outline-offset:-3px}
.mpubgrid li.on>button:first-child{outline:3px solid var(--acc);outline-offset:-3px}
.mpubgrid li.lock>button:first-child{opacity:.5;cursor:not-allowed}
.mpubgrid img{width:100%;height:100%;object-fit:cover;display:block}
.mpubck{position:absolute;top:4px;right:4px;background:var(--acc);color:#fff;border-radius:50%;width:22px;height:22px;display:grid;place-items:center}.mpubck .ic{width:14px;height:14px}
.mpubb{font-size:12px;min-height:32px;padding:2px 6px}
.mpubq{border:0;padding:0;margin:8px 0;display:grid;gap:6px}.mpubq .mpubseg{text-align:left;min-height:44px;justify-content:flex-start}.mpubq .mpubseg.on{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 10%,transparent)}
.mpubrights{align-items:flex-start;margin:10px 0}
.mpublink code{word-break:break-all}
`;
