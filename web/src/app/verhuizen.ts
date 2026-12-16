// Federation, phase 0 (docs/FEDERATION.md): moving a band to another
// server ("Verhuizen", in Bandinstellingen), the notice for a band that
// moved, and the Federatie tab of /beheer (settings, the server key,
// receiving a band). Nothing here talks to another server: the bundle is a
// file a lid downloads and an admin on the new server uploads.
import { $, api, app, esc, toast, arm, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';

interface Moved { to: string; at: number; until: number }
interface MoveInfo { handle: string; moved?: Moved; came_from?: string }
interface FedSettings { on: boolean; register_urls: string[]; register_mode: boolean; blocked_servers: string[]; extra_peers: string[]; operator_name: string; operator_contact: string }
interface FedKey { id: string; fingerprint: string; created: number; retired?: number }
interface FedOverview { settings: FedSettings; keys: FedKey[]; origin: string; public_url: boolean; version: string; protocol: string }

const day = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
const bandPath = (p: string) => app.me?.workspace.slug ? `/api/b/${app.me.workspace.slug}${p}` : `/api${p}`;

// ---------- Bandinstellingen → Verhuizen ----------
export async function moveSettings(el: HTMLElement) {
  const r = await api<MoveInfo>('GET', bandPath('/band/move'), undefined, true);
  if (!r.ok) { el.hidden = true; return }
  const m = r.j;
  el.innerHTML = `<h3 id="mvH">${icon('upload')} Verhuizen naar een andere server</h3>
    <p class="small">Jullie band heet buiten deze server <b id="mvHandle">${esc(m.handle)}</b>.${m.came_from ? ` Hij is hierheen verhuisd van <b>${esc(m.came_from)}</b>.` : ''}</p>
    ${m.moved ? `<div class="accountBox" id="mvDone"><b>${icon('check')} Verhuisd naar <a href="${esc(m.moved.to)}" rel="noopener">${esc(m.moved.to)}</a></b>
      <span class="small">Oude links sturen bezoekers tot ${day(m.moved.until)} door. Hier kun je nog alles lezen en downloaden, maar niets meer veranderen.</span>
      <div class="row"><button class="sm" id="mvUndo">Verhuizing terugdraaien</button></div></div>` : `
    <ol class="small">
      <li>Download het verhuisbestand: alle liedjes met hun versies, grepen, setlijsten en deellinks, ondertekend door deze server. Er staan songteksten in: geef het alleen aan de beheerder van de nieuwe server.</li>
      <li>De beheerder daar zet het neer onder Beheer → Federatie → Band ontvangen, en geeft jullie een startlink en het nieuwe adres.</li>
      <li>Vul hieronder het nieuwe adres in. Oude links sturen dan een jaar lang door; hier wordt de band alleen-lezen.</li>
    </ol>
    <div class="row"><a class="btn pri" id="mvBundle" href="${bandPath('/band/move/bundle')}" download>${icon('download')} Verhuisbestand downloaden</a></div>
    <form id="mvForm" class="row"><label class="grow">Nieuw adres <input id="mvTo" type="url" required placeholder="https://akkoord.voorbeeld.nl/b/de-band"></label>
      <button class="sm" id="mvGo">Verhuisd naar…</button></form>
    <p class="small" role="alert" id="mvMsg"></p>`}`;
  el.querySelector('#mvUndo')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, 'Echt terugdraaien?', async () => {
    const x = await api('DELETE', bandPath('/band/move'));
    if (x.ok) { toast('De band woont weer hier.', 4000, 'nod'); moveSettings(el) } else toast('Dat lukte niet.', 5000, 'shake');
  }));
  const form = el.querySelector<HTMLFormElement>('#mvForm');
  if (form) form.onsubmit = e => {
    e.preventDefault();
    arm($('mvGo'), 'Zeker? Oude links gaan naar het nieuwe adres', async () => {
      const x = await api<MoveInfo>('POST', bandPath('/band/move'), { to: $<HTMLInputElement>('mvTo').value });
      if (!x.ok) { $('mvMsg').textContent = x.status === 400 ? 'Dat adres klopt niet: het moet eindigen op /b/<band> en op een andere server staan.' : 'Dat lukte niet.'; return }
      toast('Verhuisd. Oude links sturen nu door.', 5000, 'nod');
      if (app.me) app.me.band_moved = x.j.moved;
      drawMovedBar();
      moveSettings(el);
    });
  };
}

