import { t, fmtDate, uiTable } from './i18n.ts';
// Meldingen on a plein (store/pleinreports.go): what was reported in this
// plein, for its moderators only. The short moderator guide is pinned on
// top; each open report offers the plein's own hide (with a reason the
// writer sees, who may object to beheer) or no action. An unlawful or
// under-16 report stays with beheer: the moderator may hide the message,
// never close it. The reporter's name is never sent here.

import { esc, api, toast, inspector, closeInspector } from './core.ts';
import { icon } from './icons.ts';

export interface PleinReport {
  id: number; message: number; target_label: string; category: string; note?: string;
  snapshot: { who?: string; text: string; reported?: boolean }[];
  state: 'open' | 'actioned' | 'dismissed'; decided_by?: string; decided_at?: number; at: number;
  hidden?: boolean; admin_only?: boolean;
}

/** The pinned guide, the same for every plein and the Café. */
export const guideHtml = () => `<section class="plguide" data-mod-guide aria-labelledby="plGuideH">
  <h3 id="plGuideH">${icon('info')} ${t('modr.guideTitle')}</h3>
  <ul><li>${t('modr.guideWho')}</li><li>${t('modr.guideHide')}</li><li>${t('modr.guideDoubt')}</li><li>${t('modr.guideLog')}</li></ul></section>`;

const when = (sec: number) => fmtDate(sec, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const CAT: Record<string, string> = uiTable(() => ({ spam: t('modr.catSpam'), oplichting: t('modr.catOplichting'), intimidatie: t('modr.catIntimidatie'),
  onwettig: t('modr.catOnwettig'), jonger16: t('modr.catJonger16'), anders: t('modr.catAnders') }));
const category = (c: string) => CAT[c] ?? c;

export function reportCard(x: PleinReport): string {
  const open = x.state === 'open';
  return `<article class="plrep" data-plrep="${x.id}" data-state="${x.state}">
    <h4>${esc(t('modr.about', { name: x.target_label || '?' }))} <span class="pill">${esc(category(x.category))}</span>${x.hidden ? ` <span class="pill">${t('modr.hiddenAlready')}</span>` : ''}</h4>
    <p class="small">${esc(when(x.at))}</p>
    ${x.note ? `<p>“${esc(x.note)}”</p>` : ''}
    <ol class="plsnap">${x.snapshot.map(s => `<li${s.reported ? ' class="rep"' : ''}><b>${esc(s.who ?? '')}</b> ${esc(s.text)}</li>`).join('')}</ol>
    ${!open ? `<p class="small">${esc(x.state === 'dismissed' ? t('modr.dismissed') : t('modr.hiddenDone'))} ${esc(t('modr.decided', { who: x.decided_by ?? '', when: x.decided_at ? when(x.decided_at) : '' }))}</p>`
      : `${x.admin_only ? `<p class="small" data-admin-only>${icon('warn')} ${t('modr.adminOnly')}</p>` : ''}
      ${!x.hidden ? `<label class="field"><span>${t('modr.reason')}</span><input data-why maxlength="200"></label>` : ''}
      <p role="alert" class="small"></p>
      <div class="row">${!x.hidden ? `<button class="sm pri danger" data-rep-act="hide">${icon('eye')} ${t('modr.hide')}</button>` : ''}
        ${!x.admin_only ? `<button class="sm" data-rep-act="dismiss">${t('modr.dismiss')}</button>` : ''}</div>`}
  </article>`;
}

/** The Meldingen panel of plein p in the inspector. after() redraws the plein. */
export async function showReports(p: { id: number; title: string }, after: () => void) {
  if (!document.getElementById('plRepCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'plRepCss', textContent: reportsStyle }));
  const b = inspector(t('modr.title', { plein: p.title }));
  b.innerHTML = `${guideHtml()}<div id="plReports" aria-live="polite"><p class="small">${t('firstguide.loading')}</p></div>`;
  const box = b.querySelector<HTMLElement>('#plReports')!;
  const draw = async () => {
    const r = await api<PleinReport[]>('GET', `/api/pleinen/${p.id}/reports`, undefined, true);
    if (!box.isConnected) return;
    if (!r.ok) { box.innerHTML = `<p class="small">${t('modr.loadFailed')}</p>`; return }
    const open = r.j.filter(x => x.state === 'open'), done = r.j.filter(x => x.state !== 'open');
    box.innerHTML = !r.j.length ? `<p class="small" data-reports-empty>${t('modr.none')}</p>`
      : `${open.length ? `<h3>${t('modr.open')}</h3>${open.map(reportCard).join('')}` : `<p class="small" data-reports-empty>${t('modr.none')}</p>`}
        ${done.length ? `<details class="pldone"><summary>${t('modr.done')} (${done.length})</summary>${done.map(reportCard).join('')}</details>` : ''}`;
  };
  box.onclick = async e => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rep-act]');
    const card = btn?.closest<HTMLElement>('[data-plrep]');
    if (!btn || !card) return;
    const action = btn.dataset.repAct!, why = card.querySelector<HTMLInputElement>('[data-why]'), alert = card.querySelector<HTMLElement>('[role=alert]')!;
    const reason = why?.value.trim() ?? '';
    if (action === 'hide' && !reason) { alert.textContent = t('modr.reasonNeeded'); why?.focus(); return }
    btn.disabled = true;
    const r = await api<PleinReport>('POST', `/api/pleinen/${p.id}/reports/${card.dataset.plrep}`, { action, reason }, true);
    btn.disabled = false;
    if (!r.ok) {
      alert.textContent = r.status === 409 || r.status === 404 ? t('modr.taken') : t('modr.failed');
      if (r.status === 409 || r.status === 404) { await draw(); after() }
      return;
    }
    toast(action === 'hide' ? t('modr.hiddenDone') : t('modr.dismissed'), 3000, 'nod');
    await draw();
    after();
  };
  await draw();
}

export const reportsStyle = `
.plguide{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:0 0 12px;background:var(--card)}
.plguide h3{display:flex;align-items:center;gap:6px;margin:0 0 6px;font-size:15px}
.plguide h3 svg{width:18px;height:18px}
.plguide ul{margin:0;padding-left:18px;display:grid;gap:4px;font-size:14px}
#plReports{display:grid;gap:10px}
#plReports h3{margin:4px 0 0;font-size:15px}
.plrep{border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:grid;gap:6px;overflow-wrap:anywhere}
.plrep h4{margin:0;font-size:15px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.plrep p{margin:0}
.plrep .pill{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:1px 8px;font-weight:500}
.plsnap{margin:0;padding-left:20px;display:grid;gap:2px;font-size:14px}
.plsnap .rep{font-weight:600}
.plrep [role=alert]:empty{display:none}
.plrep .row{display:flex;flex-wrap:wrap;gap:8px}
.plrep [data-admin-only]{display:flex;gap:6px;align-items:flex-start}
.plrep [data-admin-only] svg{width:16px;height:16px;flex:none;margin-top:2px}
.pldone summary{cursor:pointer;min-height:40px;display:flex;align-items:center}
.pldone .plrep{margin-top:8px}
`;
