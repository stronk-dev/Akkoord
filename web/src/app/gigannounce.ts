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
  return `<button type="button" class="sm" data-a="announce" data-id="${e.id}">${icon(past(e.day) ? 'users' : 'megaphone')} ${past(e.day) ? 'Hoe ging het' : 'Laten weten'}</button>`;
}

export function audienceLine(p: Gig) {
  const e = p.event, a = p.announcement;
  const viewers = [a?.followers && 'volgers', e.visibility === 'hub' && 'Scene-agenda', e.visibility === 'aanhang' && 'aanhang',
    (e.public && p.public_agenda || p.page_gig) && 'openbaar', a?.plein && 'een plein', a?.support && 'support gezocht'].filter(Boolean);
  return `<div class="small" id="gigAudience">Bekendgemaakt aan ${viewers.join(', ') || 'niemand buiten de band'} · ${announceButton({ ...e, kind: 'optreden' })}</div>`;
}

export async function gigSheet(id: number, done?: () => void) {
  const body = inspector('Optreden');
  body.innerHTML = '<p>Optreden laden…</p>';
  const anchor = body.firstElementChild!;
  const path = '/api/scene/events/' + id;
  const r = await api<Gig>('GET', path);
  if (!anchor.isConnected) return;
  if (!r.ok) { body.innerHTML = '<p>Dit optreden is niet beschikbaar.</p>'; return }
  const p = r.j, e = p.event;
  if (!p.announcement || e.kind !== 'gig' || e.state !== 'bevestigd') {
    body.innerHTML = `<p>Voor deze afspraak regel je de aanmeldingen bij <a href="/scene/${id}">Organiseren</a>.</p>`;
    return;
  }
  const when = `${esc(e.band_name)} · ${esc(e.day.split('-').reverse().join('-'))} ${esc(e.start)}`;
  if (past(e.day)) {
    const names = p.rsvps?.filter(x => x.status === 'going').map(x => esc(x.name)) ?? [];
    body.innerHTML = `<h3>Hoe ging het</h3><p>${when}</p><p>Alleen voor de band · Wie ‘Ik kom’ zei</p>
      ${names.length ? '<ul><li>' + names.join('</li><li>') + '</li></ul>' : '<p>Geen aanmeldingen.</p>'}`;
    return;
  }
  const [pl] = await Promise.all([api<{pleinen: {id:number; title:string; state:string}[]}>('GET','/api/pleinen'), loadRegions()]);
  if (!anchor.isConnected) return;
  const open = pl.ok ? pl.j.pleinen.filter(x => x.state === 'open') : [];
  // The previous gig never grants this one a wider audience.
  const audience = p.public_agenda && (e.public || p.page_gig) ? 'public' : e.visibility === 'hub' ? 'scene' : e.visibility === 'aanhang' ? 'aanhang' : 'band';
  const levels = [['band','Alleen de band'],['aanhang','Band en aanhang'],['scene','Scene · iedereen op Akkoord'],
    ['public', p.public_agenda ? 'Iedereen · ook zonder account' : 'Iedereen · hier niet beschikbaar']];
  const tick = (name: string, label: string, on = false, off = false) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}${off ? ' disabled' : ''}> <span>${label}</span></label>`;
  body.innerHTML = `<form id="gigAnnounce" class="form"><h3>Laten weten</h3><p>${when}</p>
    <fieldset class="field"><legend>Wie mag dit zien?</legend>
      ${levels.map(([v,label])=>`<label class="check"><input type="radio" name="audience" value="${v}"${v===audience?' checked':''}${v==='public'&&!p.public_agenda?' disabled':''}><span>${label}</span></label>`).join('')}
      <p class="small" data-reach aria-live="polite"></p>
    </fieldset>
    <div class="field">
    ${tick('followers', `Volgers van ${esc(e.band_name)} · ${p.announcement.followers ? 'al gemeld' : 'een melding in de bel'}`, p.announcement.followers, p.announcement.followers)}
    ${tick('support', 'Support gezocht · oproep in Spelen', !!p.announcement.support)}
    <div data-support>
      ${p.announcement.support ? `<p class="small"><a href="/scene/spelen/bericht/${p.announcement.support}">Bekijk of bewerk de oproep</a>. Vink uit om de oproep te sluiten.</p>`
        : `<label class="field"><span>Wat voor band zoeken jullie? (niet verplicht)</span><textarea rows="2" name="support_text" maxlength="600" placeholder="Bijvoorbeeld een folkband voor een set van 30 minuten"></textarea></label>
          <p class="small">Muzikanten zien jullie bandnaam, datum, regio, gedeelde genres en deze oproep. Het optreden zelf blijft afgeschermd als je de Scene-agenda uit laat.</p>`}
    </div>
    ${tick('promo', 'Een bericht in een plein · muzikanten op Akkoord', false, !p.public_agenda || !open.length)}
    <label class="field" data-choose><span>Plein · één promo per band per week</span><select name="plein"><option value="">Kies een plein</option>${open.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</select></label>
    ${!open.length ? '<p class="small">Geen open plein beschikbaar.</p>' : ''}
    <p class="small">Volgers kun je vanaf Scene een melding sturen. In een plein kun je alleen een openbaar optreden delen.</p></div>
    <label class="field"><span>Regio</span><select name="region">${regionOptions(e.region)}</select></label>
    <label class="field"><span>Tekst bij het optreden en in het pleinbericht</span><textarea rows="3" maxlength="1000" name="blurb">${esc(e.blurb)}</textarea></label>
    <p class="small">Zet geen adres in de tekst. Het adres uit Organiseren is alleen voor aangemelde bezoekers.</p>
    <p class="small"><a href="/scene/${id}">Organiseren en aanmeldingen</a></p>
    <p role="alert"></p><div class="actions"><button class="pri">Opslaan en bekendmaken</button></div></form>`;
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
      ? 'Ook op de uitagenda, in iCal en op jullie openbare bandpagina als die optredens toont. De locatie uit de planner blijft privé.'
      : scene ? 'Op de agenda van de Scene en op jullie kaart voor ingelogde bands.'
      : v==='aanhang' ? 'Alleen de band en jullie aanhang zien dit optreden.' : 'Dit optreden blijft binnen de band.';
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
      f.querySelector('[role=alert]')!.textContent = res.j?.message || res.j?.error || 'Opslaan lukte niet.';
      return;
    }
    closeInspector();
    toast('Bekendmaking opgeslagen.', 2500, 'nod');
    done?.();
  };
}
