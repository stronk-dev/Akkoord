import { locale, t as uiText, uiTable } from './i18n.ts';
// Machine toevoegen → Bereikbaar vanaf die machine? (P0-54, deploy/machine/
// README.md "On another network"). The listener keeps to loopback, private
// and link-local addresses (AGENTS rule 5); a machine elsewhere reaches one
// over a LAN, WireGuard, Tailscale or a Docker network. The block tests both
// ends before the code is used: the app dials its own listener addresses
// (GET /api/admin/machines/reach) and names their network, and the line
// `akkoord machine -check`, run on the machine, dials them with the code,
// which stays unused; the dialog hears it (GET /api/admin/machine-checks/{check}).
import { esc, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { checkLine, type InstallFrom } from './machineinstall.ts';
import type { Advertise } from './machinesview.ts';

type Admin = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
type Route = (label: string, text: string, id: string) => string;
interface Addr { addr: string; kind: string; iface: string; ok: boolean; advertised?: boolean }
interface Heard { at: number; from: string; via: string }

export const reachCSS = `
#admMachineDlg [data-reach]{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:8px;min-width:0}
#admMachineDlg [data-reach] h3{margin:0;font-size:15px}
#admMachineDlg [data-reach] p{margin:0}
#admMachineDlg [data-reach-addrs]{list-style:none;margin:0;padding:0;display:grid;gap:4px}
#admMachineDlg [data-reach-addrs] li{display:block;overflow-wrap:anywhere;font-size:14px;line-height:1.45}
#admMachineDlg [data-reach-addrs] li[data-ok="0"]{color:var(--accent-text)}
#admMachineDlg [data-reach-addrs] svg{vertical-align:-3px;margin-right:4px}
#admMachineDlg [data-reach-addrs] code{display:inline;padding:1px 4px;user-select:text;font-size:13px}
#admMachineDlg [data-reach-test]{justify-self:start;min-height:44px}
#admMachineDlg [data-heard]{display:flex;gap:8px;align-items:flex-start}
#admMachineDlg [data-heard] svg{flex:none;margin-top:2px}
`;

/** Beheer → Machines → Adres voor machines (machineadvertise.go): the CSS. */
export const advertiseCSS = `
#admMachines [data-advertise]{margin:6px 0 10px}
#admMachines [data-advertise] summary{cursor:pointer;min-height:44px;display:flex;align-items:center;gap:6px;overflow-wrap:anywhere}
#admMachines [data-advertise] > div{display:grid;gap:8px;padding:4px 0 8px;min-width:0}
#admMachines [data-advertise] p{margin:0}
#admMachines [data-advertise-error]{color:var(--warn);border-inline-start:3px solid var(--warn);padding-inline-start:8px}
#admMachines [data-advertise] code{overflow-wrap:anywhere}
#admMachines [data-advertise] .admrow{display:flex;gap:8px;flex-wrap:wrap;align-items:end}
#admMachines [data-advertise] label{flex:1 1 220px;min-width:0}
#admMachines [data-advertise] input{width:100%;min-height:44px;font-family:var(--mono,monospace)}
#admMachines [data-advertise] button{min-height:44px}
`;

/** The address for machines under the listener line: what new codes carry
 *  when the listener binds inside a container (or elsewhere unreachable). */
export function advertiseHTML(o: { listen: string[]; bound?: string[]; advertise?: Advertise }): string {
  const a = o.advertise;
  if (!a) return '';
  const bound = (o.bound || []).map(x => `<code>${esc(x)}</code>`).join(' · ');
  const set = a.addrs.length > 0;
  const head = set ? uiText('uiBeheer.advertiseSummarySet', { addrs: a.addrs.join(' · ') }) : uiText('uiBeheer.advertiseSummary');
  const body = a.fixed
    ? `<p class="small" data-advertise-fixed>${uiText('uiBeheer.advertiseVast', { flag: '<code>-machines-advertise</code>', env: '<code>AKKOORD_MACHINES_ADVERTISE</code>' })}</p>`
    : `<div class="admrow"><label class="dlgf"><span>${uiText('uiBeheer.advertiseLabel')}</span>
        <input name="advertise" value="${esc(a.addrs.join(', '))}" autocomplete="off" spellcheck="false" inputmode="url" maxlength="400" placeholder="192.168.1.10:42090"></label>
        <button type="button" class="sm pri" data-advertise-save>${uiText('uiBeheer.advertiseOpslaan')}</button>
        ${set ? `<button type="button" class="sm" data-advertise-clear>${uiText('uiBeheer.advertiseWissen')}</button>` : ''}</div>
      <p class="small warn" role="alert" data-advertise-error hidden></p>`;
  return `<details data-advertise data-details="advertise"${a.container && !set ? ' open' : ''}><summary class="small">${icon('globe')} <span>${esc(head)}</span></summary><div>
    <p class="small">${uiText('uiBeheer.advertiseUitleg', { bound })}</p>
    ${a.container && !set ? `<p class="small" data-advertise-container>${uiText('uiBeheer.advertiseContainer')}</p>` : ''}
    ${body}
    <p class="small">${uiText('uiBeheer.advertiseGrenzen')}</p>
    <p class="small">${uiText('uiBeheer.advertiseBestaand')}</p></div></details>`;
}

const advertiseErr = (status: number, j: any): string =>
  status === 409 && j?.fixed ? uiText('uiBeheer.advertiseVastFout')
  : status === 400 && j?.code === 'public' ? uiText('uiBeheer.advertiseOpenbaar')
  : status === 400 ? uiText('uiBeheer.advertiseOngeldig')
  : uiText('uiBeheer.advertiseLuktNiet');

/** Opslaan and Wissen; done() redraws the section. */
export function bindAdvertise(root: HTMLElement, adm: Admin, done: () => Promise<void>): void {
  const box = root.querySelector<HTMLElement>('[data-advertise]');
  if (!box) return;
  const input = box.querySelector<HTMLInputElement>('[name=advertise]'), err = box.querySelector<HTMLElement>('[data-advertise-error]');
  const save = async (value: string, b: HTMLButtonElement) => {
    if (b.disabled) return;
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    const r = await adm('PUT', '/api/admin/machines/advertise', { addrs: value });
    b.disabled = false;
    b.removeAttribute('aria-busy');
    if (!box.isConnected) return;
    if (!r.ok) {
      if (err) { err.hidden = false; err.textContent = advertiseErr(r.status, r.j) }
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      return;
    }
    toast(value.trim() ? uiText('uiBeheer.advertiseOpgeslagen') : uiText('uiBeheer.advertiseGewist'), 4000);
    await done();
  };
  const sb = box.querySelector<HTMLButtonElement>('[data-advertise-save]'), cb = box.querySelector<HTMLButtonElement>('[data-advertise-clear]');
  if (sb && input) {
    sb.onclick = () => void save(input.value, sb);
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); void save(input.value, sb) } };
    input.oninput = () => { input.removeAttribute('aria-invalid'); if (err) err.hidden = true };
  }
  if (cb) cb.onclick = () => void save('', cb);
}

