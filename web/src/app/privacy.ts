// Ik → Instellingen → Privacy (the trust layer, DESIGN §10.5; /ik/privacy
// opens this group): who may reach you. Contact requests waiting for you
// (accept, ignore or block), the ones you sent, the people you blocked, and
// two switches: take contact requests, and be findable on your bands' cards
// in the band directory. Also says it when your account is new (probation)
// or frozen. A third switch is for the band: whether it sees which page you
// have open and what you do there (presence detail, live.ts; on by default).
// The devices that get push notifications moved to Meldingen (notify.ts).
import { api, app, esc, toast, arm } from './core.ts';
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
interface Data { privacy: Privacy; blocks: Block[]; incoming: Contact[]; outgoing: Contact[]; busy_names?: BusyName[] }

const day = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

let root: HTMLElement | null = null;

/** Draw the rows of the Privacy group into el. */
export async function showPrivacy(el: HTMLElement) {
  root = el;
  const r = await api<Data>('GET', '/api/me/privacy');
  if (!r.ok) { el.innerHTML = `<p class="small">${r.status === 401 ? 'Meld je eerst aan.' : 'Laden lukte niet.'}</p>`; return }
  const { privacy: p, blocks, incoming, outgoing } = r.j, busy = r.j.busy_names ?? [];
  const notes = [
    p.probation_until ? `<p class="pvnote" id="pvProbation">${icon('lock')} Je account is nieuw. Tot ${day(p.probation_until)} kun je in gedeelde plekken nog geen links plaatsen, geen contactverzoeken sturen, geen kanalen beginnen en je alleen met goedkeuring voor een jam aanmelden. Dat gaat vanzelf over; een beheerder kan het eerder opheffen.</p>` : '',
    p.frozen_until ? `<p class="pvnote warn" id="pvFrozen">${icon('warn')} Beheer heeft je berichten in gedeelde plekken bevroren${p.frozen_until < 253402300000 ? ' tot ' + day(p.frozen_until) : ''}. Waarom staat bij je meldingen onder Ik → Instellingen → Account.</p>` : '',
  ].join('');
  const count = (n: number) => n ? String(n) : 'Geen';
  el.innerHTML = `${notes}
    ${row({ id: 'pvOpen', label: 'Contactverzoeken ontvangen', hint: 'Van muzikanten op deze server met wie je nog geen band of ruimte deelt. Eén bericht, dat jij accepteert, negeert of blokkeert.', action: toggle('pvOpen', p.contact_open, 'Contactverzoeken ontvangen'), words: 'contact verzoek bereikbaar' })}
    ${row({ id: 'pvFind', label: 'Vindbaar op de bandkaart', hint: 'Met je naam en instrument op de kaart van je bands in de bandgids, zodat andere muzikanten je een verzoek kunnen sturen. Nooit je andere bands.', action: toggle('pvFind', p.findable, 'Vindbaar op de bandkaart'), words: 'vindbaar bandgids gevonden' })}
    ${row({ id: 'pvWhere', label: 'Laat mijn band zien waar ik ben', hint: 'Welke pagina je open hebt en of je bewerkt, meespeelt, opneemt of luistert. Uit: ze zien alleen dat je Akkoord open hebt. Aanhang ziet dit nooit.', action: toggle('pvWhere', p.show_where, 'Laat mijn band zien waar ik ben in Akkoord'), words: 'aanwezig presence waar ben ik meekijken' })}
    ${busy.length > 1 ? row({ id: 'pvBusy', label: 'Bezet bij je andere bands', labelId: 'pvBusyH', value: busy.filter(b => b.on).map(b => esc(b.band)).join(', ') || 'Alleen “bezet”', words: 'bezet bandnaam andere band agenda beschikbaarheid automatisch concurrent',
      editor: `<p class="small">Staat er iets bij de ene band, dan zien je andere bands op die dag alleen <i>bezet</i>, niet waar. Per band kun je ze ook de bandnaam laten zien, met een link naar de bandpagina. Nooit wat, waar of hoe laat.</p>
      <div id="pvBusy">${busy.map(b => `<label class="check"><input type="checkbox" data-busy-member="${b.member}"${b.on ? ' checked' : ''}> Laat zien dat het bij <b>${esc(b.band)}</b> is</label>`).join('')}</div>` }) : ''}
    ${row({ id: 'pvIn', label: 'Verzoeken voor jou', labelId: 'pvRequests', value: count(incoming.length), more: 'Bekijken', open: incoming.length > 0, words: 'contactverzoeken accepteren negeren',
      editor: `${incoming.some(c => c.kind !== 'coffee') ? `<p class="small">Bij een gewoon contactverzoek kies je: een gesprek met alleen jullie twee, of een gedeelde ruimte tussen jullie bands. Dit bericht staat er als eerste in. Negeren en blokkeren merkt de ander niet.</p>` : ''}
    ${incoming.some(c => c.kind === 'coffee') ? `<p class="small">${esc(t('coffee.inbox'))}</p>` : ''}
    <ul class="tkcards" id="pvIn">${incoming.map(c => `<li data-contact="${c.id}" data-kind="${c.kind ?? 'contact'}" data-from="${esc(c.from ?? '')}" data-to="${esc(c.to)}"><div class="grow"><b>${c.card ? `<a href="/scene/muzikanten/${c.card}">${esc(c.from)}</a>` : esc(c.from)}</b> <span class="small">aan ${esc(c.to)} · ${day(c.at)}</span>${contactBody(c)}</div>
      <span class="acts"><button class="sm pri" data-pv="accept" data-id="${c.id}">Accepteren</button><button class="sm" data-pv="ignore" data-id="${c.id}">Negeren</button><button class="sm danger" data-pv="block" data-id="${c.id}">Blokkeren</button>${c.kind === 'coffee' ? reportButton('coffee', c.id).replace('class="ctxi"', 'class="sm"') : ''}</span></li>`).join('') || '<li class="small">Geen open verzoeken.</li>'}</ul>` })}
    ${row({ id: 'pvOut', label: 'Door jou verstuurd', value: count(outgoing.length), more: 'Bekijken', words: 'contactverzoeken verstuurd intrekken',
      editor: `<ul class="tkcards" id="pvOut">${outgoing.map(c => `<li data-contact="${c.id}" data-state="${c.state}"><div class="grow"><b>${esc(c.to)}</b> <span class="small">${day(c.at)} · ${c.state === 'accepted' ? 'geaccepteerd' : 'verstuurd'}</span>${contactBody(c)}</div>
      <span class="acts">${c.state === 'accepted' && c.conv ? `<a class="btn sm" href="/overleg/${c.conv}">${icon('chat')} Naar het gesprek</a>` : c.state === 'accepted' && c.space ? `<a class="btn sm" href="/overleg/ruimte/${c.space}">${icon('space')} Naar de ruimte</a>` : c.state === 'accepted' ? '' : `<button class="sm" data-pv="withdraw" data-id="${c.id}">Intrekken</button>`}</span></li>`).join('') || '<li class="small">Nog niets verstuurd.</li>'}</ul>` })}
    ${row({ id: 'pvBlocks', label: 'Geblokkeerd', value: count(blocks.length), more: 'Bekijken', words: 'blokkeren deblokkeren geblokkeerd',
      editor: `<ul class="tkcards" id="pvBlocks">${blocks.map(b => `<li data-member="${b.member}"><span class="grow">${esc(b.name)} <span class="small">sinds ${day(b.at)}</span></span><span class="acts"><button class="sm" data-pv="unblock" data-id="${b.member}" data-blok="${b.id}">Deblokkeren</button></span></li>`).join('') || '<li class="small">Niemand.</li>'}</ul>` })}`;
  if (location.hash === '#pvBusy' && document.getElementById('pvBusy')) { reveal(document.getElementById('pvBusy')); document.getElementById('pvBusyH')?.scrollIntoView({ block: 'start' }) }
  if (location.hash === '#pvIn') { const at = document.getElementById('pvIn'); reveal(at); document.getElementById('pvRequests')?.scrollIntoView({ block: 'start' }) }
}

