// Logboek van de server (A2 OPR-14, server/serverlog.go), in Beheer →
// Bewaken → Problemen below the members' reports. R19 reads a report whose
// errors carry "request abcdefgh" and finds the server's own line for it
// here, without a shell; the card also says where the full log lives
// (Docker or systemd) and when the server last stopped uncleanly.
import { locale, t } from './i18n.ts';
import { esc, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

export interface LastStop { started: number; at: number; crash?: string }
interface Entry { at: number; level: string; msg: string; attrs?: string; request?: string }
interface ServerLog { entries: Entry[]; container: boolean; last_stop?: LastStop | null; started: number; keep: number }
type Adm = <T>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;

/** A report's request ids (Probleem melden's error lines). */
export const requestIds = (errors: string) => [...new Set([...errors.matchAll(/\brequest ([a-z]{8})\b/g)].map(m => m[1]))];

const when = (ms: number) => new Date(ms).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The last unclean stop in words: when, and why when Go wrote it. recent:
 * only within two weeks (Status en back-ups; the log card always says it). */
export function lastStopHtml(s: LastStop | null | undefined, recent = false): string {
  if (!s || recent && Date.now() - s.at * 1000 > 14 * 86400e3) return '';
  return `<p class="small warn" data-last-stop>${icon('warn')} ${esc(t('serverLog.lastStop', { when: when(s.at * 1000) }))} ${esc(s.crash ? t('serverLog.crash', { line: s.crash }) : t('serverLog.killed'))}</p>`;
}

export const serverLogCSS = `
#admServerLog .admsearch{display:flex;gap:8px;flex-wrap:wrap;align-items:end}
#admServerLog .admsearch label{display:grid;gap:4px;flex:1 1 200px;min-width:0}
#admServerLog .admsearch input{min-height:44px;font-size:16px;font-family:var(--mono,monospace)}
#admServerLog ol{list-style:none;margin:0;padding:0;display:grid;gap:0}
#admServerLog li{border-top:1px solid var(--line);padding:8px 0;display:grid;gap:2px;min-width:0}
#admServerLog li code{overflow-wrap:anywhere;white-space:pre-wrap;font-size:13px}
#admServerLog li[data-level=ERROR] b{color:var(--danger,var(--accent-text))}
#admServerLog li.admfocus{background:var(--hover,rgba(0,0,0,.04))}
#admServerLog details summary{min-height:44px;display:flex;align-items:center;cursor:pointer}
`;

/** Draw the card into box; find(id) filters it to one request id. */
export async function drawServerLog(box: HTMLElement, adm: Adm, find = ''): Promise<{ find(id: string): void } | undefined> {
  const r = await adm<ServerLog>('GET', '/api/admin/serverlog');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = `<p class="small">${esc(t('serverLog.load'))}</p>`; return }
  const v = r.j;
  const where = v.container ? '<code>docker compose logs akkoord</code>' : '<code>journalctl -u akkoord</code>';
  box.innerHTML = `<div class="admcard admwide" id="admServerLog" tabindex="-1"><h3>${icon('list')} ${esc(t('serverLog.title'))}</h3>
    <p class="small">${t('serverLog.lead', { n: String(v.keep), where })}</p>
    ${lastStopHtml(v.last_stop)}
    <form class="admsearch" data-log-find><label>${esc(t('serverLog.find'))}<input name="q" autocomplete="off" spellcheck="false" maxlength="40" placeholder="abcdefgh" value="${esc(find)}"></label></form>
    <p class="small" role="status" data-log-count></p>
    <ol data-log></ol>
    <details class="small"><summary>${esc(t('serverLog.fullTitle'))}</summary><p>${t('serverLog.full', { docker: '<code>docker compose logs --since 24h akkoord</code>', systemd: '<code>journalctl -u akkoord --since today</code>' })}</p></details></div>`;
  const list = box.querySelector<HTMLElement>('[data-log]')!, count = box.querySelector<HTMLElement>('[data-log-count]')!;
  const input = box.querySelector<HTMLInputElement>('[name=q]')!;
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const rows = q ? v.entries.filter(e => (e.msg + ' ' + (e.attrs || '')).toLowerCase().includes(q)) : v.entries;
    count.textContent = !v.entries.length ? t('serverLog.empty') : q ? (rows.length ? t('serverLog.found', { n: String(rows.length), q }) : t('serverLog.none', { q })) : t('serverLog.shown', { n: String(rows.length) });
    list.innerHTML = rows.slice(0, 100).map(e => `<li data-level="${esc(e.level)}"${e.request ? ` data-request="${esc(e.request)}"` : ''}${q && e.request === q ? ' class="admfocus"' : ''}>
      <span class="small">${esc(when(e.at))} · <b>${esc(e.level === 'ERROR' ? t('serverLog.error') : t('serverLog.warning'))}</b></span><code>${esc(e.msg)}${e.attrs ? ' · ' + esc(e.attrs) : ''}</code></li>`).join('');
  };
  input.oninput = paint;
  box.querySelector<HTMLFormElement>('[data-log-find]')!.onsubmit = e => { e.preventDefault(); paint() };
  paint();
  return { find(id: string) { input.value = id; paint(); box.querySelector<HTMLElement>('#admServerLog')?.scrollIntoView({ block: 'start' }) } };
}
