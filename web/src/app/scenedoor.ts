// The Scene signed out (DESIGN §7.0.3): no skeleton under the Inloggen
// dialog but the place's public door. Its name and intro (Beheer → Publiek),
// the public pages that are on (/uitagenda, /luisteren), and a way in for
// musicians: Inloggen (the dialog, back to /scene after) or Erbij vragen.
// Nothing of a band is fetched: only GET /api/about.
import { t } from './i18n.ts';
import { icon } from './icons.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface PublicFacts { name?: string; intro?: string; agenda?: boolean; listen?: boolean }

/** The door's HTML (pure, tested in scenedoor.test.ts). */
export function sceneDoorHtml(p: PublicFacts): string {
  const name = (p.name ?? '').trim();
  const cards: string[] = [];
  if (p.agenda) cards.push(`<a class="sdCard" href="/uitagenda" id="scDoorAgenda"><h2>${icon('calendar')} ${t('sceneDoor.agendaH')}</h2><p>${t('sceneDoor.agendaP')}</p></a>`);
  if (p.listen) cards.push(`<a class="sdCard" href="/luisteren" id="scDoorListen"><h2>${icon('listen')} ${t('sceneDoor.listenH')}</h2><p>${t('sceneDoor.listenP')}</p></a>`);
  cards.push(`<div class="sdCard sdIn" id="scDoorIn"><h2>${icon('key')} ${t('sceneDoor.inH')}</h2><p>${t('sceneDoor.inP')}</p>
    <div class="sdActs"><button type="button" class="pri" id="scDoorLogin">${t('sceneDoor.login')}</button><a class="btn" href="/aanvragen?muzikant=1" id="scDoorAsk">${t('sceneDoor.ask')}</a></div></div>`);
  const lead = (p.intro ?? '').trim() ? esc(p.intro) : t(p.agenda || p.listen ? 'sceneDoor.lead' : 'sceneDoor.closed');
  return `<div class="scpage sdPage" id="scDoor">
    <h1 id="scDoorH">${name ? t('sceneDoor.titleHouse', { name: esc(name) }) : t('sceneDoor.title')}</h1>
    <p class="sdLead" id="scDoorLead">${lead}</p>
    <div class="sdCards">${cards.join('')}</div></div>`;
}

const CSS = `
.sdPage{max-width:920px;margin:0 auto;padding:clamp(16px,4vw,40px);display:grid;gap:18px}
.sdPage h1{font:800 clamp(28px,5vw,40px)/1.1 Archivo,Inter,sans-serif;margin:0;overflow-wrap:anywhere}
.sdLead{margin:0;color:var(--mut);font-size:16px;max-width:60ch;white-space:pre-line}
.sdCards{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))}
.sdCard{display:grid;gap:8px;align-content:start;border:1px solid var(--line);border-radius:16px;padding:18px;background:var(--card);color:inherit;text-decoration:none;min-width:0}
a.sdCard:hover{border-color:var(--at)}
.sdCard h2{font-size:19px;margin:0;display:flex;gap:8px;align-items:center}
.sdCard p{margin:0;color:var(--mut);font-size:14.5px}
.sdActs{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}`;

let facts: PublicFacts | null = null;
/** Show the door in the Scene's pane (signed out). */
export async function showSceneDoor(v: HTMLElement, login: () => void) {
  if (!document.getElementById('sceneDoorCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'sceneDoorCss', textContent: CSS }));
  if (!facts) {
    try { const r = await fetch('/api/about', { credentials: 'same-origin' }); facts = r.ok ? ((await r.json()).public ?? {}) : {} } catch { facts = {} }
  }
  const p = facts ?? {};
  v.innerHTML = sceneDoorHtml(p);
  document.title = t('rail.scene') + ' · ' + ((p.name ?? '').trim() || 'Akkoord');
  v.querySelector<HTMLButtonElement>('#scDoorLogin')!.onclick = () => login();
}
