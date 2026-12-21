import { locale, t as uiText } from './i18n.ts';
import { t as pubText } from './i18n.ts';
// One account schedule for on-screen, push and mail notifications, and
// one weekly overview. Address consent stays with the verified address.
import { api, esc, toast } from './core.ts';
import { row, reveal } from './settingsui.ts';

interface Prefs {
  quiet: boolean; from: number; to: number; tz: number;
  digest: boolean; scene: boolean; band: boolean;
  email: boolean; legacy: boolean; available: boolean; verified: boolean;
}
interface Week {
  events?: { band: string; day: string; kind: string; start: string }[];
  pleinen?: { id: number; title: string; lines: { by: string; text: string }[] }[];
  upcoming?: number; matches?: number; lines?: { owner: string; title: string }[];
}
const pad = (h: number) => String(h).padStart(2, '0') + ':00';
const summary = (p: Prefs) => [
  p.quiet ? `${uiText('context.silent')} ${pad(p.from)}–${pad(p.to)}` : uiText('uiAgenda.geenStilleUren'),
  !p.band && !p.scene && !p.digest ? uiText('uiAgenda.weekoverzichtUit') : p.legacy ? 'weekoverzicht in app en per e-mail' : p.email ? 'weekoverzicht per e-mail' : 'weekoverzicht in de app',
].join(' · ');
const url = '/api/me/notifications';

