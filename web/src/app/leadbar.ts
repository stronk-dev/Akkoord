// Who leads a set right now, for everyone in the band (17 Dec). The server already sends every set
// cue to the band's full members (stagelead.go); this keeps the live ones and
// shows a small bar on any page: "Marco leidt Café de Zon · Volgen". Volgen
// opens the set on stage and follows the leader at once (setlead.ts). Hidden
// for the leader, on the stage of that set, and after × until someone else
// starts leading. GET /api/live/sets fills it after a reload or reconnect.
import { $, api, app, esc, full, on } from './core.ts';
import { icon } from './icons.ts';
import { onLive, onLiveOpen } from './live.ts';
import { stageSet, followSoon } from './setlead.ts';

interface Lead { set: number; rev: number; seq: number; leader: number }
const leads = new Map<number, Lead>();
const setNames = new Map<number, string>(), names = new Map<number, string>();
const dismissed = new Set<string>(); // set:leader
let looked = false;

async function names4() {
  if (looked) return;
  looked = true;
  const [m, s] = await Promise.all([api<{ id: number; name: string }[]>('GET', '/api/members', undefined, true), api<{ id: number; name: string }[]>('GET', '/api/setlists', undefined, true)]);
  if (m.ok) for (const x of m.j) names.set(x.id, x.name);
  if (s.ok) for (const x of s.j) setNames.set(x.id, x.name);
}
function shown(): Lead | undefined {
  if (!app.me || !full()) return;
  for (const l of leads.values()) if (l.leader !== app.me.id && stageSet() !== l.set && !dismissed.has(`${l.set}:${l.leader}`)) return l;
}
async function draw() {
  const bar = $('leadBar'), l = shown();
  if (!l) { bar.hidden = true; return }
  if (!names.has(l.leader) || !setNames.has(l.set)) { looked = false; await names4() }
  if (shown() !== l) { void draw(); return }
  bar.innerHTML = `<span class="lb-dot" aria-hidden="true"></span><span class="lb-t"><b>${esc(names.get(l.leader) || 'Iemand')}</b> leidt <b>${esc(setNames.get(l.set) || 'een setlijst')}</b></span>
    <button class="sm pri" data-lb="follow">${icon('play')} Volgen</button><button class="sm lb-x" data-lb="x" aria-label="Verbergen" data-tip="Verbergen tot iemand anders gaat leiden">${icon('x')}</button>`;
  bar.dataset.set = String(l.set); bar.dataset.leader = String(l.leader);
  bar.hidden = false;
}
function take(c: Lead) {
  if (c.leader) leads.set(c.set, c); else leads.delete(c.set);
  void draw();
}
async function refresh() {
  if (!app.me || !full()) { leads.clear(); void draw(); return }
  const r = await api<Lead[]>('GET', '/api/live/sets', undefined, true);
  if (!r.ok) return;
  leads.clear();
  for (const c of r.j) leads.set(c.set, c);
  void draw();
}
export function initLeadBar() {
  const bar = Object.assign(document.createElement('div'), { id: 'leadBar', hidden: true });
  bar.setAttribute('role', 'status');
  document.body.append(bar);
  bar.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-lb]')?.dataset.lb, set = +bar.dataset.set!, leader = +bar.dataset.leader!;
    if (a === 'x') { dismissed.add(`${set}:${leader}`); void draw() }
    if (a === 'follow') {
      followSoon(set);
      history.pushState(null, '', `/setlijsten/${set}?volg=1`); dispatchEvent(new PopStateEvent('popstate'));
      bar.hidden = true;
    }
  });
  const css = document.createElement('style');
  css.textContent = `#leadBar{position:fixed;left:var(--safe-center);transform:translateX(-50%);top:calc(var(--safe-y) + 6px);height:38px;z-index:55;display:flex;align-items:center;gap:8px;max-width:calc(var(--safe-w) - 16px);padding:6px 6px 6px 12px;border:1px solid var(--line);border-radius:999px;background:var(--bg);color:var(--ink);box-shadow:0 6px 24px rgba(0,0,0,.18);font-size:14px}
#leadBar[hidden]{display:none}
#leadBar .lb-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
#leadBar .lb-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--acc);animation:lbp 1.6s ease-in-out infinite}
#leadBar .lb-x{border:0;background:none;color:var(--mut)}
@keyframes lbp{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){#leadBar .lb-dot{animation:none}}
body:has(#stage:not([hidden])) #leadBar{top:auto;bottom:calc(var(--safe-end) + 12px)}
#leadBar{padding-block:3px}#leadBar button{min-height:30px}
@media (max-width:900px){#leadBar{top:auto;bottom:calc(var(--safe-end) + 12px)}}
@media (max-width:700px){#leadBar{bottom:calc(70px + var(--safe-end))}body.has-recmini #leadBar{bottom:calc(140px + var(--safe-end))}body:has(#recNow.np-along:not([hidden],.np-folded)) #leadBar{display:none}}
@media print{#leadBar{display:none!important}}`;
  document.head.append(css);
  onLive(e => { if (e.type === 'stage') take(e.data as Lead) });
  onLiveOpen(() => void refresh());
  on('me', () => { leads.clear(); dismissed.clear(); looked = false; void refresh() });
  // Opening or closing the stage changes whether the bar belongs here.
  new MutationObserver(() => void draw()).observe($('stage'), { attributes: true, attributeFilter: ['hidden'] });
  void refresh();
}
