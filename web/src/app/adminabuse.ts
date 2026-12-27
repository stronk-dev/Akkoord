// Beheer → Bewaken → Afgeweerd (server/abuse.go): what the abuse defences
// held back on the public forms and at sign-in over the last day and week,
// who is banned now (address, reason, until when, Opheffen), the three
// switches that are off by default (the daily download of the disposable
// lists, the Tor exit list, the MX check), the admin's allowed domains and
// the hourly caps on mail strangers can cause. A banned address is shown
// only while its ban lasts; nothing else here names an address.
import { escText as esc } from './convtext.ts';
import { t, locale } from './i18n.ts';
import { icon } from './icons.ts';

type Adm = <T=any>(method:string, path:string, body?:unknown) => Promise<{ok:boolean;status:number;j:T}>;

export interface AbuseList { on:boolean; tried?:number; fetched?:number; size:number; cause?:string; stale?:boolean }
export interface AbuseBan { key:string; reason:string; since:number; until:number; step:number }
export interface AbuseView {
  now:number; counts:Record<string,{day:number;week:number}>; bans:AbuseBan[];
  disposable:AbuseList; tor:AbuseList; mx:boolean; vendored:number; allow:string[];
  public_hourly:number; worked_hourly:number;
  limits:{per_hour:number;per_day:number;public_min:number;public_max:number;worked_min:number;worked_max:number};
}

/** The layers in the order the server counts them, each with its label. */
export const LAYERS:[string,()=>string][] = [
  ['disposable',()=>t('afweer.layerDisposable')], ['mx',()=>t('afweer.layerMx')], ['rate',()=>t('afweer.layerRate')],
  ['trap',()=>t('afweer.layerTrap')], ['banned',()=>t('afweer.layerBanned')], ['ban',()=>t('afweer.layerBan')], ['tor',()=>t('afweer.layerTor')],
];
const REASON:Record<string,()=>string> = {trap:()=>t('afweer.reasonTrap'), lockout:()=>t('afweer.reasonLockout')};
const CAUSE:Record<string,()=>string> = {dns:()=>t('versionCheck.causeDns'), blocked:()=>t('versionCheck.causeBlocked'), tls:()=>t('versionCheck.causeTls'),
  http:()=>t('versionCheck.causeHttp'), redirect:()=>t('versionCheck.causeRedirect')};

