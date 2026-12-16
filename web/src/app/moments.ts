// Moment cards (DESIGN §10.12, UX §4y, docs/DISCOVERY.md §2 item 5): one
// calm card at the top of the Liedjes list that suggests the right
// discovery tool a day after a moment called for it. In-app only: never
// the bell, never a push, never a modal. The server decides which card (if
// any) and remembers what became of it (internal/store/moments.go); this
// file writes the words and sends the person on.
//
//   ×        close this card (it does not come back)
//   Niet nu  no tips of this kind for 30 days
//   action   go there (counts as done)
//
// The global switch, "Tips op het juiste moment", lives in Ik →
// Instellingen (momentSwitchHtml / wireMomentSwitch below).

import { esc, api, toast, app, tier, nav } from './core.ts';
import { icon } from './icons.ts';

export interface MomentCard {
  kind: 'member_left' | 'gig_gap' | 'after_jam' | 'be_found' | 'sub_list';
  subject: string;
  band?: string;
  name?: string;
  instruments?: string[];
  roles?: string[];
  event?: number;
  day?: string;
  part?: string;
  event_kind?: string;
  region?: string;
}

interface Action { label: string; to: string; pri?: boolean; icon?: string }
interface Words { icon: string; kicker: string; title: string; why: string; actions: Action[] }

const CSS = `
#sMoment{margin:0 0 4px;text-align:left}
.momc{position:relative;display:grid;gap:6px;padding:12px 12px 12px 14px;border:1px solid color-mix(in srgb,var(--sup) 28%,var(--line));border-radius:12px;background:color-mix(in srgb,var(--sup) 5%,var(--card));animation:momin .25s ease-out}
@keyframes momin{from{opacity:0;transform:translateY(-4px)}}
@media (prefers-reduced-motion:reduce){.momc{animation:none}}
.momk{display:flex;gap:6px;align-items:center;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--sup);padding-right:30px;min-width:0}
.momk .ic{flex:none;width:14px;height:14px}.momk span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.slist .momc h3,.momc h3{margin:0;font-size:15px;line-height:1.3;font-weight:700;color:var(--ink);text-transform:none;letter-spacing:0;text-align:left;padding-right:22px}
.momc p{margin:0;font-size:13px;line-height:1.45;color:var(--mut)}
.momx{position:absolute;top:6px;right:6px;min-height:0;width:30px;height:30px;padding:0;display:grid;place-items:center;border:0;background:none;color:var(--mut);border-radius:8px}
.momx:hover{background:color-mix(in srgb,var(--mut) 12%,transparent);color:var(--ink)}.momx .ic{width:15px;height:15px}
.moma{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px}
.moma button{min-height:32px;padding:0 10px;font-size:13px;display:inline-flex;gap:6px;align-items:center}
.moma button .ic{width:14px;height:14px}
.moma .momnot{border-color:transparent;background:none;color:var(--mut);padding:0 6px;margin-left:auto}
.moma .momnot:hover{color:var(--ink);text-decoration:underline}
@media (max-width:760px){#sMoment{margin:0 0 6px}.momc{padding:14px 14px 12px 16px}.momc h3{font-size:16px}.momc p{font-size:14px}.moma button{min-height:38px}}
`;

