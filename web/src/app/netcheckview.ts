import { t as uiText, uiTable } from './i18n.ts';
// "Verbinding testen": the admin asks the server to try each fixed host it
// may contact, once. Nothing runs by itself and nothing about members or
// bands is sent; the server only sends a bare HEAD to each host's root.
import { esc, type ApiRes } from './core.ts';

export interface ProbeResult { host:string; group:string; label:string; use:string; cause:string; status?:number; ms:number; text:string }
type Admin = <T=any>(method:string, path:string, body?:unknown) => Promise<ApiRes<T>>;

const GROUPS:Record<string,string> = uiTable(() => ({catalogue:uiText('copy.catalogue'), lookup:uiText('uiBeheer.liedjesZoeken'), push:uiText('uiBeheer.meldingenWebPush'), frameworks:uiText('uiBeheer.videoEnLive'), updates:uiText('versionCheck.title')}));
const PILL:Record<string,string> = uiTable(() => ({ok: uiText('copy.reachable'), dns:'DNS', blocked:uiText('copy.blocked'), tls:'TLS', http:uiText('copy.http'), redirect:uiText('copy.redirect'), other:uiText('copy.error')}));

export const netCheckStyle = `
[data-netcheck] ul{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:6px}
[data-netcheck] li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;align-items:start;font-size:14px;overflow-wrap:anywhere}
[data-netcheck] li .small{grid-column:1/-1}
[data-netcheck] h5{margin:8px 0 0;font-size:14px}
[data-netcheck] button{min-height:40px}`;

// Draws the button and, after a run, the results per group. groups limits
// the list (the catalogue card shows only its own hosts).
export function netCheck(box:HTMLElement, adm:Admin, opts:{groups?:string[]; done?:(r:ProbeResult[])=>void} = {}) {
  box.dataset.netcheck = '';
  box.innerHTML = `<div class="admrow"><button type="button" class="sm" data-netcheck-run>${uiText('uiBeheer.verbindingTesten')}</button>
    <span class="small" role="status" data-netcheck-state></span></div><div data-netcheck-list></div>`;
  const run = box.querySelector<HTMLButtonElement>('[data-netcheck-run]')!;
  const state = box.querySelector<HTMLElement>('[data-netcheck-state]')!;
  const list = box.querySelector<HTMLElement>('[data-netcheck-list]')!;
  run.onclick = async () => {
    run.disabled = true;
    state.textContent = uiText('uiBeheer.bezigMetTestenHooguit10');
    const r = await adm<{results:ProbeResult[]}>('POST', '/api/admin/network-check', {});
    run.disabled = false;
    if (!box.isConnected) return;
    if (!r.ok) { state.textContent = r.status === 409 ? uiText('uiBeheer.erLooptAlEenTest') : uiText('uiBeheer.testenLukteNiet'); return }
    const all = r.j.results.filter(x => !opts.groups || opts.groups.includes(x.group));
    const bad = all.filter(x => x.cause !== 'ok').length;
    state.textContent = bad ? `${bad} ${uiText('uiBeheer.van')} ${all.length} ${uiText('uiBeheer.nietBereikbaar2')}` : `${uiText('songs.all')} ${all.length} bereikbaar`;
    list.innerHTML = Object.entries(GROUPS).filter(([g]) => all.some(x => x.group === g)).map(([g, title]) =>
      `<h5>${title}</h5><ul>${all.filter(x => x.group === g).map(x => `<li data-host="${esc(x.host)}" data-cause="${esc(x.cause)}">
        <b>${esc(x.label)} <span class="small">· ${esc(x.host)}</span></b><span class="admpill${x.cause === 'ok' ? '' : ' warn'}">${PILL[x.cause] ?? PILL.other}</span>
        <span class="small">${esc(x.text)}${x.cause === 'ok' ? ` · ${x.ms} ms` : ''}</span></li>`).join('')}</ul>`).join('');
    opts.done?.(r.j.results);
  };
}
