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
  p.quiet ? `Stil ${pad(p.from)}–${pad(p.to)}` : 'Geen stille uren',
  !p.band && !p.scene && !p.digest ? 'weekoverzicht uit' : p.legacy ? 'weekoverzicht in app en per e-mail' : p.email ? 'weekoverzicht per e-mail' : 'weekoverzicht in de app',
].join(' · ');
const url = '/api/me/notifications';

function form(p: Prefs): string {
  const hours = (sel: number) => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? ' selected' : ''}>${pad(h)}</option>`).join('');
  const tick = (name: string, label: string, on: boolean) => `<label class="ntsw"><input type="checkbox" name="${name}"${on ? ' checked' : ''}> <span>${label}</span></label>`;
  return `<form id="plPrefs" class="form">
    ${tick('quiet', '<b>Rust</b>', p.quiet)}
    <div class="field-pair hours">
      <label class="field"><span>Van</span><select name="from">${hours(p.from)}</select></label>
      <label class="field"><span>Tot</span><select name="to">${hours(p.to)}</select></label>
    </div>
    <p class="small">Dan wachten meldingen op al je apparaten en per e-mail. De bel blijft te bekijken. Beveiligingsberichten krijg je direct.</p>
    <div data-weekly><b>Weekoverzicht</b>
      ${tick('band', 'Band · repetities en optredens', p.band)}
      ${tick('scene', pubText('publish.digest'), p.scene)}
      ${tick('digest', 'Pleinen · nieuws uit je pleinen', p.digest)}
      <label class="field"><span>Ontvangen</span><select name="channel">
        ${p.legacy ? '<option value="legacy" selected>Band per e-mail, overige in de app</option>' : ''}
        <option value="app"${!p.email ? ' selected' : ''}>In de app</option>
        <option value="mail"${p.email && !p.legacy ? ' selected' : ''}${!p.available || !p.verified ? ' disabled' : ''}>Per e-mail</option>
      </select></label>
      <p class="small">Vink alles uit om te stoppen. Je krijgt alleen bericht als er iets nieuws is.</p>
      <p class="small" data-delivery></p>
      ${p.available && !p.verified ? '<p class="small"><a href="/ik/account#aMail">Bevestig je e-mailadres</a> voor het weekoverzicht per e-mail.</p>' : ''}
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
      box.innerHTML = '<p>Rust en weekoverzicht laden lukte niet. <button class="sm">Opnieuw</button></p>';
      box.querySelector('button')!.onclick = () => { void drawWeekly() };
    }
    return;
  }
  let p = r.j;
  if (box.dataset.prefs === JSON.stringify(p)) return;
  box.dataset.prefs = JSON.stringify(p);
  box.innerHTML = row({ id: 'pleinrust', label: 'Rust en weekoverzicht', labelId: 'plRustH', value: esc(summary(p)), valueId: 'plRustV',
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
    f.querySelector('[data-delivery]')!.innerHTML = el('channel').disabled ? 'Weekoverzicht uit.' :
      el('channel').value === 'app' ? '<a href="/ik#week">Bekijk je weekoverzicht in Ik</a>. Ook in de bel vanaf maandag.' :
      !p.available ? 'E-mail is tijdelijk niet beschikbaar.' :
      el('channel').value === 'legacy' ? 'Je vorige keuzes blijven gelden. Kies één plek om je onderwerpen te wijzigen.' :
      'Maandag vanaf 08:00, buiten je rusturen. Nooit de tekst van berichten.';
  };
  sync();
  f.onchange = async e => {
    const weekly = !!(e.target as HTMLElement).closest('[data-weekly]');
    sync();
    const quiet = el('quiet').checked, from = +el('from').value, to = +el('to').value;
    if (quiet && from === to) { status.textContent = 'Kies een andere eindtijd.'; return }
    if (weekly && el('channel').value === 'legacy' && !el('channel').disabled) {
      status.textContent = 'Kies eerst in de app of per e-mail.'; el('channel').focus(); return;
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
      toast('Bewaren lukte niet. Controleer je keuzes.', 4000, 'shake');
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
    status.textContent = 'Bewaard.';
    if (document.activeElement === document.body) target.focus({ preventScroll: true });
  };
}

export async function showWeek(box: HTMLElement) {
  box.textContent = 'Laden…';
  const r = await api<Week>('GET', '/api/me/week', undefined, true);
  if (!box.isConnected) return;
  if (!r.ok) { box.textContent = 'Laden lukte niet. Sluit het overzicht en open het opnieuw.'; return }
  const w = r.j;
  const list = (items: string[]) => `<ul>${items.map(l => `<li>${l}</li>`).join('')}</ul>`;
  const scene = [
    w.upcoming ? `Nieuwe evenementen van bands die je volgt · ${w.upcoming}` : '',
    w.matches ? `Prikbord · ${w.matches} nieuwe resultaten` : '',
    ...(w.lines ?? []).map(l => `${esc(l.owner)} · ${esc(l.title)}`),
  ].filter(Boolean);
  const html = [
    w.events?.length ? `<h3><a href="/ik/agenda">Deze week met je band</a></h3>${list(w.events.map(e => [esc(e.band), esc(new Date(e.day + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' })), esc(e.kind), esc(e.start)].filter(Boolean).join(' · ')))}` : '',
    scene.length ? `<h3><a href="/scene">Scene</a></h3>${list(scene)}` : '',
    ...(w.pleinen ?? []).map(p => `<h3><a href="/scene/plein/${p.id}">${esc(p.title)}</a></h3>${list(p.lines.map(l => `${esc(l.by)} · ${esc(l.text)}`))}`),
  ].join('');
  box.innerHTML = (html || '<p>Geen nieuws voor je weekoverzicht in de app.</p>') + '<p><a href="/ik/instellingen#plRustH">Rust en weekoverzicht instellen</a></p>';
}
