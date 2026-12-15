// Band: members, invites, other devices, my name, and the device settings.

import { $, esc, api, app, emit, settings, setSetting, toast, on, arm, copy } from './core.ts';
import { flushCollections } from './grepen.ts';

interface Member { id: number; name: string }
let members: Member[] = [];

export async function showBand() {
  if (app.me) { const r = await api<Member[]>('GET', '/api/members'); members = r.ok ? r.j : [] }
  draw();
}

function draw() {
  const me = app.me;
  $('bBand').innerHTML = me
    ? `<h2>${esc(me.workspace.name)}</h2>
      <p class="small">Alles van de band wordt vanzelf bewaard en is te zien voor alle bandleden.</p>
      <label class="small" for="bMe">Jouw naam</label><input id="bMe" maxlength="40" value="${esc(me.name)}">
      <h3>Leden</h3><ul class="members">${members.map(m => `<li><span>${esc(m.name)}${m.id === me.id ? ' <span class="small">(jij)</span>' : ''}</span>${m.id === me.id ? '' : `<button class="sm" data-rm="${m.id}" aria-label="${esc(m.name)} uit de band halen">×</button>`}</li>`).join('')}</ul>
      <div class="row"><button class="pri" data-b="inv">Uitnodigingslink</button><button data-b="dev">Op ander apparaat inloggen</button><button data-b="out">Uitloggen</button></div>
      <p class="small" id="bMsg"></p>`
    : `<akkoord-mascot follow style="width:88px"></akkoord-mascot><h2>Niet aangemeld</h2><p>Je bent (nog) niet aangemeld bij een band. Vraag een bandlid om een uitnodigingslink. Tot die tijd blijft alles op dit apparaat.</p>`;
  $('bSettings').innerHTML = `<h2>Weergave</h2><p class="small">Geldt op dit apparaat, overal: liedjes, bibliotheek, afdrukken en podium.</p>
    <div class="field"><span>Hand</span><div class="seg"><button class="${!settings.lefty ? 'on' : ''}" data-set="lefty" data-v="0">Rechtshandig</button><button class="${settings.lefty ? 'on' : ''}" data-set="lefty" data-v="1">Linkshandig</button></div></div>
    <div class="field"><span>In de stippen</span><div class="seg">${[['g', 'Vingers'], ['i', 'Intervallen'], ['n', 'Noten'], ['-', 'Niets']].map(([v, l]) => `<button class="${settings.lab === v ? 'on' : ''}" data-set="lab" data-v="${v}">${l}</button>`).join('')}</div></div>
    <div class="field"><span>Thema</span><div class="seg">${[['auto', 'Automatisch'], ['light', 'Licht'], ['dark', 'Donker']].map(([v, l]) => `<button class="${settings.theme === v ? 'on' : ''}" data-set="theme" data-v="${v}">${l}</button>`).join('')}</div></div>
    <div class="field"><span>Grepen op het blad</span><div class="seg"><button class="${settings.printGrips ? 'on' : ''}" data-set="printGrips" data-v="1">Ja</button><button class="${!settings.printGrips ? 'on' : ''}" data-set="printGrips" data-v="0">Nee</button></div></div>
    <div class="field"><span>Letters op het podium</span><div class="seg">${[[0.8, 'Klein'], [1, 'Normaal'], [1.25, 'Groot'], [1.5, 'Extra groot']].map(([v, l]) => `<button class="${settings.stageScale === v ? 'on' : ''}" data-set="stageScale" data-v="${v}">${l}</button>`).join('')}</div></div>`;
}

const msg = (t: string) => { const m = document.getElementById('bMsg'); if (m) m.textContent = t; else toast(t) };

export function initBand() {
  $('bSettings').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-set]');
    if (!b) return;
    const k = b.dataset.set as keyof typeof settings, v = b.dataset.v!;
    setSetting(k, (k === 'lefty' || k === 'printGrips' ? v === '1' : k === 'stageScale' ? +v : v) as never);
  });
  $('bBand').addEventListener('change', async e => {
    const t = e.target as HTMLInputElement;
    if (t.id !== 'bMe') return;
    const r = await api('PATCH', '/api/me', { name: t.value });
    if (r.ok) { app.me = r.j; emit('me'); toast('Naam opgeslagen.') } else toast('Naam opslaan lukte niet.');
  });
  $('bBand').addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const rm = t.closest<HTMLElement>('[data-rm]');
    if (rm) {
      const id = +rm.dataset.rm!;
      arm(rm, 'Echt verwijderen?', async () => {
        const r = await api('DELETE', '/api/members/' + id);
        if (r.ok) { members = members.filter(m => m.id !== id); draw(); toast('Uit de band gehaald; al die apparaten zijn uitgelogd.', 5000, 'nod') }
        else toast('Verwijderen lukte niet.');
      });
      return;
    }
    const a = t.closest<HTMLElement>('[data-b]')?.dataset.b;
    if (a === 'inv') {
      const r = await api('POST', '/api/invites'); if (!r.ok) { msg('Uitnodiging maken lukte niet.'); return }
      const url = location.origin + r.j.path;
      msg(`${await copy(url) ? 'Gekopieerd: ' : ''}uitnodigingslink, ${r.j.expires_in_days} dagen geldig: ${url}`);
    }
    if (a === 'dev') {
      const r = await api('POST', '/api/devices'); if (!r.ok) { msg('Link maken lukte niet.'); return }
      const url = location.origin + r.j.path;
      msg(`${await copy(url) ? 'Gekopieerd. ' : ''}Open deze link op je andere apparaat (${r.j.expires_in_minutes} minuten geldig, één keer): ${url}`);
    }
    if (a === 'out') {
      (t as HTMLButtonElement).disabled = true;
      await flushCollections();
      await api('POST', '/api/logout');
      app.me = null; emit('me'); draw();
      toast('Uitgelogd. De bandcollecties staan niet meer op dit apparaat; je eigen spullen wel.');
    }
  });
  on('settings', draw);
  on('me', () => { if ($('vBand').classList.contains('active')) showBand(); else draw() });
  draw();
}
