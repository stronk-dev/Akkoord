// Privacy controls who can reach the account. The inbox owns requests.
// The devices that get push notifications moved to Meldingen (notify.ts).
import { api, app, esc, toast, arm, tier, full } from './core.ts';
import { icon } from './icons.ts';
import { onLive, whereChanged } from './live.ts';
import { choosePair, goPair, type PairRes } from './gesprek.ts';
import { coffeeTime, initCoffee } from './coffee.ts';
import { reportButton } from './report.ts';
import { t } from './i18n.ts';
import { row, toggle, reveal } from './settingsui.ts';

interface Privacy { contact_open: boolean; findable: boolean; show_where: boolean; probation_until?: number; frozen_until?: number }
interface Block { id: number; member: number; name: string; at: number }
interface Contact { id: number; kind?: 'coffee'; preference?: string; card?: number; from?: string; to: string; text: string; state: string; space?: number; conv?: number; at: number; incoming: boolean }
function contactBody(c: Contact) {
  const time = coffeeTime(c.preference);
  const title = c.kind === 'coffee' ? `<p><b>${esc(t('coffee.title'))}</b>${time ? ' · ' + esc(time) : ''}</p>` : '';
  return `${title}<p class="pvtext">${esc(c.text)}</p>`;
}

/** One band you play in: may your other bands see its name when a date is taken there? (store.BusyName) */
interface BusyName { member: number; band: string; on: boolean }
interface Data { privacy: Privacy; blocks: Block[]; live_blocks?: {id:number;name:string}[]; busy_names?: BusyName[] }
interface Requests { incoming: Contact[]; outgoing: Contact[] }

const day = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

let root: HTMLElement | null = null;

/** Draw the rows of the Privacy group into el. */
export async function showPrivacy(el: HTMLElement) {
  root = el;
  const who = app.me;
  const r = await api<Data>('GET', '/api/me/privacy');
  if (!el.isConnected || app.me !== who) return;
  if (!r.ok) { el.innerHTML = `<p class="small">${r.status === 401 ? 'Meld je eerst aan.' : 'Laden lukte niet.'}</p>`; return }
  const { privacy: p, blocks, live_blocks: liveBlocks=[] } = r.j, busy = r.j.busy_names ?? [];
  const notes = [
    p.probation_until ? `<p class="pvnote" id="pvProbation">${icon('lock')} Je account is nieuw. Tot ${day(p.probation_until)} kun je in gedeelde plekken nog geen links plaatsen, geen contactverzoeken sturen, geen kanalen beginnen en je alleen met goedkeuring voor een jam aanmelden. Dat gaat vanzelf over; een beheerder kan het eerder opheffen.</p>` : '',
    p.frozen_until ? `<p class="pvnote warn" id="pvFrozen">${icon('warn')} Beheer heeft je berichten in gedeelde plekken bevroren${p.frozen_until < 253402300000 ? ' tot ' + day(p.frozen_until) : ''}. Waarom staat bij je meldingen onder Ik → Instellingen → Account.</p>` : '',
  ].join('');
  const band = tier() !== 'geen';
  const count = (n: number) => n ? String(n) : 'Geen';
  el.innerHTML = `${notes}
    ${row({ id: 'pvOpen', label: 'Contactverzoeken ontvangen', hint: 'Van muzikanten op deze server met wie je nog geen band of ruimte deelt. Eén bericht, dat jij accepteert, negeert of blokkeert.', action: toggle('pvOpen', p.contact_open, 'Contactverzoeken ontvangen'), words: 'contact verzoek bereikbaar' })}
    ${band ? row({ id: 'pvFind', label: 'Vindbaar op de bandkaart', hint: 'Met je naam en instrument op de kaart van je bands in de bandgids, zodat andere muzikanten je een verzoek kunnen sturen. Nooit je andere bands.', action: toggle('pvFind', p.findable, 'Vindbaar op de bandkaart'), words: 'vindbaar bandgids gevonden' }) : ''}
    ${band ? row({ id: 'pvWhere', label: 'Laat mijn band zien waar ik ben', hint: 'Welke pagina je open hebt en of je bewerkt, meespeelt, opneemt of luistert. Uit: ze zien alleen dat je Akkoord open hebt. Aanhang ziet dit nooit.', action: toggle('pvWhere', p.show_where, 'Laat mijn band zien waar ik ben in Akkoord'), words: 'aanwezig presence waar ben ik meekijken' }) : ''}
    ${band && busy.length > 1 ? row({ id: 'pvBusy', label: 'Bezet bij je andere bands', labelId: 'pvBusyH', value: busy.filter(b => b.on).map(b => esc(b.band)).join(', ') || 'Alleen “bezet”', words: 'bezet bandnaam andere band agenda beschikbaarheid automatisch concurrent',
      editor: `<p class="small">Staat er iets bij de ene band, dan zien je andere bands op die dag alleen <i>bezet</i>, niet waar. Per band kun je ze ook de bandnaam laten zien, met een link naar de bandpagina. Nooit wat, waar of hoe laat.</p>
      <div id="pvBusy">${busy.map(b => `<label class="check"><input type="checkbox" data-busy-member="${b.member}"${b.on ? ' checked' : ''}> Laat zien dat het bij <b>${esc(b.band)}</b> is</label>`).join('')}</div>` }) : ''}
    ${liveBlocks.length?row({ id:'pvLiveBlocks',label:t('livechat.blockList'),value:count(liveBlocks.length),more:'Bekijken',words:'livechat blokkade deblokkeren',
      editor:`<ul class="tkcards">${liveBlocks.map(b=>`<li><span class="grow">${esc(b.name)}</span><button class="sm" data-pv="live-unblock" data-id="${b.id}">${t('livechat.unblock')}</button></li>`).join('')}</ul>`}):''}
    ${row({ id: 'pvBlocks', label: 'Geblokkeerd', value: count(blocks.length), more: 'Bekijken', words: 'blokkeren deblokkeren geblokkeerd',
      editor: `<ul class="tkcards" id="pvBlocks">${blocks.map(b => `<li data-member="${b.member}"><span class="grow">${esc(b.name)} <span class="small">sinds ${day(b.at)}</span></span><span class="acts"><button class="sm" data-pv="unblock" data-id="${b.member}" data-blok="${b.id}">Deblokkeren</button></span></li>`).join('') || '<li class="small">Niemand.</li>'}</ul>` })}`;
  if (location.hash === '#pvBusy' && document.getElementById('pvBusy')) { reveal(document.getElementById('pvBusy')); document.getElementById('pvBusyH')?.scrollIntoView({ block: 'start' }) }
}

