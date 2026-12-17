// One invitation or return control per tab. Podium opens over the current
// view so closing it returns to the same draft, scroll and browser history.
import { $, api, app, esc, full, on, owner, toast } from './core.ts';
import { icon } from './icons.ts';
import { onLive, onLiveOpen, liveConnected } from './live.ts';
import { selected, remember, reconcileChoice, type Lead, type Cue } from './setlead.ts';
import { liveEntries } from './setlists.ts';
import { playSet } from './songs.ts';
import { recorderBusy } from './recrecord.ts';

const leads = new Map<number, Lead>();
const setNames = new Map<number, string>(), names = new Map<number, string>();
const dismissed = new Set<number>();
let lookup = 0, version = 0, attempt = 0, loading = 0;
const online = () => navigator.onLine && liveConnected();

async function namesForBand() {
  const who = owner();
  const ticket = ++lookup;
  const [m, s] = await Promise.all([api<{ id: number; name: string }[]>('GET', '/api/members', undefined, true), api<{ id: number; name: string }[]>('GET', '/api/setlists', undefined, true)]);
  if (ticket !== lookup || who !== owner() || !full()) return;
  if (m.ok) for (const x of m.j) names.set(x.id, x.name);
  if (s.ok) for (const x of s.j) setNames.set(x.id, x.name);
}
function shown(): Lead | undefined {
  if (!app.me || !full() || !$('stage').hidden) return;
  const available = [...leads.values()].filter(l => l.leader !== app.me!.id && !dismissed.has(l.session));
  return available.find(selected) ?? available[0];
}
async function draw() {
  const bar = $('leadBar'), l = shown();
  if (!l) { bar.hidden = true; return }
  if (!names.has(l.leader) || !setNames.has(l.set)) {
    await namesForBand();
    if (shown() !== l) return;
  }
  const paused = selected(l), busy = loading === l.session;
  const label = paused ? 'Weer volgen' : 'Volgen';
  const exit = paused ? 'Loslaten' : 'Verbergen';
  const name = esc(names.get(l.leader) || 'Iemand'), set = esc(setNames.get(l.set) || 'een setlijst');
  const text = paused ? `<b>${name}</b> · ${set}` : `<b>${name} leidt</b> <b>${set}</b>`;
  const html = `<span class="lb-dot" aria-hidden="true" ${paused ? 'hidden' : ''}></span><span class="lb-t">${paused ? icon('pause') : ''}${text}</span>
    <button class="sm pri" data-lb="follow" ${!online() || busy ? 'disabled' : ''}>${!online() ? 'Offline' : busy ? 'Laden…' : label}</button><button class="sm lb-x" data-lb="x" aria-label="${exit}" data-tip="${exit}">${icon('x')}</button>`;
  if (bar.dataset.session !== String(l.session) || html !== lastHTML) {
    bar.innerHTML = lastHTML = html;
    bar.dataset.session = String(l.session);
  }
  bar.hidden = false;
}
let lastHTML = '';
function take(c: Lead) {
  const prev = leads.get(c.set);
  if (prev && prev.seq >= c.seq) return;
  version++;
  if (prev && selected(prev) && !selected(c)) remember();
  if (c.leader) leads.set(c.set, c); else leads.delete(c.set);
  void draw();
}
async function refresh() {
  if (!app.me || !full()) { leads.clear(); void draw(); return }
  const ticket = ++version;
  const r = await api<Lead[]>('GET', '/api/live/sets', undefined, true);
  if (!r.ok || ticket !== version) return;
  leads.clear();
  for (const c of r.j) leads.set(c.set, c);
  reconcileChoice(r.j);
  void draw();
}

function cancelJoin() {
  if (loading) { ++attempt; loading = 0; void draw() }
}
async function join(l: Lead) {
  if (!online() || loading) return;
  if (recorderBusy()) { toast('Rond eerst je opname af.'); return }
  const ticket = ++attempt, who = owner(), url = location.href;
  loading = l.session;
  void draw();
  const current = () => attempt === ticket && owner() === who && location.href === url &&
    shown()?.session === l.session && online() && !recorderBusy() && !document.querySelector('dialog[open]');
  try {
    const entries = await liveEntries(l.set, l.rev, current);
    if (!current()) return;
    if (!entries?.length) { toast('De setlijst is niet volledig beschikbaar. Probeer opnieuw.'); void refresh(); return }
    // Read the current position *after* loading all sheets. A new session
    // needs a new opt-in even if the musician and set are unchanged.
    const r = await api<Cue>('GET', '/api/live/set/'+l.set, undefined, true);
    if (!current()) return;
    if (!r.ok || r.j.session !== l.session || r.j.rev !== l.rev || r.j.leader !== l.leader || !entries[r.j.index]) {
      toast('Deze sessie is niet meer beschikbaar.'); void refresh(); return;
    }
    const newest = leads.get(l.set);
    const cue = newest && newest.seq > r.j.seq && 'index' in newest ? newest as Cue : r.j;
    playSet(entries, cue.index, undefined, {id:l.set, rev:l.rev, join:cue});
  } finally {
    if (ticket === attempt) { loading = 0; void draw() }
  }
}
export function initLeadBar() {
  const bar = Object.assign(document.createElement('div'), { id: 'leadBar', hidden: true });
  bar.setAttribute('role', 'status');
  document.body.append(bar);
  bar.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-lb]')?.dataset.lb, l = shown();
    if (!l || l.session !== Number(bar.dataset.session)) return;
    if (a === 'x') {
      cancelJoin();
      dismissed.add(l.session);
      if (selected(l)) remember();
      void draw();
    }
    if (a === 'follow') void join(l);
  });
  // A slow join must never interrupt new work or a different navigation.
  for (const event of ['pointerdown','keydown','input','popstate','pagehide']) addEventListener(event, cancelJoin, true);
  addEventListener('offline', () => { cancelJoin(); void draw() });
  addEventListener('online', refresh);
  setInterval(() => {
    if (!leads.size || document.hidden) return;
    if (online()) void refresh(); else void draw();
  }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); else cancelJoin() });

  const css = document.createElement('style');
  css.textContent = `#leadBar{position:fixed;left:var(--safe-center);transform:translateX(-50%);min-height:44px;z-index:55;display:flex;align-items:center;gap:8px;max-width:calc(var(--safe-w) - 16px);padding:6px 6px 6px 12px;border:1px solid var(--line);border-radius:999px;background:var(--bg);color:var(--ink);box-shadow:0 6px 24px rgba(0,0,0,.18);font-size:14px}
#leadBar[hidden]{display:none}
#leadBar .lb-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
#leadBar .lb-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--acc);animation:lbp 1.6s ease-in-out infinite}
#leadBar .lb-t svg{width:15px;height:15px;vertical-align:-2px;margin-right:5px}
#leadBar .lb-x{border:0;background:none;color:var(--mut)}
@keyframes lbp{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){#leadBar .lb-dot{animation:none}}
#leadBar{padding-block:3px}#leadBar button{min-height:36px;flex:none}
@media print{#leadBar{display:none!important}}`;
  document.head.append(css);
  onLive(e => { if (e.type === 'stage') take(e.data as Lead) });
  onLiveOpen(() => void refresh());
  on('me', () => {
    ++version; ++lookup; cancelJoin();
    leads.clear(); dismissed.clear(); names.clear(); setNames.clear();
    if (!app.me || !full()) remember();
    void draw(); void refresh();
  });
  // Opening or closing the stage changes whether the bar belongs here.
  new MutationObserver(() => void draw()).observe($('stage'), { attributes: true, attributeFilter: ['hidden'] });
  void refresh();
}