// ---------- the notice in a band that moved ----------
export function drawMovedBar() {
  let el = document.getElementById('bandMovedBar');
  const m = app.me?.band_moved as Moved | undefined;
  if (!m) { if (el) el.hidden = true; return }
  if (!el) {
    el = document.createElement('div'); el.id = 'bandMovedBar'; el.setAttribute('role', 'status');
    el.style.cssText = 'grid-column:1/-1;grid-row:2;display:flex;gap:10px;align-items:center;justify-content:center;padding:8px 12px;background:var(--card);color:var(--ink);border-bottom:2px solid var(--acc);font-weight:600;flex-wrap:wrap';
    $('inbox').after(el);
  }
  el.hidden = false;
  el.innerHTML = `${icon('upload')}<span>Deze band is verhuisd naar <a href="${esc(m.to)}" rel="noopener">${esc(m.to)}</a>. Hier kun je nog lezen en downloaden, maar niets veranderen.</span>`;
}

// ---------- /beheer → Federatie ----------
type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;

// The last import's result survives a redraw (an admin change redraws the tab).
let lastImport = '';

const list = (v: string) => v.split('\n').map(x => x.trim()).filter(Boolean);

export async function drawFederation(body: HTMLElement, adm: Adm) {
  const r = await adm<FedOverview>('GET', '/api/admin/federation');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const o = r.j, s = o.settings;
  body.innerHTML = `<form class="admcard${s.on ? ' on' : ''}" id="fedForm">
      <label class="admswitch"><input type="checkbox" name="on"${s.on ? ' checked' : ''}> ${icon('link')} Federatie aan</label>
      <p class="small">Uit (standaard): deze server praat met geen enkele andere server. Alleen <a href="/.well-known/akkoord" target="_blank" rel="noopener">/.well-known/akkoord</a> zegt wie hij is, met <code>federation: "off"</code>. Aan: ondertekende verzoeken, alleen naar registers en servers die jij hieronder toestaat.</p>
      ${o.public_url ? '' : '<p class="small"><b>Let op:</b> de server draait zonder <code>-public-url</code>; adressen komen dan uit het verzoek. Zet hem voordat je federatie aanzet.</p>'}
      <label class="small" for="fedReg">Registers (een per regel)</label><textarea id="fedReg" name="register_urls" rows="2" placeholder="https://akkoord.voorbeeld.nl">${esc(s.register_urls.join('\n'))}</textarea>
      <label class="admswitch"><input type="checkbox" name="register_mode"${s.register_mode ? ' checked' : ''}> Deze server is zelf een register</label>
      <label class="small" for="fedPeers">Servers die je met de hand toestaat</label><textarea id="fedPeers" name="extra_peers" rows="2">${esc(s.extra_peers.join('\n'))}</textarea>
      <label class="small" for="fedBlocked">Geblokkeerde servers</label><textarea id="fedBlocked" name="blocked_servers" rows="2">${esc(s.blocked_servers.join('\n'))}</textarea>
      <div class="admrow"><label class="grow">Beheerder (naam) <input name="operator_name" maxlength="100" value="${esc(s.operator_name)}"></label>
        <label class="grow">Contact <input name="operator_contact" maxlength="200" value="${esc(s.operator_contact)}" placeholder="beheer@voorbeeld.nl"></label></div>
      <div class="admrow"><button class="pri sm">Opslaan</button><span class="small">Versie ${esc(o.version)} · ${esc(o.protocol)} · ${esc(o.origin)}</span></div></form>
    <section><h3>${icon('key')} Serversleutel</h3>
      <p class="small">Hiermee ondertekent deze server verhuisbestanden en (met federatie aan) verzoeken. Hij staat in de database: een back-up van de database is ook een back-up van de sleutel. Vernieuwen maakt een nieuwe sleutel, ondertekend door de oude; de oude blijft 30 dagen geldig.</p>
      <ul class="admlog" id="fedKeys">${o.keys.map(k => `<li><span>${esc(k.id)}</span><span>${k.retired ? 'oud, tot ' + day(k.retired + 30 * 86400) : 'in gebruik'}</span><code>${esc(k.fingerprint)}</code></li>`).join('')}</ul>
      <div class="admrow"><button class="sm" id="fedRotate">Sleutel vernieuwen</button></div></section>
    <section><h3>${icon('download')} Band ontvangen (verhuizing)</h3>
      <p class="small">Een band van een andere server stuurt je zijn verhuisbestand. We controleren de handtekening, maken de band met al zijn liedjes en versies, en geven je een startlink voor de band. Vergelijk de vingerafdruk met wat de oude server toont als je twijfelt.</p>
      <div class="admrow"><input type="file" id="fedFile" accept=".zip,application/zip"><button class="pri sm" id="fedImport">Band ontvangen</button></div>
      <div id="fedImported" class="admcard"${lastImport ? '' : ' hidden'}>${lastImport}</div></section>`;
  const f = $<HTMLFormElement>('fedForm');
  f.onsubmit = async e => {
    e.preventDefault();
    const v = (k: string) => (f.elements.namedItem(k) as HTMLInputElement);
    const x = await adm('PUT', '/api/admin/federation', { on: v('on').checked, register_mode: v('register_mode').checked, register_urls: list(v('register_urls').value),
      extra_peers: list(v('extra_peers').value), blocked_servers: list(v('blocked_servers').value), operator_name: v('operator_name').value, operator_contact: v('operator_contact').value });
    if (x.ok) { toast('Opgeslagen.', 3000, 'nod'); drawFederation(body, adm) } else toast(x.status === 400 ? 'Dat klopt niet: ' + (x.j?.error ?? '') : 'Opslaan lukte niet.', 6000, 'shake');
  };
  $('fedRotate').onclick = e => arm(e.currentTarget as HTMLElement, 'Echt vernieuwen?', async () => {
    if ((await adm('POST', '/api/admin/federation/rotate')).ok) { toast('Nieuwe sleutel.', 3000, 'nod'); drawFederation(body, adm) }
  });
  $('fedImport').onclick = async () => {
    const file = $<HTMLInputElement>('fedFile').files?.[0];
    if (!file) { toast('Kies eerst het verhuisbestand.', 4000, 'shake'); return }
    const send = () => fetch('/api/admin/import', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/zip', 'X-Akkoord': '1' }, body: file });
    let res = await send(), j = await res.json().catch(() => null);
    if (res.status === 403 && j?.reauth) { if (!await reauth()) return; res = await send(); j = await res.json().catch(() => null) }
    const out = $('fedImported');
    out.hidden = false;
    if (!res.ok) {
      lastImport = '';
      out.innerHTML = `<p role="alert">${j?.signature === false ? 'De handtekening klopt niet: dit bestand is onderweg veranderd of komt niet van die server.' : j?.duplicate ? 'Dit verhuisbestand is al ontvangen.' : 'Dat lukte niet: ' + esc(j?.error ?? String(res.status))}</p>`;
      return;
    }
    out.innerHTML = lastImport = `<h3>${icon('check')} ${esc(j.band.name)} is aangekomen</h3>
      <p class="small">Van ${esc(j.from)} · sleutel <code>${esc(j.fingerprint)}</code> · ${j.band.songs} liedjes</p>
      <p>Nieuw adres (voor “Verhuisd naar” op de oude server): <input readonly id="fedAddress" value="${esc(j.address)}"></p>
      <p>Startlink voor de band (14 dagen): <input readonly id="fedLink" value="${esc(j.link)}"></p>`;
  };
}