async function put(body: Partial<Privacy> & { busy_name?: { member: number; on: boolean } }) {
  const r = await api('PUT', '/api/me/privacy', body);
  toast(r.ok ? 'Opgeslagen.' : 'Opslaan lukte niet.', 2500, r.ok ? 'nod' : 'shake');
  if (root) showPrivacy(root);
}

export function initPrivacy(visible: () => boolean) {
  initCoffee();
  const el = document.getElementById('ikSettings'); // the Privacy group is drawn inside it later
  if (!el) return;
  const s = document.createElement('style');
  s.textContent = `#ikPrivacy .pvsw{display:flex;gap:10px;align-items:flex-start;margin:6px 0}#ikPrivacy .pvsw input{flex:none;width:20px;height:20px;margin-top:2px}
#ikPrivacy .pvnote{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;gap:8px;align-items:flex-start}
#ikPrivacy .pvnote.warn{border-color:var(--acc)}#ikPrivacy .pvtext{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}`;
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
    if (!b) return;
    const id = +b.dataset.id!;
    const redraw = () => { if (root) showPrivacy(root) };
    switch (b.dataset.pv) {
      case 'accept': {
        const li = b.closest<HTMLElement>('li'), from = li?.dataset.from ?? '', band = (s: string) => s.split(' · ').slice(1).join(' · ');
        const mine = band(li?.dataset.to ?? '') || 'jouw band', theirs = band(from);
        const mode = li?.dataset.kind === 'coffee' ? 'pair' : await choosePair({ title: `Verzoek van ${from} accepteren`, other: from, mine, theirs, ok: 'Accepteren' });
        if (!mode) return;
        b.disabled = true;
        const r = await api<PairRes>('POST', `/api/contact/${id}`, { action: 'accept', mode });
        b.disabled = false;
        if (!r.ok) { toast(r.status === 409 && r.j?.band_blocked ? 'Jullie bands hebben elkaar geblokkeerd.' : 'Accepteren lukte niet.', 5000, 'shake'); redraw(); return }
        goPair(r.j, toast);
        return;
      }
      case 'ignore': {
        const r = await api('POST', `/api/contact/${id}`, { action: 'ignore' });
        toast(r.ok ? 'Genegeerd. De ander merkt het niet.' : 'Lukte niet.', 4000);
        redraw();
        return;
      }
      case 'block': arm(b, 'Echt blokkeren?', async () => {
        const r = await api('POST', `/api/contact/${id}`, { action: 'block' });
        toast(r.ok ? 'Geblokkeerd. De ander merkt het niet.' : 'Lukte niet.', 4000);
        redraw();
      }); return;
      case 'withdraw': {
        const r = await api('DELETE', `/api/contact/${id}`);
        toast(r.ok ? 'Ingetrokken.' : 'Lukte niet.', 3000);
        redraw();
        return;
      }
      case 'unblock': {
        // member 0: the membership is gone (its band was wiped); the block is lifted by its own id
        const r = await api('DELETE', id ? `/api/person-blocks/${id}` : `/api/person-blocks/0?blok=${b.dataset.blok}`);
        toast(r.ok ? 'Gedeblokkeerd.' : 'Lukte niet.', 3000);
        redraw();
        return;
      }
    }
  });
  onLive(e => {
    if (e.type !== 'changed' || e.topic !== 'privacy') return;
    // Another device of mine flipped the presence switch: this page follows.
    api<Data>('GET', '/api/me/privacy', undefined, true).then(r => { if (r.ok && app.me && !!app.me.hide_where === r.j.privacy.show_where) { app.me.hide_where = !r.j.privacy.show_where; whereChanged() } });
    if (visible() && root) showPrivacy(root);
  });
}
