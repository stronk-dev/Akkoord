import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Releases (DESIGN §7.0.5): an owner turns a recording or video into a release
// with its own page: a title, a cover, a note, a day and who hears it.
//
//   releaseDialog(take, rel?)   Uitbrengen… from a recording, and Bewerken in Mijn opnames or Bandpagina
//   showRelease(main, band, id) the release page /scene/bands/{band}/r/{id}
//   bandReleases(el, band)      Releases on a band's page (what the viewer may see)
//   showOwnReleases(el)         Band → Bandpagina → Releases: the band's own list (lids),
//                               with plays per week and the follower total (cijfers.ts)
//
// The server decides who sees a release (store.ReleaseVisible) and refuses a
// note with a line of the song's text; nothing of the song, the session or
// the members is ever on a release. Plays are counted per release per week
// for the band's lids only, never who (numbers.go).

import { releaseStatus } from './releasedone.ts';
import { upcomingList, showUpcoming, type Upcoming } from './releaseupcoming.ts';
import { releaseURL, forgetTravel } from './travel.ts';
import { $, api, esc, toast, arm, bp, may, owner, app } from './core.ts';
import { answerCredit, bindChannel, releaseInfo, shareRelease, type Credit, type ExternalLink } from './releaseinfo.ts';
import { icon } from './icons.ts';
import { releaseWave, bindDiscussion, discussionHtml } from './releasecomments.ts';
import { previewHtml } from './preview.ts';
import { previewLinks } from './releasesecret.ts';
import { mountPremiere } from './premiere.ts';
import { recommend, recButton, recLines, type RecOwner, type Recommendation } from './recommend.ts';
import { reportButton } from './report.ts';
import { followButton } from './volgen.ts';
import { startRelease } from './releasestart.ts';
import { openSheet } from './releasesheet.ts';
import { lastWeeks, playsLine, summary, type BandNumbers } from './cijfers.ts';

import { t } from './i18n.ts';
import { mountReleaseVideo } from './videos.ts';
import type { MItem } from './media.ts';

export const releaseKinds = { demo: 'Demo', live: 'Live', studio: 'Studio' } as const;
export interface Release {
  announce?: boolean;
  listeners?: { aanhang: number; followers: number };
  told_count?: number; told_at?: number; released_at?: number; week_plays?: number;
  media_id?: number; video_locked?: boolean; video?: string; low_video?: string;
  comment_mode?: 'on' | 'aanhang';
  recommendable?: boolean; rec_owners?: RecOwner[]; recs?: Recommendation[];
  credits?: Credit[]; links?: ExternalLink[]; wave?: string; cover_only?: boolean;
  work?: ''|'own'|'cover'; makers?: string; song_id?: number; include_followers?: boolean;
  kind?: keyof typeof releaseKinds | ''; saved?: boolean;
  card?: number;
  id: number; band: number; band_name: string; title: string; note?: string; day: string;
  cover: 'none' | 'logo' | 'image'; cover_url?: string; audio?: string; download?: string; duration?: number;
  audience: 'aanhang' | 'scene' | 'public'; updated?: boolean; page: string; mine?: boolean;
  recording?: number; take_name?: string; chosen?: string; own_work?: boolean; allow_download?: boolean;
  replies?: string; state?: 'live' | 'withdrawn'; hidden?: boolean; take_gone?: boolean;
  followed?: boolean; // outside the band: whether you follow it (Volgen)
  release_at?: number;
  premiere?: boolean; premiere_start?: number; premiere_until?: number; server_now?: number;
  post?: string; // the announcing post's page, right after Uitbrengen
  /** The page for people without an account, while public and the band's public page is on. */
  public_url?: string;
}
/** The take a release is made from. */
export interface TakeRef { reissue?:Release; song?: number; file?: File; duration?: number; preview?: string; draft?: import('./releasestart.ts').Draft; video?: boolean; newCard?: string; kind?: Release['kind']; id: number; name: string; day: string; own_work?: boolean }

export function saveButton(x: Release) {
  return `<button type="button" class="sm" data-save-release="${x.id}" aria-pressed="${!!x.saved}">${icon(x.saved ? 'check' : 'plus')} ${x.saved ? uiText('sheetUI.saved') : uiText('firstcard.save')}</button>`;
}