const when = (at?:number) => at ? new Date(at*1000).toLocaleString(locale(), {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'}) : '';

/** One list switch's status line: fetched (with its size), not yet, failed or stale. */
export function listStatus(l:AbuseList, kind:'domains'|'addresses'):string {
  if (!l.on) return '';
  const lines:string[] = [];
  if (l.fetched) lines.push(t(kind==='domains'?'afweer.fetchedDomains':'afweer.fetchedAddresses', {date:when(l.fetched), n:l.size.toLocaleString(locale())}));
  else if (!l.cause) lines.push(t('afweer.never'));
  if (l.cause) lines.push(t('afweer.failed', {why:(CAUSE[l.cause]??(()=>t('versionCheck.causeOther')))()}));
  if (l.stale) lines.push(t('afweer.stale'));
  return `<p class="small" role="status" data-list-status>${lines.map(esc).join('<br>')}</p>`;
}

export function abuseHtml(v:AbuseView):string {
  const counts = `<table class="afwtable"><caption class="vh">${esc(t('afweer.countsTitle'))}</caption>
    <thead><tr><th scope="col">${esc(t('afweer.layer'))}</th><th scope="col">${esc(t('afweer.day'))}</th><th scope="col">${esc(t('afweer.week'))}</th></tr></thead>
    <tbody>${LAYERS.map(([k,label])=>{const c=v.counts[k]||{day:0,week:0};return `<tr data-layer="${k}"><th scope="row">${esc(label())}</th><td>${c.day}</td><td>${c.week}</td></tr>`}).join('')}</tbody></table>`;
  const bans = v.bans.length
    ? `<ul class="afwbans">${v.bans.map(b=>`<li data-ban="${esc(b.key)}"><div><b class="afwaddr">${esc(b.key)}</b>
        <span class="small">${esc((REASON[b.reason]??(()=>b.reason))())} · ${esc(t('afweer.until',{time:when(b.until)}))}${b.step>1?' · '+esc(t('afweer.step',{n:b.step})):''}</span></div>
        <button type="button" class="sm" data-lift="${esc(b.key)}">${esc(t('afweer.lift'))}</button></li>`).join('')}</ul>`
    : `<p class="small" data-bans-none>${esc(t('afweer.bansNone'))}</p>`;
  const sw = (name:string, on:boolean, label:string, help:string, status='') =>
    `<div class="afwswitch"><label class="admswitch"><input type="checkbox" name="${name}"${on?' checked':''}> ${esc(label)}</label><p class="small">${esc(help)}</p>${status}</div>`;
  const L = v.limits;
  return `<div id="admAbuse" tabindex="-1">
    <section class="admcard" id="admAbuseCounts"><h3>${icon('block')} ${esc(t('afweer.title'))}</h3>
      <p class="small">${esc(t('afweer.lead'))}</p>
      <p class="small">${esc(t('afweer.limits',{hour:L.per_hour, day:L.per_day}))}</p>${counts}</section>
    <section class="admcard" id="admAbuseBans"><h3>${esc(t('afweer.bansTitle'))}</h3><p class="small">${esc(t('afweer.bansHelp'))}</p>${bans}</section>
    <section class="admcard" id="admAbuseLists"><h3>${esc(t('afweer.switchesTitle'))}</h3>
      ${sw('disposable_fetch', v.disposable.on, t('afweer.disposableSwitch'), t('afweer.disposableHelp',{n:v.vendored.toLocaleString(locale()), host:'raw.githubusercontent.com'}), listStatus(v.disposable,'domains'))}
      ${sw('tor_fetch', v.tor.on, t('afweer.torSwitch'), t('afweer.torHelp',{host:'check.torproject.org'}), listStatus(v.tor,'addresses'))}
      ${sw('mx', v.mx, t('afweer.mxSwitch'), t('afweer.mxHelp'))}</section>
    <section class="admcard" id="admAbuseAllow"><h3>${esc(t('afweer.allowTitle'))}</h3>
      <form data-allow><label for="admAbuseAllowList" class="small">${esc(t('afweer.allowHelp'))}</label>
      <textarea id="admAbuseAllowList" name="allow" rows="3" spellcheck="false" autocapitalize="off" placeholder="voorbeeld.nl">${esc(v.allow.join('\n'))}</textarea>
      <p class="small afwerr" role="alert" data-allow-error hidden>${esc(t('afweer.allowBad'))}</p>
      <div class="admrow"><button type="submit" class="sm">${esc(t('afweer.save'))}</button></div></form></section>
    <section class="admcard" id="admAbuseCaps"><h3>${esc(t('afweer.capsTitle'))}</h3><p class="small">${esc(t('afweer.capsHelp'))}</p>
      <form data-caps class="afwcaps">
        <label><span>${esc(t('afweer.capPublic'))}</span><input type="number" name="public_hourly" inputmode="numeric" min="${L.public_min}" max="${L.public_max}" value="${v.public_hourly}" required></label>
        <label><span>${esc(t('afweer.capWorked'))}</span><input type="number" name="worked_hourly" inputmode="numeric" min="${L.worked_min}" max="${L.worked_max}" value="${v.worked_hourly}" required></label>
        <div class="admrow"><button type="submit" class="sm">${esc(t('afweer.save'))}</button></div></form></section>
  </div>`;
}

/** Draws Afgeweerd and wires the switches, Opheffen and the two forms. */
export async function drawAbuse(box:HTMLElement, adm:Adm, toast:(msg:string)=>void) {
  const r = await adm<AbuseView>('GET', '/api/admin/abuse');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = `<p class="small">${esc(t('afweer.loadFailed'))}</p>`; return }
  const draw = (v:AbuseView, focus='') => {
    box.innerHTML = abuseHtml(v);
    if (focus) box.querySelector<HTMLElement>(focus)?.focus();
    const save = async (body:Record<string,unknown>, focus:string) => {
      const x = await adm<AbuseView>('PUT', '/api/admin/abuse', body);
      if (!box.isConnected) return false;
      if (!x.ok) { toast(t('afweer.saveFailed')); return false }
      toast(t('afweer.saved'));
      draw(x.j, focus);
      return true;
    };
    for (const name of ['disposable_fetch','tor_fetch','mx']) {
      const c = box.querySelector<HTMLInputElement>(`[name=${name}]`)!;
      c.onchange = async () => {
        c.disabled = true;
        if (!await save({[name]:c.checked}, `[name=${name}]`) && box.isConnected) { c.disabled = false; c.checked = !c.checked }
      };
    }
    box.querySelectorAll<HTMLButtonElement>('[data-lift]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      const x = await adm<AbuseView>('POST', '/api/admin/abuse/lift', {key:b.dataset.lift});
      if (!box.isConnected) return;
      if (!x.ok && x.status !== 404) { b.disabled = false; toast(t('afweer.saveFailed')); return }
      toast(t('afweer.lifted'));
      draw(x.ok ? x.j : (await adm<AbuseView>('GET', '/api/admin/abuse')).j, '#admAbuseBans h3');
    });
    const allow = box.querySelector<HTMLFormElement>('[data-allow]')!;
    allow.onsubmit = async e => {
      e.preventDefault();
      const list = (allow.elements.namedItem('allow') as HTMLTextAreaElement).value.split(/[\s,;]+/).filter(Boolean);
      const x = await adm<AbuseView>('PUT', '/api/admin/abuse', {allow:list});
      if (!box.isConnected) return;
      if (x.status === 400) { allow.querySelector<HTMLElement>('[data-allow-error]')!.hidden = false; return }
      if (!x.ok) { toast(t('afweer.saveFailed')); return }
      toast(t('afweer.saved'));
      draw(x.j, '#admAbuseAllowList');
    };
    const caps = box.querySelector<HTMLFormElement>('[data-caps]')!;
    caps.onsubmit = async e => {
      e.preventDefault();
      if (!caps.reportValidity()) return;
      const n = (k:string) => Number((caps.elements.namedItem(k) as HTMLInputElement).value);
      await save({public_hourly:n('public_hourly'), worked_hourly:n('worked_hourly')}, '[name=public_hourly]');
    };
  };
  draw(r.j);
}

