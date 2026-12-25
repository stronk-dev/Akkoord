import { serverProblem, saveProblem } from './serverproblem.ts';
import { t as uiText, uiAttribute } from './i18n.ts';
// One audience sheet for the planner, appointment and scene event.
// The server supplies the last band's choices separately from what is live.
import { api, esc, inspector, closeInspector, toast, may } from './core.ts';
import { icon } from './icons.ts';
import { isoLocal } from './quorum.ts';
import { loadRegions, regionOptions } from './regions.ts';

interface Choices { support?: number; followers: boolean; scene: boolean; public: boolean; plein: number; at: number }
interface Gig {
  event: { id: number; rev: number; scene_rev: number; day: string; start: string; band_name: string; kind: string; state: string;
    visibility: string; region: string; blurb: string; public?: boolean };
  announcement?: Choices; last_announcement?: Choices; public_agenda?: boolean; page_gig?: boolean;
  rsvps?: { name: string; status: string }[];
}
const past = (day: string) => day < isoLocal(new Date());
export function announceButton(e: { id: number; kind: string; state?: string; day: string; scene_kind?: string }) {
  if (e.kind !== 'optreden' || e.scene_kind && e.scene_kind !== 'gig' || e.state !== 'bevestigd' || !may('beheer')) return '';
  return `<button type="button" class="sm" data-a="announce" data-id="${e.id}">${icon(past(e.day) ? 'users' : 'megaphone')} ${past(e.day) ? uiText('firstday.went') : uiText('firstday.notify')}</button>`;
}

export function audienceLine(p: Gig) {
  const e = p.event, a = p.announcement;
  const viewers = [a?.followers && uiText('uiAgenda.publiekVolgers'), e.visibility === 'hub' && uiText('uiAgenda.publiekSceneAgenda'), e.visibility === 'aanhang' && uiText('uiAgenda.publiekAanhang'),
    (e.public && p.public_agenda || p.page_gig) && uiText('uiAgenda.publiekOpenbaar'), a?.plein && uiText('uiAgenda.eenPlein'), a?.support && uiText('uiAgenda.publiekSupportGezocht')].filter(Boolean);
  return `<div class="small" id="gigAudience">${uiText('uiAgenda.bekendgemaaktAan')} ${viewers.join(', ') || uiText('uiAgenda.niemandBuitenDeBand')} · ${announceButton({ ...e, kind: 'optreden' })}</div>`;
}