const kinds: Record<string, string> = uiTable(() => ({
  loopback: uiText('uiBeheer.reachKindLoopback'), linklocal: uiText('uiBeheer.reachKindLinkLocal'), wireguard: 'WireGuard',
  tailscale: 'Tailscale', docker: uiText('uiBeheer.reachKindDocker'), lan: uiText('uiBeheer.reachKindLan') }));

/** The block, before the self-test answered. */
export function reachHTML(from: InstallFrom, route: Route): string {
  return `<section data-reach aria-labelledby="admReachH">
    <h3 id="admReachH">${uiText('uiBeheer.reachTitel')}</h3>
    <p class="small">${uiText('uiBeheer.reachIntro')}</p>
    <ul data-reach-addrs aria-live="polite"><li>${icon('auto')} ${uiText('uiBeheer.reachTesten')}</li></ul>
    <p class="small" data-reach-hint hidden></p>
    <button type="button" class="sm" data-reach-test>${icon('repeat')} ${uiText('uiBeheer.reachOpnieuw')}</button>
    ${route(uiText('uiBeheer.reachCheckDocker'), checkLine(from, true), 'check')}
    <p class="small" data-heard role="status" aria-live="polite">${uiText('uiBeheer.reachNietGehoord')}</p>
  </section>`;
}