export const abuseCSS = `
#admAbuse{display:grid;gap:12px;min-width:0}
#admAbuse h3{margin:0 0 6px;display:flex;gap:8px;align-items:center}
#admAbuse p{margin:4px 0}
.afwtable{border-collapse:collapse;width:100%;max-width:560px;font-size:14px;margin-top:6px}
.afwtable th,.afwtable td{padding:8px 6px;border-bottom:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums}
.afwtable th[scope=row],.afwtable thead th:first-child{text-align:left;font-weight:500}
.afwbans{list-style:none;padding:0;margin:6px 0 0;display:grid;gap:8px}
.afwbans li{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:8px}
.afwbans li>div{display:grid;gap:2px;min-width:0}
.afwaddr{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
.afwbans button,#admAbuse button[type=submit]{min-height:44px}
.afwswitch{display:grid;gap:2px;padding:8px 0;border-bottom:1px solid var(--line)}
.afwswitch:last-child{border-bottom:0}
.afwswitch .admswitch{min-height:44px;align-items:center}
#admAbuseAllow textarea{width:100%;max-width:560px;box-sizing:border-box;min-height:88px;font:inherit}
#admAbuseAllow form,.afwcaps{display:grid;gap:8px}
.afwcaps label{display:grid;gap:4px;font-size:14px;max-width:560px}
.afwcaps input{min-height:44px;width:120px}
.afwerr{color:var(--danger,#b4452b)}
`;