export async function saveRelease(x: Release) {
  const r = await api<{ saved: boolean }>('PUT', `/api/releases/${x.id}/save`, { on: !x.saved });
  if (!r.ok) return false;
  x.saved = r.j.saved;
  if (!x.saved) await forgetTravel(x.id);
  toast(x.saved ? uiText('uiOpnames.bewaardInJouwLijstIn') : uiText('uiOpnames.uitJouwLijstGehaald'));
  return true;
}

const AUD: Record<string, string> = uiTable(() => ({ aanhang: uiText('talk.audAanhang'), scene: uiText('firstchannel.users'), public: uiText('firstchannel.web') }));

const CSS = `
:is(#relShare,#relDlg,#relPage) :is(button,.btn,summary){min-height:44px}
:is(#relShare,#relDlg) summary{cursor:pointer;line-height:44px;font-weight:650}
#relShare form,#relPeople .row,#relCredit{display:grid;gap:10px;min-width:0}
#relPeople .row{grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));align-items:center;margin-bottom:8px}
#relPeople .row>*{min-width:0}
#relShare [data-share-card]{display:flex;align-items:center;gap:14px;padding:14px;background:var(--card);border:1px solid var(--line);border-radius:16px;overflow-wrap:anywhere}
#relShare [data-share-card] strong{font-size:1.15rem}
#relShare .shareActions{display:flex;flex-wrap:wrap;gap:8px}
#relShare .shareActions button{flex:auto}
#relShare [data-copy-fallback]:empty{display:none}
#relShare :is(section,details){min-width:0;border-top:1px solid var(--line);padding-top:6px}
#relShare [data-secret-create]{width:100%;margin-block:4px}
#relShare textarea,#relShare input{max-width:100%;width:100%;font-size:16px}
#relShare svg[role=img]{display:block;margin:auto;max-width:100%}
#relRights[hidden]{display:none}
#relPage section h3{margin:8px 0}
#relSoon{grid-template-columns:minmax(0,200px) minmax(0,1fr)}
#relSoon .relmeta>a{color:inherit;overflow-wrap:anywhere}
#relSoon [data-countdown]{font:700 20px/1.3 Archivo,Inter,sans-serif;font-variant-numeric:tabular-nums}
@media(max-width:700px){#relSoon{grid-template-columns:minmax(0,120px) minmax(0,1fr)}#relSoon .relmeta{display:contents}#relSoon .relcov{grid-row:1/3}#relSoon h2{align-self:end}#relSoon :is(strong,[data-countdown],.relmeta>div,p){grid-column:1/-1;text-align:center;overflow-wrap:anywhere}}
[data-upcoming] [data-remind],#relSoon [data-remind]{min-height:44px;white-space:normal;max-width:100%}
[data-upcoming] [aria-pressed=true],#relSoon [aria-pressed=true]{color:var(--accent-text)}
#lsUpcoming h2{margin-bottom:10px}
@media(max-width:600px){.rellist [data-upcoming]{display:grid;grid-template-columns:48px minmax(0,1fr)}[data-upcoming] button{grid-column:2;justify-self:start}}
[data-release-status]{display:block;overflow-wrap:anywhere}
#relDone{overflow-wrap:anywhere}
#relDone :is(.doneArt,.doneActions){display:flex;align-items:center;flex-wrap:wrap;gap:8px}
#relDone .doneArt{gap:14px;margin:0 0 10px}
#relDone .doneSeal{display:grid;place-items:center;width:52px;height:52px;border-radius:50%;background:color-mix(in srgb,#33945f 16%,var(--card));color:color-mix(in srgb,#33945f 62%,var(--ink))}
#relDone .doneSeal.planned{background:var(--card);color:var(--accent-text)}
#relDone .doneSeal svg{width:28px;height:28px}
#relDone h3{font:800 22px/1.15 Archivo,Inter,sans-serif;margin:0 0 8px;letter-spacing:-.02em}
#relDone p{margin:8px 0;line-height:1.55}
#relDone :is(button,.btn){min-height:44px;white-space:normal}
#relDone .doneActions{margin:16px 0 0}
#relDone .doneActions button{flex:1 0 auto;max-width:100%}
#relPage .relwave{color:var(--accent-text);display:block}
.relTimeline{display:grid;gap:6px;--pos:0%}
.relPins,.relScrub{height:44px;position:relative}
.relPins button{position:absolute;top:0;transform:translateX(-50%);width:44px;display:grid;place-items:center}
.relScrub{height:56px;background:var(--bg);border-radius:8px;overflow:hidden}
.relScrub:focus-within{outline:2px solid var(--accent-text);outline-offset:2px}
.relScrub svg{height:100%;opacity:.78}
.relScrub input{position:absolute;inset:0;width:100%;height:100%;background:transparent;appearance:none;border:0;padding:0;cursor:pointer;margin:0}
.relScrub input::-webkit-slider-thumb{appearance:none;width:12px;height:12px;background:var(--ink);border-radius:50%}
.relScrub input::-moz-range-thumb{width:12px;height:12px;background:var(--ink);border:0;border-radius:50%}
.relScrub input::-moz-range-track{background:transparent}
.relScrub i,.relScrub em{position:absolute;pointer-events:none;top:0;bottom:0;left:var(--pos);width:3px;background:var(--ink)}
.relScrub em{width:3px;bottom:auto;height:14px;background:var(--accent-text)}
#releaseComments{display:grid;gap:10px;border-top:1px solid var(--line);margin-top:8px;overflow-wrap:anywhere}
#releaseComments form{display:grid;gap:8px}
#releaseComments textarea{width:100%;font-size:16px;resize:vertical}
#releaseComments article{padding:10px 0;border-top:1px solid var(--line);display:grid;gap:6px}
#releaseComments article p{margin:0;white-space:pre-wrap}
#releaseComments article:focus{outline:2px solid var(--accent-text);outline-offset:2px}
#releaseComments button{white-space:normal}

#relPublicWarn{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:6px 0 0;padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--accent,#ff744e) 14%,transparent)}
#relPublicWarn[hidden]{display:none}
.relcov{width:var(--s,56px);height:var(--s,56px);flex:none;border-radius:10px;object-fit:cover;background:var(--accent-soft,#e8e2d6);display:inline-grid;place-items:center;font:700 calc(var(--s,56px)*.36)/1 var(--display,inherit);color:var(--ink);letter-spacing:.02em;overflow:hidden}
.relpage{display:grid;gap:14px;grid-template-columns:minmax(0,220px) minmax(0,1fr);align-items:start}
.relpage .relcov{--s:220px;width:100%;height:auto;aspect-ratio:1}
.relmeta video{display:block;width:100%;max-height:56svh;aspect-ratio:16/9;background:#111;border-radius:12px}
.relmeta{display:grid;gap:8px;min-width:0}.relmeta h2{margin:0;overflow-wrap:anywhere}
.relmeta p a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.relpick{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:2px 0 0 26px;min-width:0}.relpick .small{overflow-wrap:anywhere}
.relnote{white-space:pre-wrap;margin:0;overflow-wrap:anywhere}
.rellist{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.rellist li{display:flex;gap:12px;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);min-width:0}
.rellist .grow{flex:1 1 auto;min-width:0}.rellist a.relt{font-weight:700;overflow-wrap:anywhere;color:inherit;text-underline-offset:2px}
.rellist .acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.rellist li.gone{opacity:.65}
#relNums{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:baseline;margin:4px 0 10px}
#relNums>span{min-width:0;overflow-wrap:anywhere}
#relNums b{font:700 20px/1.1 var(--display,inherit)}
.relplays{display:flex;flex-wrap:wrap;gap:4px 8px;overflow-wrap:anywhere;align-items:flex-end;margin-top:2px}
.relbars{display:inline-flex;gap:2px;align-items:flex-end;height:16px;flex:none}
.relbars i{display:block;width:5px;min-height:2px;border-radius:2px;background:color-mix(in srgb,var(--ink) 22%,transparent)}
.relbars i.on{background:var(--accent,#ff744e)}
ak-premiere{display:flex;flex-wrap:wrap;gap:12px;min-width:0}
ak-premiere .premiereControls{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:8px;flex:1 1 11rem;background:color-mix(in srgb,var(--accent,#ff744e) 10%,var(--card));border-radius:16px;padding:14px}
ak-premiere [data-premiere-clock]{font-variant-numeric:tabular-nums}
ak-premiere .liveChat{flex:2 1 19rem;max-height:min(420px,65svh)}
ak-premiere[data-live]+ak-preview:not([data-current]){display:none}
#relPlan:not([hidden]){display:grid;gap:6px}
@media (max-width:700px){.relpage:has(ak-premiere,video) .relcov{max-width:80px}}
#relDlg form{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}#relDlg fieldset,#relDlg label{min-width:0}#relDlg h2{overflow-wrap:anywhere}#relDlg textarea{width:100%;font:inherit;min-height:88px}
#relDlg fieldset{border:0;padding:0;margin:0;display:grid;gap:4px}#relDlg legend{font-size:13px;font-weight:600;color:var(--mut);margin-bottom:4px}
@media (max-width:700px){.relpage{grid-template-columns:1fr}.relpage .relcov{max-width:260px}.rellist li{flex-wrap:wrap}}
.relcov.relart{font:700 clamp(9px,calc(var(--s)*.15),22px)/1.07 Archivo,Inter,sans-serif;display:flex;flex-direction:column;justify-content:flex-end;align-items:start;color:white;letter-spacing:-.02em;text-shadow:0 1px 3px #0007;overflow-wrap:anywhere;background:radial-gradient(circle at 72% 21%,hsl(var(--hue) 88% 77% / .78) 0 15%,transparent 16%),linear-gradient(148deg,hsl(var(--hue) 66% 56%),hsl(calc(var(--hue) + 52) 65% 18%) 83%)}
.relcov.relart{padding:calc(var(--s)*.08)}.relart b,.relart small{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.relart small{font:500 12px/1.2 var(--body,system-ui);margin-top:5px;-webkit-line-clamp:1}
.relcov.relart b{font:inherit;max-width:100%}
.relcov.relart[data-mini] b{display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
@media(max-width:700px){
  #relPage:has(ak-premiere,video) .relart{padding:5px}
  #relPage:has(ak-premiere,video) .relart :is(b,small){font-size:11px;display:block;max-width:100%;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
}
#relPage{grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:clamp(16px,3vw,42px)}
.relheading{display:grid;grid-template-columns:min(38%,180px) minmax(0,1fr);gap:14px;align-items:center;margin-bottom:8px}
.relheading p{margin:5px 0}.relheading .relcov{max-width:none;width:100%;height:auto;aspect-ratio:1}
#relPage .relTimeline .row{justify-content:space-between;font-variant-numeric:tabular-nums}
#relPage .relScrub{height:64px;background:linear-gradient(to right,var(--accent-soft) var(--pos),var(--bg) var(--pos))}
#relPage .relPins button{border-radius:50%;background:var(--ink);color:var(--bg);font-weight:750}
#relPage [data-release-actions]{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#relPage [data-release-actions] button{white-space:normal;height:auto}
#relPage [data-listen]{background:var(--action);color:var(--on-acc,#fff)}#relPage .pv-track{display:none}
#relPage:has(ak-premiere[data-live]) ak-preview:not([data-current]){display:none}
#relPage [data-release-status]{padding:10px 12px;border-radius:10px;background:var(--accent-soft)}
#relPage #releaseComments{border-top:none;margin:0;min-width:0}
#relPage [data-jump]{border-radius:20px;color:var(--accent-text);font-variant-numeric:tabular-nums}
@media(max-width:980px){#relPage{grid-template-columns:minmax(0,1fr)}.relheading{grid-template-columns:min(35%,120px) minmax(0,1fr)}#relPage .relart{font-size:15px;padding:8px}.relheading h2{font-size:21px}}

`;
function css() {
  if (document.getElementById('releaseCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'releaseCss', textContent: CSS }));
}

export const planned = (x: Release) => x.release_at ? (x.premiere ? `${uiText('uiOpnames.premiereOp')} ` : `${uiText('uiOpnames.ingeplandVoor')} `) + new Date(x.release_at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '';
const localDateTime = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
/** Artwork is made from the release title and artist when no image was chosen. */
export function coverHtml(r: Pick<Release, 'cover_url'|'band_name'> & { title?: string }, size = 56) {
  css();
  const artist=r.band_name||'', title=r.title||artist;
  let hue=0;
  for(const char of title)hue=(hue*31+char.charCodeAt(0))%360;
  return r.cover_url ? `<img class="relcov" src="${esc(bp(r.cover_url))}" alt="" width="${size}" height="${size}" style="--s:${size}px" decoding="async">`
    : `<span class="relcov relart" style="--s:${size}px;--hue:${hue}" aria-hidden="true"${size<=64?' data-mini':''}><b>${esc(title.slice(0,32))}</b>${size>=100?`<small>${esc(artist)}</small>`:''}</span>`;
}

// Both libraries open the same editor. Existing releases of this video
// reopen for editing, even when an unrelated take has the same number.
export async function releaseVideo(it: MItem) {
  const who = owner(), person = !!it.card_video;
  const [page, card] = await Promise.all([
    api<{ releases: Release[]; covers?: boolean; public_page?: string; covers_on?: boolean; public_url?: string }>('GET', person ? '/api/me/releases' : '/api/band/releases'),
    person ? api<{ card: { on: boolean; id?: number; name: string } }>('GET', '/api/me/muzikantkaart') : null
  ]);
  if (owner() !== who) return;
  if (!page.ok || card && !card.ok) { toast(t('firstmovie.load')); return }
  const profile = card?.j.card;
  const rel = page.j.releases?.find(x => x.media_id === it.id && x.state === 'live');
  const ref: TakeRef = { video: true, preview: it.src?.v || it.src?.o, duration: it.duration, id: it.id, day: it.night?.day || localDateTime(Date.now()).slice(0, 10),
    name: it.name.replace(/\.[a-z0-9]{2,5}$/i, '') || uiText('uiLiedjes.video'), kind: it.source_stream || it.night?.event ? 'live' : 'demo',
    newCard: profile && !profile.on && !profile.id ? profile.name : undefined };
  await releaseDialog(ref, rel, person ? page.j.covers_on : page.j.covers, person ? page.j.public_url : page.j.public_page, person);
}

export function releaseDialog(take: TakeRef, rel?: Release, covers = true, publicPage = '', person = false): Promise<Release | null> {
  css();
  return openSheet(take, rel, covers, publicPage, person);
}

async function editHere(x:Release,refresh:()=>void) {
  const personal=!!x.card;
  if(!personal&&app.me?.workspace.id!==x.band){
    const slug=app.me?.bands?.find(b=>b.id===x.band)?.slug;
    if (slug) location.assign('/b/'+slug+x.page+'#edit-release');
    return;
  }
  const who=owner(), url=location.href;
  const policy=personal?await api<{covers_on:boolean;public_url?:string}>('GET','/api/me/releases',undefined,true):null;
  const options=policy?{covers:policy.j?.covers_on!==false,publicPage:policy.j?.public_url??''}:await releaseOptions();
  if (who!==owner()||location.href!==url) return;
  const again=x.state==='withdrawn';
  const saved=await releaseDialog({id:x.media_id??x.recording??0,video:!!x.media_id,name:x.take_name||x.title,day:x.day,song:x.song_id,
    duration:x.duration,preview:x.audio,kind:x.kind,own_work:x.own_work,reissue:again?x:undefined},
    again?undefined:x,options.covers,options.publicPage,personal);
  if(saved&&who===owner()&&location.href===url&&!again)refresh();
}

function plannedStatus(x:Release){
  if(!x.release_at||!x.mine)return releaseStatus(x);
  const count=x.listeners?x.listeners.aanhang+x.listeners.followers:0;
  return `<div class="small" data-release-status>${esc(planned(x))} · ${t(x.card?'released.alone':'released.before')} ${count?t('released.then',{listeners:String(count)}):''}
    ${x.card?'':`<button type="button" class="sm" data-release-secret>${icon('key')} ${t('released.secret')}</button><section hidden></section>`}</div>`;
}

/** The release page: /scene/bands/{band}/r/{id}. */
export async function showRelease(main: HTMLElement, band: number, id: number, card = 0) {
  css();
  const sent = performance.now();
  const r = await api<Release>('GET', `/api/releases/${id}`);
  const backTo = card ? `/scene/muzikanten/${card}` : `/scene/bands/${band}`;
  if (r.status===404 && await showUpcoming(main,band,card,id,backTo,()=>void showRelease(main,band,id,card))) return;
  const refresh=()=>void showRelease(main,band,id,card);
  if (r.status===404) {
    const info=await api<Release>('GET',`/api/releases/${id}?withdrawal=1`,undefined,true);
    const x=info.j;
    if(info.ok&&x?.state==='withdrawn'&&x.band===band&&(x.card??0)===card){
      main.innerHTML=`<section class="tkpanel" id="relGone"><p>${t('discussion.withdrawn',{name:esc(x.band_name)})}</p>
        <div class="row"><a class="btn" href="${backTo}">${icon('back')} ${esc(x.band_name)}</a>
        ${x.mine&&!x.video_locked?`<button type="button" class="pri" data-reissue>${t('discussion.again')}</button>`:''}</div></section>`;
      document.title=t('publish.withdrawn')+' · Akkoord';
      const button=main.querySelector<HTMLButtonElement>('[data-reissue]');
      if(button)button.onclick=()=>void editHere(x,refresh);
      if(button&&location.hash==='#edit-release')button.click();
      return;
    }
  }
  if (!r.ok || r.j.band !== band || (r.j.card ?? 0) !== card) {
    main.innerHTML = `<header><a class="sm btn tkback" href="${backTo}" aria-label="${uiAttribute('venue.back')}">${icon('back')}</a><h2>${t('publish.release')}</h2></header>
      <p class="tkpanel" id="relGone">${t('publish.gone')}</p>`;
    document.title = t('publish.release')+' · Akkoord';
    return;
  }
  const x = r.j;
  document.title = `${x.title} · ${x.band_name} · Akkoord`;
  main.innerHTML = `<header><a class="sm btn tkback" href="${backTo}" aria-label="${uiAttribute('uiOpnames.terugNaar')} ${esc(x.band_name)}">${icon('back')}</a><h2>${esc(x.band_name)}</h2></header>
    <div class="tkpanel relpage" id="relPage">
      <div class="relmeta">
        ${plannedStatus(x)}
        <div class="relheading">${coverHtml(x,180)}
          <div><h2 id="relTitle">${esc(x.title)}</h2>
            <p class="small"><a href="${backTo}">${esc(x.band_name)}</a>${x.kind ? ' · ' + releaseKinds[x.kind] : ''}</p>
            ${x.released_at?`<time class="small" data-release-day datetime="${new Date(x.released_at).toISOString()}">${esc(new Date(x.released_at).toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short',year:'numeric'}))}</time>`:''}
            <p class="small">${icon('eye')} ${esc(AUD[x.audience])}${x.updated ? ` · <span class="rbadge" id="relUpdated" data-tip="${uiAttribute('uiOpnames.deBandHeeftDeTake')}">${uiText('uiOpnames.bijgewerkt')}</span>` : ''}</p></div>
        </div>
        ${x.video ? `<div data-release-video></div>${x.premiere_until ? '' : `<strong>${esc(t('relfilm.sound'))}</strong>`}` : ''}
        ${x.premiere ? '<ak-premiere></ak-premiere>' : ''}
        ${releaseWave(x)}
        <div data-release-actions>
          ${x.audio ? previewHtml(releaseURL(x.audio),x.title,x.band_name,x.duration??0,true)+saveButton(x)+recButton(x) : ''}
          <button class="sm" data-rel-share>${icon('share')} ${uiText('setlist.share')}</button>
          ${x.mine ? x.video_locked?'':`<button class="sm" type="button" data-edit-release>${icon('pencil')} ${uiText('firstchannel.edit')}</button>` : reportButton('release', x.id).replace('class="ctxi"', 'class="sm"')}
          ${x.download ? `<a class="btn sm" href="${esc(bp(x.download))}" download>${icon('download')} ${uiText('account.download')}</a>` : ''}
          ${x.followed !== undefined ? followButton(card ? 'card' : 'band', card || x.band, x.followed, x.band_name) : ''}
        </div>
        ${releaseInfo(x)}
        ${recLines(x, true)}
      </div>
      ${discussionHtml(x)}
    </div>`;
  const edit=main.querySelector<HTMLButtonElement>('[data-edit-release]');
  if(edit)edit.onclick=()=>void editHere(x,refresh);
  if(edit&&location.hash==='#edit-release'){
    history.replaceState(history.state,'',location.pathname+location.search);
    edit.click();
  }
  const secret=main.querySelector<HTMLButtonElement>('[data-release-secret]');
  if(secret)secret.onclick=()=>{
    const target=secret.nextElementSibling as HTMLElement;
    target.hidden=!target.hidden;
    if(!target.hidden&&!target.childElementCount)void previewLinks(target,x);
  };
  main.querySelector<HTMLButtonElement>('[data-rel-share]')!.onclick = () => shareRelease(x);
  if (x.video) mountReleaseVideo(main.querySelector<HTMLElement>('[data-release-video]')!, {
    name: x.title, src: { s: x.video, z: x.low_video || '', play: '/api/releases/' + x.id + '/play' },
  });
  mountPremiere(main, x, sent, () => { void showRelease(main, band, id, card) });
  bindDiscussion(main, x);
  const tip = main.querySelector<HTMLButtonElement>('[data-recommend]');
  if (tip) tip.onclick = () => recommend(x, () => { if (main.contains(tip)) void showRelease(main, band, id, card) });
  const ownCredit = x.credits?.find(c => c.request);
  if (ownCredit) for (const b of main.querySelectorAll<HTMLButtonElement>('[data-credit]')) b.onclick = async () => {
    const outside = main.querySelector<HTMLInputElement>('[name=creditPublic]')!.checked;
    if (await answerCredit(x.id, ownCredit.request!, b.dataset.credit === 'yes', outside)) await showRelease(main, band, id, card);
  };
  main.onclick = async e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-save-release]');
    if (!b) return;
    b.disabled = true;
    if (await saveRelease(x)) b.outerHTML = saveButton(x);
    else b.disabled = false;
  };
}

/** Releases on a band's page: what this viewer may see. Empty: nothing shown. */
export async function bandReleases(el: HTMLElement, band: number): Promise<{ name: string; followed?: boolean; own?: boolean } | null> {
  css();
  const r = await api<{ name: string; releases: Release[]; upcoming?: Upcoming[]; followed?: boolean; own?: boolean }>('GET', `/api/directory/${band}/channel`, undefined, true);
  if (!r.ok) { el.innerHTML = ''; return null }
  el.innerHTML = r.j.releases.length ? `<div class="row"><h3>${uiText('firstchannel.listen')}</h3><button data-channel-play>${icon('play')} ${uiText('firstchannel.play')}</button></div><ul class="rellist" id="tCardReleases">${r.j.releases.map(x => `<li data-release="${x.id}">${coverHtml(x, 48)}
      <span class="grow"><a class="relt" href="${esc(x.page)}">${esc(x.title)}</a><br><span class="small">${x.premiere_until ? `${uiText('uiOpnames.nuInPremiere')} ` : ''}${esc(longDay(x.day))}${x.updated ? ' · Bijgewerkt' : ''}</span></span></li>`).join('')}</ul>` : '';
  if (r.j.upcoming?.length) {
    const soon = document.createElement('section');
    el.prepend(soon);
    upcomingList(soon, r.j.upcoming);
  }
  bindChannel(el, r.j.releases, r.j.followed);
  return { name: r.j.name, followed: r.j.followed, own: r.j.own };
}

// ---------- Band → Bandpagina → Releases ----------

let ownList: Release[] = [];
let ownCovers = true, ownPublicPage = '';

/** A listener can represent several bands. Keep management in the release's workspace. */
export function manageReleasePath(x: Release) {
  if (x.card) return `/ik/opnames#release-${x.id}`;
  const slug = app.me?.bands?.find(b => b.id === x.band)?.slug;
  const prefix = slug && app.me?.workspace.id !== x.band ? '/b/' + slug : '';
  return `${prefix}/band/bandpagina#release-${x.id}`;
}

export { startRelease, bindReleaseDrop } from './releasestart.ts';
export function startBandRelease(button: HTMLButtonElement) {
  return startRelease(button);
}

/** The band's own releases (lids): edit, cover and withdraw. */
export async function showOwnReleases(el: HTMLElement) {
  css();
  if (!may('beheer')) { el.innerHTML = ''; return }
  const [r, nr] = await Promise.all([
    api<{ releases: Release[]; covers: boolean; public_page?: string }>('GET', '/api/band/releases', undefined, true),
    api<BandNumbers>('GET', '/api/band/numbers', undefined, true)]);
  if (!r.ok) { el.innerHTML = ''; return }
  const nums = nr.ok ? nr.j : null, now = new Date();
  const plays = (x: Release) => {
    if (!nums) return '';
    const n = nums.releases.find(p => p.id === x.id);
    if (!n && x.state === 'withdrawn') return '';
    const weeks = lastWeeks(n?.weeks ?? [], now), top = Math.max(1, ...weeks.map(w => w.plays));
    const label = t('plays.chart', { counts: weeks.map(w => w.plays).join(', ') });
    return `<span class="relplays small" data-plays="${n?.total ?? 0}"><span class="relbars" role="img" aria-label="${esc(label)}">${weeks.map(w => `<i class="${w.plays ? 'on' : ''}" style="height:${Math.round(100 * w.plays / top)}%"></i>`).join('')}</span><span>${esc(playsLine(n, nums.week))}</span></span>`;
  };
  ownList = r.j.releases; ownCovers = r.j.covers; ownPublicPage = r.j.public_page ?? '';
  const row = (x: Release) => {
    const gone = x.state === 'withdrawn';
    const why = x.hidden ? uiText('uiOpnames.verborgenDoorBeheer') : gone ? (x.take_gone ? uiText('uiOpnames.ingetrokkenDeTakeIsNiet') : t('publish.withdrawn')) : AUD[x.audience] + (x.chosen && x.chosen !== x.audience ? ` ${uiText('uiOpnames.eenCoverBlijftOpDeze2')}` : '');
    return `<li data-release="${x.id}" id="bRelease-${x.id}" tabindex="-1" class="${gone ? 'gone' : ''}">${coverHtml(x, 48)}<span class="grow">${gone ? `<b>${esc(x.title)}</b>` : `<a class="relt" href="${esc(x.page)}">${esc(x.title)}</a>`}
      <br><span class="small">${esc(planned(x) || longDay(x.day))} · ${esc(why)}${x.work==='cover'?' · '+t('publish.coverSong'):x.own_work?' · '+t('uiOpnames.eigenWerk'):''}${x.updated && !gone ? ' · ' + t('uiOpnames.bijgewerkt') : ''}${x.public_url && !gone ? ` · <a href="${esc(x.public_url)}" target="_blank" rel="noopener">${uiText('firstchannel.public')}</a>` : ''}</span>${releaseStatus(x, false)}${plays(x)}</span>
      ${gone ? '' : `<span class="acts">${x.video_locked ? '' : `<button type="button" class="sm" data-rel="edit">${icon('pencil')} ${uiText('firstchannel.edit')}</button>`}<button type="button" class="sm" data-rel="withdraw">${icon('x')} ${uiText('firstchannel.withdraw')}</button></span>`}</li>`;
  };
  const sum = nums && summary(nums);
  el.innerHTML = `<h3 id="uitgavenH">${icon('send')} ${t('firstchannel.releases')}</h3>
    <button type="button" data-band-release>${icon('send')} ${t('rs.start')}</button>
    <p class="small">${t('publish.start')}</p>
    ${sum ? `<div id="relNums" role="group" aria-label="${esc(t('plays.title'))}"><span id="relFollowers">${icon('users')} <b>${esc(sum.followers)}</b></span><span id="relWeek">${icon('play')} <b>${esc(sum.week)}</b></span></div>
    <p class="small" id="relNumsWhy">${esc(t('plays.why'))}</p>` : ''}
    ${ownList.length ? `<ul class="rellist" id="bRelList">${ownList.map(row).join('')}</ul>` : `<p class="small" id="bRelNone">${uiText('uiOpnames.nogNietsUitgebracht')}</p>`}`;
}

export function initOwnReleases(el: HTMLElement) {
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rel], [data-band-release]');
    if (!b) return;
    if (b.hasAttribute('data-band-release')) return startBandRelease(b);
    const id = +b.closest<HTMLElement>('[data-release]')!.dataset.release!, x = ownList.find(r => r.id === id);
    if (!x) return;
    if (b.dataset.rel === 'edit') {
      if (await releaseDialog({ id: x.media_id ?? x.recording ?? 0, name: x.take_name ?? x.title, day: x.day }, x, ownCovers, ownPublicPage)) showOwnReleases(el);
      return;
    }
    if (b.dataset.rel === 'withdraw') arm(b, uiText('uiAgenda.echtIntrekken'), async () => {
      const r = await api('PUT', `/api/band/releases/${id}`, { state: 'withdrawn' });
      if (!r.ok) { toast(uiText('uiAgenda.intrekkenLukteNiet'), 4000, 'shake'); return }
      toast(uiText('uiOpnames.ingetrokkenDePaginaIsWeg'), 4000);
      showOwnReleases(el);
    });
  });
}

/** For a take's menu: whether this server lets covers go beyond the aanhang, and the band's public page ("" = off). */
export async function releaseOptions(): Promise<{ covers: boolean; publicPage: string }> {
  const r = await api<{ covers: boolean; public_page?: string }>('GET', '/api/band/releases', undefined, true);
  return { covers: !r.ok || r.j.covers !== false, publicPage: r.ok ? r.j.public_page ?? '' : '' };
}
