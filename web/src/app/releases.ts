import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Releases (DESIGN §7.0.5): a lid turns a published take into a release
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

import { releaseURL, forgetTravel } from './travel.ts';
import { formDialog, $, api, esc, toast, arm, bp, may, owner, app, nav } from './core.ts';
import { answerCredit, bindChannel, readDetails, releaseInfo, shareRelease, suggestions, type Credit, type ExternalLink } from './releaseinfo.ts';
import { icon } from './icons.ts';
import { releaseWave, bindDiscussion, discussionHtml } from './releasecomments.ts';
import { previewHtml } from './preview.ts';
import { mountPremiere } from './premiere.ts';
import { recommend, recButton, recLines, type RecOwner, type Recommendation } from './recommend.ts';
import { reportButton } from './report.ts';
import { uploadPicture } from './profile.ts';
import { followButton } from './volgen.ts';
import { publicPageOn, chooseReleaseTake } from './bandpage.ts';
import { lastWeeks, playsLine, summary, type BandNumbers } from './cijfers.ts';

import { t } from './i18n.ts';
import { mountReleaseVideo } from './videos.ts';
import type { MItem } from './media.ts';

export const releaseKinds = { demo: 'Demo', live: 'Live', studio: 'Studio' } as const;
export interface Release {
  media_id?: number; video_locked?: boolean; video?: string; low_video?: string;
  comment_mode?: 'on' | 'aanhang';
  recommendable?: boolean; rec_owners?: RecOwner[]; recs?: Recommendation[];
  credits?: Credit[]; links?: ExternalLink[]; wave?: string; cover_only?: boolean;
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
export interface TakeRef { video?: boolean; newCard?: string; kind?: Release['kind']; id: number; name: string; day: string; own_work?: boolean }

export function saveButton(x: Release) {
  return `<button type="button" class="sm" data-save-release="${x.id}" aria-pressed="${!!x.saved}">${icon(x.saved ? 'check' : 'plus')} ${x.saved ? 'Bewaard' : uiText('firstcard.save')}</button>`;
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
#relShare textarea,#relShare input{max-width:100%;width:100%;font-size:16px}
#relShare svg[role=img]{display:block;margin:auto;max-width:100%}
#relRights[hidden]{display:none}
#relPage section h3{margin:8px 0}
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
`;
function css() {
  if (document.getElementById('releaseCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'releaseCss', textContent: CSS }));
}

export const planned = (x: Release) => x.release_at ? (x.premiere ? `${uiText('uiOpnames.premiereOp')} ` : `${uiText('uiOpnames.ingeplandVoor')} `) + new Date(x.release_at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '';
const localDateTime = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map(w => [...w][0]).join('').toUpperCase() || '♪';

/** The cover: the picture, or the band's initials. */
export function coverHtml(r: Release, size = 56) {
  css();
  return r.cover_url ? `<img class="relcov" src="${esc(bp(r.cover_url))}" alt="" width="${size}" height="${size}" style="--s:${size}px" decoding="async">`
    : `<span class="relcov" style="--s:${size}px" aria-hidden="true">${esc(initials(r.band_name))}</span>`;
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
  if (profile?.id && !profile.on) { toast(t('relfilm.card')); return }
  const rel = page.j.releases?.find(x => x.media_id === it.id && x.state === 'live');
  const ref: TakeRef = { video: true, id: it.id, day: it.night?.day || localDateTime(Date.now()).slice(0, 10),
    name: it.name.replace(/\.[a-z0-9]{2,5}$/i, '') || uiText('uiLiedjes.video'), kind: it.source_stream || it.night?.event ? 'live' : 'demo',
    newCard: profile && !profile.on ? profile.name : undefined };
  await releaseDialog(ref, rel, person ? page.j.covers_on : page.j.covers, person ? page.j.public_url : page.j.public_page, person);
}

/** Uitbrengen… (or Bewerken when rel is given). Resolves the saved release, or null.
 *  covers: this server lets covers go beyond the aanhang; publicPage: the band's public page slug ("" = off). */
export async function releaseDialog(take: TakeRef, rel?: Release, covers = true, publicPage = '', person = false): Promise<Release | null> {
  css();
  const endpoint = person ? '/api/me/releases' : '/api/band/releases';
  const back = document.activeElement as HTMLElement | null;
  const video = !!(take.video || rel?.media_id);
  const who = owner();
  const options = await suggestions(take.id, person, rel?.id, video);
  if (who !== owner()) return null;
  const own = rel ? !!rel.own_work : !!take.own_work;
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask');
    d.className = 'dlg'; d.id = 'relDlg'; d.setAttribute('aria-labelledby', 'relDlgT');
    const aud = rel?.chosen ?? (person ? 'scene' : 'aanhang'), cover = rel?.cover ?? 'none';
    d.innerHTML = `<form method="dialog" novalidate><h2 id="relDlgT">${icon('send')}<span>${rel ? t('publish.edit') : esc(t('publish.newTitle', { name: take.name }))}</span></h2>
      ${video ? `<p class="small">${esc(t('relfilm.info'))}</p>` : ''}
      <p class="small">${t('publish.about')}</p>
      <label class="dlgf"><span>${uiText('firstbook.title')}</span><input name="title" maxlength="80" value="${esc(rel?.title ?? take.name)}" required></label>
      <label class="dlgf"><span>${uiText('firstday.type')}</span><select name="kind"><option value="">${uiText('uiOpnames.geenSoort')}</option>${Object.entries(releaseKinds).map(([v, label]) => `<option value="${v}"${v === (rel?.kind ?? take.kind ?? (person ? 'demo' : '')) ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <label class="dlgf"><span>${uiText('uiOpnames.toelichtingNietVerplicht')}</span><textarea name="note" maxlength="1000" rows="3" placeholder="${uiAttribute('uiOpnames.waarEnWanneerOpgenomenWie')}">${esc(rel?.note ?? '')}</textarea>
        <span class="small">${uiText('uiOpnames.geenSongtekstEenRegelUit')}</span></label>
      <label class="dlgf"><span>${t('publish.date')}</span><input name="day" type="date" value="${esc(rel?.day ?? take.day)}"></label>
      ${!rel || rel.release_at ? `<fieldset><legend>${uiText('uiOpnames.wanneerUitbrengen')}</legend>
        ${!rel ? `<label class="check"><input type="checkbox" name="schedule"> ${uiText('uiOpnames.inplannenVoorLater')}</label>` : ''}
        <div id="relPlan"${rel ? '' : ' hidden'}><label class="dlgf"><span>${uiText('uiOpnames.datumEnTijd')}${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)})</span>
        <input name="release_at" type="datetime-local" value="${rel?.release_at ? localDateTime(rel.release_at) : ''}">
        <span class="small">${t(person ? 'publish.beforeOwn' : 'publish.beforeBand')}${video ? '' : ' ' + t('publish.beforeSecret')}</span></label>
        <label class="check"><input type="checkbox" name="premiere"${rel?.premiere ? ' checked' : ''}> ${uiText('uiOpnames.alsPremiere')}</label>
        <span class="small">${video ? esc(t('premfilm.about')) : t('publish.premiere')}</span>
        </div></fieldset>` : ''}
      <fieldset><legend>${uiText('uiOpnames.hoes')}</legend>
        <label class="check"><input type="radio" name="cover" value="none"${cover === 'none' ? ' checked' : ''}> ${person ? uiText('uiOpnames.mijnInitialen') : uiText('uiOpnames.initialenVanDeBand')}</label>
        ${person ? '' : `<label class="check"><input type="radio" name="cover" value="logo"${cover === 'logo' ? ' checked' : ''}> ${uiText('uiOpnames.logoVanDeBand')}</label>`}
        <label class="check"><input type="radio" name="cover" value="image"${cover === 'image' ? ' checked' : ''}> ${uiText('uiOpnames.eigenAfbeelding')}</label>
        <span class="relpick"><button type="button" class="sm" data-rel="pick">${icon('upload')} ${uiText('uiOpnames.afbeeldingKiezen')}</button> <span class="small mut" id="relFileName">${cover === 'image' ? uiText('uiOpnames.deHuidigeHoesBlijftTot') : ''}</span><input type="file" name="file" accept="image/png,image/jpeg,image/webp" hidden></span>
      </fieldset>
      <fieldset><legend>${uiText('uiOpnames.wieHoortHem')}</legend>
        ${person ? '' : `<label class="check"><input type="radio" name="aud" value="aanhang"${aud === 'aanhang' ? ' checked' : ''}> <span>${AUD.aanhang}<span class="small">${uiText('uiOpnames.jullieBandEnWieJullie')}</span></span></label>`}
        <label class="check"><input type="radio" name="aud" value="scene"${aud === 'scene' ? ' checked' : ''}> <span>${AUD.scene}<span class="small">${uiText('uiOpnames.iedereenMetEenAccountOp')}</span></span></label>
        <label class="check"><input type="radio" name="aud" value="public"${aud === 'public' ? ' checked' : ''}> <span>${AUD.public}<span class="small" id="relPublicNote">${person ? (publicPage ? uiText('uiOpnames.opJeOpenbareMuzikantpaginaEn') : uiText('uiOpnames.zetEerstJeOpenbarePagina')) : publicPage
          ? `${uiText('uiOpnames.opJullieOpenbareBandpaginaIn')}`
          : `${uiText('uiOpnames.alleenEigenWerkOpJullie')}`}</span></span></label>
        <p class="relwarn" id="relPublicWarn" role="status" hidden>${icon('lock')} <span>${t('publish.hiddenPage')}</span>
          ${!person && may('beheer') ? `<button type="button" class="sm" data-rel="pubon">${icon('globe')} ${uiText('uiOpnames.openbareBandpaginaAanzetten')}</button>` : ''}</p>
      </fieldset>
      <label class="check" id="relRights" hidden><input type="checkbox" name="rights"${aud === 'public' ? ' checked' : ''}> ${video ? esc(t('relfilm.rights')) : uiText('uiOpnames.iedereenDieTeHorenIs')}</label>
      ${options}
      <label class="check"><input type="checkbox" name="own"${own ? ' checked' : ''}> <span>${person ? uiText('uiOpnames.ikHebDeMuziekEn') : uiText('uiOpnames.eigenWerkDeBandMaakte')}<span class="small" id="relCoverNote"></span></span></label>
      <label class="check"><input type="checkbox" name="down"${rel?.allow_download ? ' checked' : ''}> <span>${video ? esc(t('relfilm.download')) : uiText('uiOpnames.downloadenToestaan')}<span class="small">${uiText('uiOpnames.alleenVoorEigenWerkStandaard')}</span></span></label>
      <label class="dlgf"><span>${uiText('uiOpnames.reactiesOpDeOpname')}</span>
        <select name="replies">${[['on',t('publish.listeners')], ...(person ? [] : [['aanhang',uiText('talk.audAanhang')]]), ['off',uiText('firstday.off')]].map(([value,label]) => `<option value="${value}"${(rel?.replies ?? (person ? 'off' : 'on')) === value ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <span class="small">${t('publish.comments')}</span></label>
      ${rel ? '' : `<label class="check"><input type="checkbox" name="announce" checked> <span>${t('publish.announce')}<span class="small">${person ? uiText('uiOpnames.jeVolgersKrijgenEenMelding') : t('publish.announceBand')}</span></span></label>`}
      ${take.newCard ? `<p>${t('publish.newCard', { name: '<b>'+esc(take.newCard)+'</b>' })}</p>` : ''}
      ${!person && !video && !rel ? `<p class="small">${t('publish.separate')}</p>` : ''}
      <div class="dlga"><button type="button" data-rel="no">${uiText('firstsub.cancel')}</button><button class="pri" id="relSave">${take.newCard ? uiText('uiOpnames.kaartAanzettenEnUitbrengen') : rel ? uiText('firstcard.save') : t('publish.action')}</button></div></form>`;
    document.body.append(d);
    const f = d.querySelector('form')!;
    const el = <T extends Element = HTMLInputElement>(n: string) => f.elements.namedItem(n) as unknown as T;
    if (!rel) el('schedule').onchange = () => {
      const later = el('schedule').checked;
      $('relPlan').hidden = !later;
      $('relSave').textContent = later ? t(take.newCard ? 'publish.scheduleCard' : 'uiBand.inplannen') : t(take.newCard ? 'uiOpnames.kaartAanzettenEnUitbrengen' : 'publish.action');
      if (later) el('release_at').focus();
    };
    const sync = () => {
      const isOwn = el('own').checked;
      const down = el('down');
      down.disabled = !isOwn; if (!isOwn) down.checked = false;
      const sceneRadio = f.querySelector<HTMLInputElement>('[name=aud][value=scene]')!;
      const publicRadio = f.querySelector<HTMLInputElement>('[name=aud][value=public]')!;
      publicRadio.disabled = !isOwn || (person && !publicPage);
      if (publicRadio.disabled && publicRadio.checked) sceneRadio.checked = true;
      sceneRadio.disabled = !isOwn && !covers;
      if (person) ($('relSave') as HTMLButtonElement).disabled = sceneRadio.disabled;
      if (!person && sceneRadio.disabled && sceneRadio.checked) f.querySelector<HTMLInputElement>('[name=aud][value=aanhang]')!.checked = true;
      $('relRights').hidden = !publicRadio.checked;
      $('relPublicWarn').hidden = !!publicPage || !publicRadio.checked;
      $('relCoverNote').textContent = person ? isOwn ? uiText('uiOpnames.jeKuntDownloadenToestaanEn') : covers ? uiText('uiOpnames.eenCoverIsAlleenVoor') : uiText('uiOpnames.jeKuntAlleenEigenWerk')
        : isOwn ? uiText('uiOpnames.muziekEnOpnameVanJullie')
        : covers ? uiText('uiOpnames.eenCoverKanNaarDe')
        : uiText('uiOpnames.eenCoverBlijftOpDeze');
    };
    f.addEventListener('change', e => {
      const t = e.target as HTMLInputElement;
      if (t.name === 'file' && t.files?.length) { f.querySelector<HTMLInputElement>('[name=cover][value=image]')!.checked = true; $('relFileName').textContent = t.files[0].name }
      sync();
    });
    sync();
    let done = false;
    const end = (v: Release | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    d.querySelector<HTMLButtonElement>('[data-rel=no]')!.onclick = () => end(null);
    d.querySelector<HTMLButtonElement>('[data-rel=pick]')!.onclick = () => f.querySelector<HTMLInputElement>('[name=file]')!.click();
    const pubOn = d.querySelector<HTMLButtonElement>('[data-rel=pubon]');
    if (pubOn) pubOn.onclick = async () => {
      pubOn.disabled = true;
      const slug = await publicPageOn();
      pubOn.disabled = false;
      if (!slug) return;
      publicPage = slug;
      $('relPublicNote').textContent = uiText('uiOpnames.opJullieOpenbareBandpaginaIn');
      toast(uiText('uiOpnames.deOpenbareBandpaginaStaatAan'), 4000, 'nod');
      sync();
    };
    d.onclose = () => end(null);
    f.onsubmit = async e => {
      e.preventDefault();
      if (who !== owner()) { end(null); return }
      const save = $('relSave') as HTMLButtonElement;
      const coverPick = (f.querySelector<HTMLInputElement>('[name=cover]:checked')?.value ?? 'none') as Release['cover'];
      const file = el('file').files?.[0];
      if (coverPick === 'image' && !file && rel?.cover !== 'image') { toast(uiText('uiOpnames.kiesEerstEenAfbeeldingVoor'), 5000, 'shake'); return }
      if (!$('relRights').hidden && !el('rights').checked) {
        toast(video ? t('relfilm.rights') : uiText('uiOpnames.vraagEerstToestemmingAanIedereen'));
        el('rights').focus();
        return;
      }
      const body: Record<string, unknown> = {
        ...readDetails(f), rights: el('rights').checked, replies: el<HTMLSelectElement>('replies').value,
        title: el('title').value.trim(), kind: el<HTMLSelectElement>('kind').value, note: el<HTMLTextAreaElement>('note').value, day: el('day').value,
        audience: f.querySelector<HTMLInputElement>('[name=aud]:checked')?.value ?? 'aanhang',
        own_work: el('own').checked, download: el('down').checked,
      };
      if (rel?.release_at || (!rel && el('schedule').checked)) {
        const input = el('release_at');
        const at = new Date(input.value).getTime();
        if (!Number.isFinite(at) || at <= Date.now() || localDateTime(at) !== input.value) {
          toast(uiText('uiOpnames.kiesEenGeldigeDatumEn')); input.focus(); return;
        }
        body.release_at = at;
        body.premiere = el('premiere').checked;
      }
      if (coverPick !== 'image') body.cover = coverPick;
      if (!rel) body[video ? 'media_id' : 'recording'] = take.id;
      if (!rel && el('announce').checked) body.post = '';
      save.disabled = true;
      if (take.newCard) {
        const c = await api<{ card: { id?: number } }>('GET', '/api/me/muzikantkaart');
        if (!c.ok || c.j.card.id || !(await api('PUT', '/api/me/muzikantkaart', { on: true, name: take.newCard })).ok) {
          toast(uiText('uiOpnames.controleerJeMuzikantkaartVoordatJe'));
          end(null);
          return;
        }
        take.newCard = undefined;
        save.textContent = t(body.release_at ? 'uiBand.inplannen' : 'publish.action');
        toast(uiText('firstcard.on'));
      }
      const r = await api<Release & { video_audio?: boolean; no_duration?: boolean; lyrics?: boolean; covers?: boolean; own_work?: boolean; release?: number; max?: number }>(rel ? 'PUT' : 'POST', rel ? `${endpoint}/${rel.id}` : endpoint, body);
      if (who !== owner() || !d.open) { end(null); return }
      save.disabled = false;
      if (!r.ok) {
        const j = r.j;
        if (j?.video_audio) { toast(t('relfilm.failed'), 6000, 'shake'); return }
        if (j?.no_duration) { toast(uiText('uiOpnames.voorEenPremiereMoetDe')); return }
        if (j?.details) { toast('Controleer de links en de gekozen muzikanten.'); return }
        if (j?.rights) { toast(video ? t('relfilm.rights') : uiText('uiOpnames.vraagEerstToestemmingAanIedereen')); return }
        if (j?.lyrics) { toast(uiText('uiOpnames.geenSongtekstInDeToelichting'), 7000, 'shake'); el<HTMLTextAreaElement>('note').focus(); return }
        toast(person && j?.max ? t('publish.limit', { n: j.max }) : person && r.status === 409 ? t('publish.releaseToast') : j?.covers ? uiText('uiOpnames.opDezeServerBlijftEen') : j?.own_work ? uiText('uiOpnames.downloadenKanAlleenBijEigen')
          : r.status === 409 && j?.release ? t('publish.conflict')
          : r.status === 403 ? uiText('uiOpnames.alleenLedenBrengenIetsUit') : uiText('firstsub.failed'), 6000, 'shake');
        return;
      }
      let saved = r.j;
      if (coverPick === 'image' && file) {
        const up = await uploadPicture(file, `${endpoint}/${saved.id}/cover`);
        if (up) { const again = await api<Release>('GET', `/api/releases/${saved.id}`, undefined, true); if (again.ok) saved = { ...saved, ...again.j } }
      }
      toast(planned(saved) || (rel ? t('publish.saved') : `${uiText('uiOpnames.uitgebrachtVoor')} ${AUD[saved.audience].toLowerCase()}.`), 4000, 'nod');
      end(saved);
      if (!rel) shareRelease(saved);
    };
    showForm();
    el('title').focus();
  });
}

/** The release page: /scene/bands/{band}/r/{id}. */
export async function showRelease(main: HTMLElement, band: number, id: number, card = 0) {
  css();
  const sent = performance.now();
  const r = await api<Release>('GET', `/api/releases/${id}`);
  const backTo = card ? `/scene/muzikanten/${card}` : `/scene/bands/${band}`;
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
      ${coverHtml(x, 220)}
      <div class="relmeta">
        <h2 id="relTitle">${esc(x.title)}</h2>
        <p class="small"><a href="${backTo}">${esc(x.band_name)}</a> · ${esc(planned(x) || longDay(x.day))}${x.kind ? ' · ' + releaseKinds[x.kind] : ''} · ${icon('eye')} ${esc(AUD[x.audience])}${x.updated ? ` · <span class="rbadge" id="relUpdated" data-tip="${uiAttribute('uiOpnames.deBandHeeftDeTake')}">${uiText('uiOpnames.bijgewerkt')}</span>` : ''}</p>
        ${x.video ? `<div data-release-video></div>${x.premiere_until ? '' : `<strong>${esc(t('relfilm.sound'))}</strong>`}` : ''}
        ${x.premiere ? '<ak-premiere></ak-premiere>' : ''}
        ${x.audio ? previewHtml(releaseURL(x.audio), x.title, x.band_name, x.duration ?? 0, true) : ''}
        ${releaseWave(x)}
        ${releaseInfo(x)}
        ${x.public_url ? `<p class="small" id="relPublic">${icon('globe')} ${uiText('uiOpnames.openbaar')} <a href="${esc(x.public_url)}" target="_blank" rel="noopener">${esc(location.origin + x.public_url)}</a></p>` : ''}
        <p class="row">${x.download ? `<a class="btn sm" href="${esc(bp(x.download))}" download>${icon('download')} ${uiText('account.download')}</a>` : ''}
          ${x.audio ? saveButton(x) + recButton(x) : ''}
          <button class="sm" data-rel-share>${icon('link')} ${uiText('setlist.share')}</button>
          ${x.followed !== undefined ? followButton(card ? 'card' : 'band', card || x.band, x.followed, x.band_name) : ''}
          ${x.mine ? `<a class="btn sm" href="${esc(manageReleasePath(x))}">${icon('pencil')} ${uiText('uiOpnames.bewerkenOfIntrekken')}</a>` : reportButton('release', x.id).replace('class="ctxi"', 'class="sm"')}</p>
        ${recLines(x, true)}
        ${x.post ? `<a class="btn" href="${esc(x.post)}">${icon('chat')} ${uiText('uiOpnames.berichtEnReacties')}</a>` : ''}
        ${discussionHtml(x)}
      </div>
    </div>`;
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
  const r = await api<{ name: string; releases: Release[]; followed?: boolean; own?: boolean }>('GET', `/api/directory/${band}/channel`, undefined, true);
  if (!r.ok) { el.innerHTML = ''; return null }
  el.innerHTML = r.j.releases.length ? `<div class="row"><h3>${uiText('firstchannel.listen')}</h3><button data-channel-play>${icon('play')} ${uiText('firstchannel.play')}</button></div><ul class="rellist" id="tCardReleases">${r.j.releases.map(x => `<li data-release="${x.id}">${coverHtml(x, 48)}
      <span class="grow"><a class="relt" href="${esc(x.page)}">${esc(x.title)}</a><br><span class="small">${x.premiere_until ? `${uiText('uiOpnames.nuInPremiere')} ` : ''}${esc(longDay(x.day))}${x.updated ? ' · Bijgewerkt' : ''}</span></span></li>`).join('')}</ul>` : '';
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

export async function startBandRelease(button: HTMLButtonElement) {
  if (!may('beheer') || button.disabled) return;
  const who = owner(), url = location.href;
  const current = () => who === owner() && location.href === url && button.isConnected;
  button.disabled = true;
  const r = await api<{ releases: Release[] }>('GET', '/api/band/releases');
  button.disabled = false;
  if (!current() || !r.ok) return;
  const existing = new Map<number, Release>();
  for (const x of r.j.releases) {
    if (x.recording && x.state !== 'withdrawn' && !x.media_id && !x.video_locked) existing.set(x.recording, x);
  }
  button.focus({ preventScroll: true });
  const take = await chooseReleaseTake(new Set(existing.keys()));
  if (!take || !current()) return;
  const release = existing.get(take.id);
  nav(release ? manageReleasePath(release) : `/opnames/${take.id}?uitbrengen=1`);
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
      <br><span class="small">${esc(planned(x) || longDay(x.day))} · ${esc(why)} · ${t(x.own_work ? 'uiOpnames.eigenWerk' : 'publish.coverSong')}${x.updated && !gone ? ' · ' + t('uiOpnames.bijgewerkt') : ''}${x.public_url && !gone ? ` · <a href="${esc(x.public_url)}" target="_blank" rel="noopener">${uiText('firstchannel.public')}</a>` : ''}</span>${plays(x)}</span>
      ${gone ? '' : `<span class="acts">${x.video_locked ? '' : `<button type="button" class="sm" data-rel="edit">${icon('pencil')} ${uiText('firstchannel.edit')}</button>`}<button type="button" class="sm" data-rel="withdraw">${icon('x')} ${uiText('firstchannel.withdraw')}</button></span>`}</li>`;
  };
  const sum = nums && summary(nums);
  el.innerHTML = `<h3 id="uitgavenH">${icon('send')} ${t('firstchannel.releases')}</h3>
    <button type="button" data-band-release>${icon('send')} ${t('uiScene.eenTakeVanDeBand')}</button>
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