async function put(body: Partial<Privacy> & { busy_name?: { member: number; on: boolean } }) {
  const r = await api('PUT', '/api/me/privacy', body);
  toast(r.ok ? 'Opgeslagen.' : 'Opslaan lukte niet.', 2500, r.ok ? 'nod' : 'shake');
  if (root?.isConnected) void showPrivacy(root);
}

export function initPrivacy(visible: () => boolean) {
  initCoffee();
  const el = document.getElementById('ikSettings'); // the Privacy group is drawn inside it later
  if (!el) return;
  const s = document.createElement('style');
  s.textContent = `#ikPrivacy .pvsw{display:flex;gap:10px;align-items:flex-start;margin:6px 0}#ikPrivacy .pvsw input{flex:none;width:20px;height:20px;margin-top:2px}
#ikPrivacy .pvnote{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;gap:8px;align-items:flex-start}
#ikPrivacy .pvnote.warn{border-color:var(--acc)}`;
  document.head.append(s);
  el.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'pvOpen') put({ contact_open: t.checked });
    if (t.id === 'pvFind') put({ findable: t.checked });
    if (t.id === 'pvWhere') { if (app.me) app.me.hide_where = !t.checked; put({ show_where: t.checked }).then(whereChanged) }
    if (t.dataset.busyMember) put({ busy_name: { member: +t.dataset.busyMember, on: t.checked } });
  });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pv]');
    if (!b || b.dataset.pv !== 'unblock' && b.dataset.pv !== 'live-unblock') return;
    // A card holder or someone whose band was wiped may have no member id.
    const id = +b.dataset.id!;
    const r = await api('DELETE', b.dataset.pv==='live-unblock'?`/api/me/live-blocks/${id}`:id ? `/api/person-blocks/${id}` : `/api/person-blocks/0?blok=${b.dataset.blok}`);
    toast(r.ok ? 'Gedeblokkeerd.' : 'Lukte niet.', 3000);
    if (root?.isConnected) void showPrivacy(root);
  });
  onLive(e => {
    if (e.type !== 'changed' || e.topic !== 'privacy') return;
    // Another device of mine flipped the presence switch: this page follows.
    if (tier() !== 'geen') api<Data>('GET', '/api/me/privacy', undefined, true).then(r => { if (r.ok && app.me && !!app.me.hide_where === r.j.privacy.show_where) { app.me.hide_where = !r.j.privacy.show_where; whereChanged() } });
    if (visible() && root?.isConnected) void showPrivacy(root);
  });
}