/** The Zonder Docker variant of the check, under that summary. */
export const reachBinaryRoute = (from: InstallFrom, route: Route) => route(uiText('uiBeheer.reachCheckBinary'), checkLine(from, false), 'checkbin');

/** Runs the self-test now and on Opnieuw testen; poll() asks whether the
 *  machine's check arrived (the dialog's own poll calls it). */
export function mountReach(box: HTMLElement, adm: Admin, from: InstallFrom): { poll: () => Promise<void> } {
  const list = box.querySelector<HTMLElement>('[data-reach-addrs]')!, hint = box.querySelector<HTMLElement>('[data-reach-hint]')!;
  const btn = box.querySelector<HTMLButtonElement>('[data-reach-test]')!, heardEl = box.querySelector<HTMLElement>('[data-heard]')!;
  let running = false, heard = false;
  const self = async () => {
    if (running) return;
    running = true;
    btn.setAttribute('aria-busy', 'true');
    list.innerHTML = `<li>${icon('auto')} ${uiText('uiBeheer.reachTesten')}</li>`;
    const r = await adm<{ listener: string; addrs: Addr[]; bound?: string[]; advertise?: Advertise }>('GET', '/api/admin/machines/reach');
    running = false;
    btn.removeAttribute('aria-busy');
    if (!box.isConnected) return;
    if (!r.ok) { list.innerHTML = `<li data-ok="0">${icon('warn')} ${uiText('uiBeheer.reachLukteNiet')}</li>`; return }
    const addrs = r.j.addrs;
    list.innerHTML = addrs.map(a => `<li data-addr="${esc(a.addr)}" data-kind="${esc(a.kind)}" data-ok="${a.ok ? 1 : 0}">${icon(a.ok ? 'check' : 'warn')}
      <code>${esc(a.addr)}</code> <span>· ${a.advertised ? uiText('uiBeheer.reachDoorgegeven') : esc(kinds[a.kind] || a.kind)}${a.iface ? ` (${esc(a.iface)})` : ''} · ${a.ok ? uiText('uiBeheer.reachAntwoordt') : uiText('uiBeheer.reachAntwoordtNiet')}</span></li>`).join('')
      || `<li data-ok="0">${icon('warn')} ${uiText('uiBeheer.reachGeenAdres')}</li>`;
    // Loopback only is explained above the block ([data-loopback]).
    // An advertised address may not answer from inside the container while
    // the machine reaches it; the test on the machine tells. In a container
    // without one, a machine on another host cannot reach the listener.
    const down = addrs.some(a => !a.ok && !a.advertised), advDown = addrs.some(a => !a.ok && a.advertised);
    const adv = r.j.advertise, bare = !!adv?.container && !adv.addrs.length;
    const lines = [
      down ? uiText('uiBeheer.reachNietOpen', { env: '<code>AKKOORD_MACHINES_LISTEN</code>' }) : '',
      advDown ? uiText('uiBeheer.reachDoorgegevenNiet', { bound: esc((r.j.bound || []).join(' · ')) }) : '',
      bare ? `<span data-reach-container>${uiText('uiBeheer.reachContainer')}</span>` : ''].filter(Boolean);
    hint.hidden = !lines.length;
    hint.innerHTML = lines.join(' ');
  };
  btn.onclick = () => void self();
  void self();
  const poll = async () => {
    if (heard || !from.check) return;
    const r = await adm<{ open: boolean; heard: Heard | null }>('GET', '/api/admin/machine-checks/' + encodeURIComponent(from.check));
    if (!r.ok || !box.isConnected || !r.j.heard) return;
    heard = true;
    const h = r.j.heard, at = new Date(h.at * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    heardEl.dataset.heardFrom = h.from;
    heardEl.innerHTML = `${icon('check')} <span>${esc(uiText('uiBeheer.reachGehoord', { time: at, from: h.from, via: h.via }))}</span>`;
  };
  return { poll };
}
