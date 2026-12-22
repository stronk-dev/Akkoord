import { locale, t as uiText, uiTable } from './i18n.ts';
// Machine toevoegen → Bereikbaar vanaf die machine? (P0-54, deploy/machine/
// README.md "On another network"). The listener keeps to loopback, private
// and link-local addresses (AGENTS rule 5); a machine elsewhere reaches one
// over a LAN, WireGuard, Tailscale or a Docker network. The block tests both
// ends before the code is used: the app dials its own listener addresses
// (GET /api/admin/machines/reach) and names their network, and the line
// `akkoord machine -check`, run on the machine, dials them with the code,
// which stays unused; the dialog hears it (GET /api/admin/machine-checks/{check}).
import { esc, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { checkLine, type InstallFrom } from './machineinstall.ts';

type Admin = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
type Route = (label: string, text: string, id: string) => string;
interface Addr { addr: string; kind: string; iface: string; ok: boolean }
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
    const r = await adm<{ listener: string; addrs: Addr[] }>('GET', '/api/admin/machines/reach');
    running = false;
    btn.removeAttribute('aria-busy');
    if (!box.isConnected) return;
    if (!r.ok) { list.innerHTML = `<li data-ok="0">${icon('warn')} ${uiText('uiBeheer.reachLukteNiet')}</li>`; return }
    const addrs = r.j.addrs;
    list.innerHTML = addrs.map(a => `<li data-addr="${esc(a.addr)}" data-kind="${esc(a.kind)}" data-ok="${a.ok ? 1 : 0}">${icon(a.ok ? 'check' : 'warn')}
      <code>${esc(a.addr)}</code> <span>· ${esc(kinds[a.kind] || a.kind)}${a.iface ? ` (${esc(a.iface)})` : ''} · ${a.ok ? uiText('uiBeheer.reachAntwoordt') : uiText('uiBeheer.reachAntwoordtNiet')}</span></li>`).join('')
      || `<li data-ok="0">${icon('warn')} ${uiText('uiBeheer.reachGeenAdres')}</li>`;
    // Loopback only is explained above the block ([data-loopback]).
    const down = addrs.some(a => !a.ok);
    hint.hidden = !down;
    hint.innerHTML = down ? uiText('uiBeheer.reachNietOpen', { env: '<code>AKKOORD_MACHINES_LISTEN</code>' }) : '';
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