function css() {
  if (document.getElementById('mcCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'mcCss', textContent: CSS }));
}

const day = (d: string, long = false) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
const list = (xs: string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} en ${xs[xs.length - 1]}`;
const evWord = (c: MomentCard) => c.event_kind === 'repetitie' ? 'de repetitie' : 'het optreden';
const plannerTo = (c: MomentCard) => `/planner/${(c.day ?? '').slice(0, 7)}?dag=${c.day}&inval=${c.event}${c.instruments?.length ? `&inst=${encodeURIComponent(c.instruments.join(','))}` : ''}`;

/** The words and actions of a card (pure, for the tests too). */
export function momentWords(c: MomentCard): Words {
  switch (c.kind) {
    case 'member_left': {
      const plays = c.roles?.length ? c.roles : c.instruments ?? [];
      const acts: Action[] = [{ label: 'Nieuw bandlid zoeken', icon: 'flag', pri: true,
        to: `/scene/prikbord/nieuw?soort=gezocht&vorm=vast${c.instruments?.length ? `&inst=${encodeURIComponent(c.instruments.join(','))}` : ''}` }];
      if (c.event && c.day) acts.push({ label: `Invaller voor ${day(c.day)}`, icon: 'users', to: plannerTo(c) });
      return {
        icon: 'users', kicker: c.band ?? 'Jullie band',
        title: `${c.name} is uit de band. Een nieuw bandlid zoeken?`,
        why: `${plays.length ? `${c.name} speelde ${list(plays)}. ` : ''}Je maakt eerst een concept voor het prikbord; er gaat niets vanzelf online.${c.event ? ` Of zoek een invaller voor ${evWord(c)} van ${day(c.day!, true)}.` : ''}`,
        actions: acts,
      };
    }
    case 'gig_gap': {
      const roles = c.roles ?? [];
      return {
        icon: 'calendar', kicker: `${c.event_kind === 'repetitie' ? 'Repetitie' : 'Optreden'} · ${day(c.day!)}`,
        title: `Niemand voor ${list(roles)} op ${day(c.day!)}`,
        why: `${evWord(c)[0].toUpperCase()}${evWord(c).slice(1)} is bevestigd, en wie ${list(roles)} speelt kan niet${roles.length > 1 ? ' of is er niet' : ''}. Vraag muzikanten van de invallerlijst die die dag vrij zijn.`,
        actions: [{ label: 'Invaller zoeken', icon: 'users', pri: true, to: plannerTo(c) }],
      };
    }
    case 'after_jam':
      return {
        icon: 'note', kicker: `Jam · ${c.band ?? ''}`,
        title: 'Nog eens samen spelen?',
        why: `Je speelde ${c.day ? `${day(c.day, true)} ` : ''}mee bij ${c.band}. Vink aan met wie je nog eens wilt spelen. Alleen als het van twee kanten komt, horen jullie het.`,
        actions: [{ label: 'Naar de jam', icon: 'note', pri: true, to: `/scene/${c.event}` }],
      };
    case 'be_found':
      return {
        icon: 'globe', kicker: c.band ?? 'Jullie band',
        title: 'Laat de scene jullie vinden',
        why: 'Jullie staan nog niet in de bandgids en deelden niets op de agenda. Andere bands en muzikanten op deze server vinden jullie zo niet.',
        actions: [{ label: 'In de bandgids', icon: 'globe', pri: true, to: '/band/instellingen#bandgids' }, { label: 'Scene-agenda', icon: 'calendar', to: '/scene' }],
      };
    case 'sub_list':
      return {
        icon: 'users', kicker: 'Invallerlijst',
        title: 'Op de invallerlijst?',
        why: `Bands in ${c.region ?? 'jouw regio'} zochten de afgelopen weken een invaller. Op de lijst krijg je alleen een vraag als je die dag vrij bent, en een band ziet je pas als je Kan zegt.`,
        actions: [{ label: 'Instrumenten kiezen', icon: 'plus', pri: true, to: '/ik/muzikantkaart#invallerlijst' }],
      };
  }
}

export function momentHtml(c: MomentCard) {
  const w = momentWords(c);
  return `<section class="momc" data-kind="${c.kind}" aria-label="Tip: ${esc(w.title)}">
    <div class="momk">${icon(w.icon)}<span>${esc(w.kicker)}</span></div>
    <button class="momx" data-mc="dismiss" aria-label="Tip sluiten" data-tip="Sluiten: deze tip komt niet terug">${icon('x')}</button>
    <h3>${esc(w.title)}</h3>
    <p>${esc(w.why)}</p>
    <div class="moma">${w.actions.map((a, i) => `<button class="${a.pri ? 'pri' : ''}" data-mc="act" data-i="${i}">${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`).join('')}
      <button class="momnot" data-mc="mute" data-tip="30 dagen geen tips van deze soort">Niet nu</button></div>
  </section>`;
}

let current: MomentCard | null = null;
let busy = false;

/** Fill the slot at the top of the Liedjes list (lid and invaller, signed in). */
export async function fillMoment() {
  const el = document.getElementById('sMoment');
  if (!el) return;
  if (!app.me || (tier() !== 'lid' && tier() !== 'invaller') || busy) { if (!app.me) { el.hidden = true; el.replaceChildren() } return }
  busy = true;
  const r = await api<{ on: boolean; card: MomentCard | null }>('GET', '/api/momenten', undefined, true).finally(() => { busy = false });
  current = r.ok ? r.j.card : null;
  if (!current) { el.hidden = true; el.replaceChildren(); return }
  css();
  el.innerHTML = momentHtml(current);
  el.hidden = false;
  el.onclick = click;
}

async function click(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mc]');
  const c = current, el = document.getElementById('sMoment');
  if (!b || !c || !el) return;
  const how = b.dataset.mc as 'act' | 'dismiss' | 'mute';
  current = null;
  el.hidden = true; el.replaceChildren();
  const done = api('POST', '/api/momenten/done', { kind: c.kind, subject: c.subject, how }, true);
  if (how === 'mute') toast('Deze tips zie je 30 dagen niet. Alle tips uitzetten kan in Ik → Instellingen.', 5000);
  if (how === 'act') { await done; nav(momentWords(c).actions[+b.dataset.i!].to) }
}

// ---------- Ik → Instellingen: the switch ----------

let switchOn: boolean | null = null;

export function momentSwitchHtml() {
  if (!app.me) return '';
  const on = switchOn ?? true;
  return `<h3>Tips</h3><div class="field" data-field="moments"><span>Tips op het juiste moment</span>
    <div class="seg"><button class="${on ? 'on' : ''}" data-moments="1">Ja</button><button class="${on ? '' : 'on'}" data-moments="0">Nee</button></div>
    <span class="small">Een rustige kaart boven je liedjes, een dag na een moment waarop iets uit de scene kan helpen: als iemand de band verlaat, als er voor een optreden een instrument ontbreekt, na een jam. Nooit als melding of pushbericht. Geldt voor al je bands.</span></div>`;
}

/** Load the switch once and redraw; clicks on [data-moments] save it. */
export function wireMomentSwitch(root: HTMLElement, redraw: () => void) {
  root.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-moments]');
    if (!b) return;
    const on = b.dataset.moments === '1';
    const r = await api<{ on: boolean }>('PUT', '/api/me/momenten', { on });
    if (!r.ok) { toast('Opslaan lukte niet.', 4000, 'shake'); return }
    switchOn = r.j.on;
    redraw();
    toast(on ? 'Tips staan aan.' : 'Geen tips meer. Aanzetten kan hier altijd.', 3000);
  });
}

export async function loadMomentSwitch(redraw: () => void) {
  if (!app.me) return;
  const r = await api<{ on: boolean }>('GET', '/api/me/momenten', undefined, true);
  if (r.ok && r.j.on !== switchOn) { switchOn = r.j.on; redraw() }
}