export async function gigSheet(id: number, done?: () => void) {
  const body = inspector(uiText('firstsub.gig'));
  body.innerHTML = `<p>${uiText('uiAgenda.optredenLaden')}</p>`;
  const anchor = body.firstElementChild!;
  const path = '/api/scene/events/' + id;
  const r = await api<Gig>('GET', path);
  if (!anchor.isConnected) return;
  if (!r.ok) { body.innerHTML = `<p>${uiText('uiAgenda.ditOptredenIsNietBeschikbaar')}</p>`; return }
  const p = r.j, e = p.event;
  if (!p.announcement || e.kind !== 'gig' || e.state !== 'bevestigd') {
    body.innerHTML = `<p>${uiText('uiAgenda.voorDezeAfspraakRegelJe')} <a href="/scene/${id}">${uiText('firstday.organise')}</a>.</p>`;
    return;
  }
  const when = `${esc(e.band_name)} · ${esc(e.day.split('-').reverse().join('-'))} ${esc(e.start)}`;
  if (past(e.day)) {
    const names = p.rsvps?.filter(x => x.status === 'going').map(x => esc(x.name)) ?? [];
    body.innerHTML = `<h3>${uiText('firstday.went')}</h3><p>${when}</p><p>${uiText('uiAgenda.alleenVoorDeBandWie')}</p>
      ${names.length ? '<ul><li>' + names.join('</li><li>') + '</li></ul>' : `<p>${uiText('uiAgenda.geenAanmeldingen')}</p>`}`;
    return;
  }
  const [pl] = await Promise.all([api<{pleinen: {id:number; title:string; state:string}[]}>('GET','/api/pleinen'), loadRegions()]);
  if (!anchor.isConnected) return;
  const open = pl.ok ? pl.j.pleinen.filter(x => x.state === 'open') : [];
  // The previous gig never grants this one a wider audience.
  const audience = p.public_agenda && (e.public || p.page_gig) ? 'public' : e.visibility === 'hub' ? 'scene' : e.visibility === 'aanhang' ? 'aanhang' : 'band';
  const levels = [['band',uiText('live.band')],['aanhang',uiText('talk.audAanhang')],['scene',uiText('uiAgenda.sceneIedereenOpAkkoord')],
    ['public', p.public_agenda ? uiText('uiAgenda.iedereenOokZonderAccount') : uiText('uiAgenda.iedereenHierNietBeschikbaar')]];
  const tick = (name: string, label: string, on = false, off = false) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}${off ? ' disabled' : ''}> <span>${label}</span></label>`;
  body.innerHTML = `<form id="gigAnnounce" class="form"><h3>${uiText('firstday.notify')}</h3><p>${when}</p>
    <fieldset class="field"><legend>${uiText('uiAgenda.wieMagDitZien')}</legend>
      ${levels.map(([v,label])=>`<label class="check"><input type="radio" name="audience" value="${v}"${v===audience?' checked':''}${v==='public'&&!p.public_agenda?' disabled':''}><span>${label}</span></label>`).join('')}
      <p class="small" data-reach aria-live="polite"></p>
    </fieldset>
    <div class="field">
    ${tick('followers', `${uiText('uiAgenda.volgersVan')} ${esc(e.band_name)} · ${p.announcement.followers ? uiText('uiAgenda.alGemeld') : uiText('uiAgenda.eenMeldingInDeBel')}`, p.announcement.followers, p.announcement.followers)}
    ${tick('support', uiText('uiAgenda.supportGezochtOproepInSpelen'), !!p.announcement.support)}
    <div data-support>
      ${p.announcement.support ? `<p class="small"><a href="/scene/spelen/bericht/${p.announcement.support}">${uiText('uiAgenda.bekijkOfBewerkDeOproep')}</a>${uiText('uiAgenda.vinkUitOmDeOproep')}</p>`
        : `<label class="field"><span>${uiText('uiAgenda.watVoorBandZoekenJullie')}</span><textarea rows="2" name="support_text" maxlength="600" placeholder="${uiAttribute('uiAgenda.bijvoorbeeldEenFolkbandVoorEen')}"></textarea></label>
          <p class="small">${uiText('uiAgenda.muzikantenZienJullieBandnaamDatum')}</p>`}
    </div>
    ${tick('promo', uiText('uiAgenda.eenBerichtInEenPlein'), false, !p.public_agenda || !open.length)}
    <label class="field" data-choose><span>${uiText('uiAgenda.pleinEenPromoPerBand')}</span><select name="plein"><option value="">${uiText('uiAgenda.kiesEenPlein')}</option>${open.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</select></label>
    ${!open.length ? `<p class="small">${uiText('uiAgenda.geenOpenPleinBeschikbaar')}</p>` : ''}
    <p class="small">${uiText('uiAgenda.volgersKunJeVanafScene')}</p></div>
    <label class="field"><span>${uiText('firstsub.region')}</span><select name="region">${regionOptions(e.region)}</select></label>
    <label class="field"><span>${uiText('uiAgenda.tekstBijHetOptredenEn')}</span><textarea rows="3" maxlength="1000" name="blurb">${esc(e.blurb)}</textarea></label>
    <p class="small">${uiText('uiAgenda.zetGeenAdresInDe')}</p>
    <p class="small"><a href="/scene/${id}">${uiText('uiAgenda.organiserenEnAanmeldingen')}</a></p>
    <p role="alert"></p><div class="actions"><button class="pri">${uiText('uiAgenda.opslaanEnBekendmaken')}</button></div></form>`;
  const f = body.querySelector('form')!;
  const input = (n: string) => f.elements.namedItem(n) as HTMLInputElement;
  const followers = input('followers'), promo = input('promo');
  const selected = () => (f.elements.namedItem('audience') as RadioNodeList).value;
  const update = () => {
    const v = selected(), broad = v==='public', scene = broad || v==='scene';
    followers.disabled = !scene || !!p.announcement?.followers;
    if (!scene && !p.announcement?.followers) followers.checked = false;
    promo.disabled = !broad || !open.length;
    if (promo.disabled) promo.checked = false;
    f.querySelector('[data-reach]')!.textContent = broad
      ? uiText('uiAgenda.ookOpDeUitagendaIn')
      : scene ? uiText('uiAgenda.opDeAgendaVanDe')
      : v==='aanhang' ? uiText('uiAgenda.alleenDeBandEnJullie') : uiText('uiAgenda.ditOptredenBlijftBinnenDe');
    f.querySelector<HTMLElement>('[data-choose]')!.hidden = !promo.checked;
    f.querySelector<HTMLElement>('[data-support]')!.hidden = !input('support').checked;
    input('plein').required = promo.checked;
  };
  f.onchange = update;
  update();
  f.onsubmit = async ev => {
    ev.preventDefault();
    const save = f.querySelector('button')!;
    if (save.disabled) return;
    save.disabled = true;
    const audience = selected();
    const res = await api('PUT', path + '/announce', { rev: e.rev, scene_rev: e.scene_rev, scene: audience === 'scene' || audience === 'public', aanhang: audience === 'aanhang',
      followers: !followers.disabled && followers.checked, public: audience === 'public', page_gig: !!p.page_gig,
      support: input('support').checked, support_text: input('support_text')?.value ?? '',
      plein: promo.checked ? +input('plein').value : 0, region: input('region').value, blurb: input('blurb').value });
    if (!f.isConnected) return;
    save.disabled = false;
    if (!res.ok) {
      f.querySelector('[role=alert]')!.textContent = serverProblem(res.j) ?? saveProblem(res.status);
      return;
    }
    closeInspector();
    toast(uiText('uiError.gig_saved'), 2500, 'nod');
    done?.();
  };
}