function form(p: Prefs): string {
  const hours = (sel: number) => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? ' selected' : ''}>${pad(h)}</option>`).join('');
  const tick = (name: string, label: string, on: boolean) => `<label class="ntsw"><input type="checkbox" name="${name}"${on ? ' checked' : ''}> <span>${label}</span></label>`;
  return `<form id="plPrefs" class="form">
    ${tick('quiet', `<b>${uiText('agenda.rest')}</b>`, p.quiet)}
    <div class="field-pair hours">
      <label class="field"><span>${uiText('venue.from')}</span><select name="from">${hours(p.from)}</select></label>
      <label class="field"><span>${uiText('venue.until')}</span><select name="to">${hours(p.to)}</select></label>
    </div>
    <p class="small">${uiText('uiAgenda.danWachtenMeldingenOpAl')}</p>
    <div data-weekly><b>${uiText('uiAgenda.weekoverzicht')}</b>
      ${tick('band', 'Band · repetities en optredens', p.band)}
      ${tick('scene', pubText('publish.digest'), p.scene)}
      ${tick('digest', uiText('uiAgenda.pleinenNieuwsUitJePleinen'), p.digest)}
      <label class="field"><span>${uiText('chart.received')}</span><select name="channel">
        ${p.legacy ? `<option value="legacy" selected>${uiText('uiAgenda.bandPerEMailOverige')}</option>` : ''}
        <option value="app"${!p.email ? ' selected' : ''}>${uiText('copy.inApp')}</option>
        <option value="mail"${p.email && !p.legacy ? ' selected' : ''}${!p.available || !p.verified ? ' disabled' : ''}>${uiText('set.mailRow')}</option>
      </select></label>
      <p class="small">${uiText('uiAgenda.vinkAllesUitOmTe')}</p>
      <p class="small" data-delivery></p>
      ${p.available && !p.verified ? `<p class="small"><a href="/ik/account#aMail">${uiText('firstday.mail')}</a> ${uiText('uiAgenda.voorHetWeekoverzichtPerE')}</p>` : ''}
    </div>
    <span class="small" role="status"></span>
  </form>`;
}

// Repeated renders of other settings must not replace an open editor.
export async function drawWeekly() {
  const box = document.getElementById('ikPleinRow');
  if (!box || box.dataset.busy) return;
  box.dataset.busy = '1';
  const r = await api<Prefs>('GET', url, undefined, true);
  delete box.dataset.busy;
  if (!box.isConnected) return;
  if (!r.ok) {
    if (!box.childElementCount) {
      box.innerHTML = `<p>${uiText('uiAgenda.rustEnWeekoverzichtLadenLukte')} <button class="sm">${uiText('uiOpnames.opnieuw')}</button></p>`;
      box.querySelector('button')!.onclick = () => { void drawWeekly() };
    }
    return;
  }
  let p = r.j;
  if (box.dataset.prefs === JSON.stringify(p)) return;
  box.dataset.prefs = JSON.stringify(p);
  box.innerHTML = row({ id: 'pleinrust', label: uiText('uiIk.rustEnWeekoverzicht'), labelId: 'plRustH', value: esc(summary(p)), valueId: 'plRustV',
    words: 'pleinen scene band rust stille uren weekoverzicht mail meldingen', editor: form(p) });
  const f = box.querySelector<HTMLFormElement>('form')!;
  const el = (name: string) => f.elements.namedItem(name) as HTMLInputElement;
  const status = f.querySelector('[role=status]')!;
  const filter = document.getElementById('ikFilter') as HTMLInputElement | null;
  if (filter?.value) filter.dispatchEvent(new Event('input', { bubbles: true }));
  if (location.hash === '#plRustH') {
    reveal(f); box.scrollIntoView({ block: 'start' });
  }
  f.onsubmit = e => e.preventDefault();
  const sync = () => {
    el('from').disabled = el('to').disabled = !el('quiet').checked;
    el('channel').disabled = !el('band').checked && !el('digest').checked && !el('scene').checked;
    f.querySelector('[data-delivery]')!.innerHTML = el('channel').disabled ? uiText('uiAgenda.weekoverzichtUit2') :
      el('channel').value === 'app' ? `<a href="/ik#week">${uiText('uiAgenda.bekijkJeWeekoverzichtInIk')}</a>${uiText('uiAgenda.ookInDeBelVanaf')}` :
      !p.available ? uiText('uiAgenda.eMailIsTijdelijkNiet') :
      el('channel').value === 'legacy' ? uiText('uiAgenda.jeVorigeKeuzesBlijvenGelden') :
      uiText('uiAgenda.maandagVanaf0800Buiten');
  };
  sync();
  f.onchange = async e => {
    const weekly = !!(e.target as HTMLElement).closest('[data-weekly]');
    sync();
    const quiet = el('quiet').checked, from = +el('from').value, to = +el('to').value;
    if (quiet && from === to) { status.textContent = uiText('uiAgenda.kiesEenAndereEindtijd'); return }
    if (weekly && el('channel').value === 'legacy' && !el('channel').disabled) {
      status.textContent = uiText('uiAgenda.kiesEerstInDeApp'); el('channel').focus(); return;
    }
    const body = { quiet, from, to, tz: -new Date().getTimezoneOffset(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, weekly, was_email: p.email,
      digest: el('digest').checked, band: el('band').checked, scene: el('scene').checked, email: !el('channel').disabled && el('channel').value === 'mail' };
    box.dataset.busy = '1';
    const target = e.target as HTMLElement;
    f.inert = true;
    const saved = await api<Prefs>('PUT', url, body);
    delete box.dataset.busy;
    if (!box.isConnected) return;
    f.inert = false;
    if (!saved.ok) {
      toast(uiText('uiAgenda.bewarenLukteNietControleerJe'), 4000, 'shake');
      delete box.dataset.prefs; void drawWeekly(); return;
    }
    p = saved.j;
    if (!p.legacy) f.querySelector('option[value=legacy]')?.remove();
    el('digest').checked = p.digest;
    el('scene').checked = p.scene;
    el('band').checked = p.band;
    el('channel').value = p.legacy ? 'legacy' : p.email ? 'mail' : 'app';
    sync();
    box.dataset.prefs = JSON.stringify(p);
    box.querySelector('#plRustV')!.textContent = summary(p);
    status.textContent = uiText('firstsub.saved');
    if (document.activeElement === document.body) target.focus({ preventScroll: true });
  };
}

export async function showWeek(box: HTMLElement) {
  box.textContent = uiText('firstguide.loading');
  const r = await api<Week>('GET', '/api/me/week', undefined, true);
  if (!box.isConnected) return;
  if (!r.ok) { box.textContent = uiText('uiAgenda.ladenLukteNietSluitHet'); return }
  const w = r.j;
  const list = (items: string[]) => `<ul>${items.map(l => `<li>${l}</li>`).join('')}</ul>`;
  const scene = [
    w.upcoming ? `${uiText('uiAgenda.nieuweEvenementenVanBandsDie')} ${w.upcoming}` : '',
    w.matches ? `Prikbord · ${w.matches} ${uiText('uiAgenda.nieuweResultaten')}` : '',
    ...(w.lines ?? []).map(l => `${esc(l.owner)} · ${esc(l.title)}`),
  ].filter(Boolean);
  const html = [
    w.events?.length ? `<h3><a href="/ik/agenda">${uiText('uiAgenda.dezeWeekMetJeBand')}</a></h3>${list(w.events.map(e => [esc(e.band), esc(new Date(e.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })), esc(e.kind), esc(e.start)].filter(Boolean).join(' · ')))}` : '',
    scene.length ? `<h3><a href="/scene">${uiText('rail.scene')}</a></h3>${list(scene)}` : '',
    ...(w.pleinen ?? []).map(p => `<h3><a href="/scene/plein/${p.id}">${esc(p.title)}</a></h3>${list(p.lines.map(l => `${esc(l.by)} · ${esc(l.text)}`))}`),
  ].join('');
  box.innerHTML = (html || `<p>${uiText('uiAgenda.geenNieuwsVoorJeWeekoverzicht')}</p>`) + `<p><a href="/ik/instellingen#plRustH">${uiText('uiAgenda.rustEnWeekoverzichtInstellen')}</a></p>`;
}