function received(c: Contact) {
  const from = esc(c.from ?? '');
  return `<li data-contact="${c.id}" data-kind="${c.kind ?? 'contact'}">
    <div class="grow"><b>${c.card ? `<a href="/scene/muzikanten/${c.card}">${from}</a>` : from}</b>
      <span class="small">${esc(t('ov.to', { names: c.to }))} · ${day(c.at)}</span>${contactBody(c)}</div>
    <span class="acts">
      <button class="sm pri" data-pv="accept" data-id="${c.id}">${t('request.accept')}</button>
      <button class="sm" data-pv="ignore" data-id="${c.id}">${t('request.ignore')}</button>
      <button class="sm danger" data-pv="block" data-id="${c.id}">${t('request.block')}</button>
      ${c.kind === 'coffee' ? reportButton('coffee', c.id).replace('role="menuitem" class="ctxi"', 'class="sm"') : ''}
    </span></li>`;
}

function sent(c: Contact) {
  const accepted = c.state === 'accepted';
  const action = !accepted ? `<button class="sm" data-pv="withdraw" data-id="${c.id}">${t('request.withdraw')}</button>`
    : c.conv ? `<a class="btn sm" href="/overleg/${c.conv}">${icon('chat')} ${t('request.go')}</a>`
    : c.space ? `<a class="btn sm" href="/overleg/ruimte/${c.space}">${icon('space')} ${t('request.space')}</a>` : '';
  return `<li data-contact="${c.id}" data-state="${c.state}"><div class="grow"><b>${esc(c.to)}</b>
    <span class="small">${day(c.at)} · ${accepted ? t('request.accepted') : t('request.sent')}</span>${contactBody(c)}</div>
    <span class="acts">${action}</span></li>`;
}

let requestVersion = 0;
/** Redraw just the requests on a live update. Preserve a search in progress
 * and ignore late reads from before an answer, band switch or sign-out. */
export async function showRequests(box: HTMLElement) {
  const who = app.me, version = ++requestVersion;
  if (!who || (tier() === 'geen' && !who.home)) return;
  const current = () => !!box.closest('#vTalk.active') && app.me === who;
  const r = await api<Requests>('GET', '/api/contact', undefined, true);
  if (!current() || version !== requestVersion) return;
  if (!r.ok) {
    box.innerHTML = r.status === 403 ? '' : `<button type="button" class="sm">${t('request.retry')}</button>`;
    box.onclick = () => { void showRequests(box) };
    return;
  }
  const { incoming, outgoing } = r.j;
  const sentOpen = box.querySelector('details')?.open ?? (location.hash === '#pvOut');
  box.innerHTML = `${incoming.length ? `<section aria-labelledby="pvRequests">
    <h3 id="pvRequests">${t('request.heading', { n: incoming.length })}</h3>
    <p class="small">${incoming.some(c => c.kind === 'coffee') ? t('coffee.inbox') : t('request.silent')}</p>
    <ul class="tkcards" id="pvIn">${incoming.map(received).join('')}</ul>
    </section>` : location.hash === '#pvIn' ? `<p class="small">${t('request.empty')}</p>` : ''}${outgoing.length ? `<details${sentOpen ? ' open' : ''}>
    <summary>${t('request.out', { n: outgoing.length })}</summary>
    <ul class="tkcards" id="pvOut">${outgoing.map(sent).join('')}</ul>
    </details>` : ''}`;

  box.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pv]');
    if (!b || !current()) return;
    const action = b.dataset.pv, id = +b.dataset.id!;
    const item = (action === 'withdraw' ? outgoing : incoming).find(c => c.id === id);
    if (!item) return;
    const decide = async () => {
      let mode = 'pair';
      if (action === 'accept' && item.kind !== 'coffee' && full()) {
        const from = item.from ?? '', band = (s: string) => s.split(' · ').slice(1).join(' · ');
        const pick = await choosePair({ title: t('request.ask', { from }), other: from, mine: band(item.to) || t('request.yourBand'), theirs: band(from), ok: t('request.accept') });
        if (!pick) return;
        mode = pick;
      }
      if (!current() || !b.isConnected) return;
      for (const button of b.closest('li')!.querySelectorAll('button')) button.disabled = true;
      const path = `/api/contact/${id}`;
      const result = action === 'withdraw' ? await api('DELETE', path)
        : await api<PairRes>('POST', path, action === 'accept' ? { action, mode } : { action });
      if (!current()) return;
      if (result.ok && action === 'accept') { goPair(result.j, toast); return }
      if (!result.ok) toast(result.status === 409 && result.j?.band_blocked ? t('request.blockedBands') : t('request.failed'), 5000, 'shake');
      else toast(action === 'block' ? t('request.blocked') : action === 'ignore' ? t('request.ignored') : t('request.withdrawn'), 4000);
      void showRequests(box);
    };
    if (action === 'block') arm(b, t('request.confirm'), decide);
    else await decide();
  };
}
