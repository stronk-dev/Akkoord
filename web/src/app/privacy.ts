// Ik → Privacy (the trust layer, DESIGN §10.5): who may reach you. Contact
// requests waiting for you (accept, ignore or block), the ones you sent,
// the people you blocked, and two switches: take contact requests, and be
// findable on your bands' cards in the band directory. Also says it when
// your account is new (probation), frozen, or marked jonger dan 16. A third
// switch is for the band: whether it sees which page you have open and what
// you do there (presence detail, live.ts; on by default). And the devices that
// get browser notifications through a push service (notify.ts, push.go), each
// removable.
import { api, app, esc, toast, arm } from './core.ts';
import { icon } from './icons.ts';
import { onLive, whereChanged } from './live.ts';
import { KIND_LABEL, forgetDevice } from './notify.ts';
import { choosePair, goPair, type PairRes } from './gesprek.ts';

interface Privacy { contact_open: boolean; findable: boolean; show_where: boolean; minor?: boolean; probation_until?: number; frozen_until?: number }
interface Block { member: number; name: string; at: number }
interface Contact { id: number; from?: string; to: string; text: string; state: string; space?: number; conv?: number; at: number; incoming: boolean }
interface Data { privacy: Privacy; blocks: Block[]; incoming: Contact[]; outgoing: Contact[] }
interface PushDevice { id: number; device: string; service: string; kinds: string[]; created_at: number; last_ok_at?: number; this?: boolean }

const day = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

let root: HTMLElement | null = null;

export async function showPrivacy(el: HTMLElement) {
  root = el;
  const [r, pr] = await Promise.all([api<Data>('GET', '/api/me/privacy'), api<{ devices: PushDevice[]; push: boolean }>('GET', '/api/push/devices', undefined, true)]);
  const devices = pr.ok ? pr.j.devices : [];
  if (!r.ok) { el.innerHTML = `<h2>Privacy</h2><p class="small">${r.status === 401 ? 'Meld je eerst aan.' : 'Laden lukte niet.'}</p>`; return }
  const { privacy: p, blocks, incoming, outgoing } = r.j;
  const notes = [
    p.probation_until ? `<p class="pvnote" id="pvProbation">${icon('lock')} Je account is nieuw. Tot ${day(p.probation_until)} kun je in gedeelde plekken nog geen links plaatsen, geen contactverzoeken sturen, geen kanalen beginnen en je alleen met goedkeuring voor een jam aanmelden. Dat gaat vanzelf over; een beheerder kan het eerder opheffen.</p>` : '',
    p.frozen_until ? `<p class="pvnote warn" id="pvFrozen">${icon('warn')} Beheer heeft je berichten in gedeelde plekken bevroren${p.frozen_until < 253402300000 ? ' tot ' + day(p.frozen_until) : ''}. Waarom staat bij je meldingen onder Ik → Account.</p>` : '',
    p.minor ? `<p class="pvnote" id="pvMinor">${icon('users')} Een lid van je band heeft aangegeven dat je jonger bent dan 16. Je bent daarom niet vindbaar, je krijgt geen contactverzoeken en niemand buiten je bands kan je een bericht sturen.</p>` : '',
  ].join('');
  el.innerHTML = `<h2>Privacy</h2>
    <p class="small">Wie jou kan bereiken. Mensen buiten je bands en gedeelde ruimtes kunnen je alleen een contactverzoek sturen: één bericht, dat jij accepteert, negeert of blokkeert. Negeren en blokkeren merkt de ander niet.</p>
    ${notes}
    <h3>Contact</h3>
    <label class="pvsw"><input type="checkbox" id="pvOpen"${p.contact_open ? ' checked' : ''}> <span><b>Contactverzoeken ontvangen</b><br><span class="small">Van muzikanten op deze server met wie je nog geen band of ruimte deelt.</span></span></label>
    <label class="pvsw"><input type="checkbox" id="pvFind"${p.findable ? ' checked' : ''}${p.minor ? ' disabled' : ''}> <span><b>Vindbaar op de bandkaart</b><br><span class="small">Op de kaart van je bands in de bandgids (als je band daarin staat) met je naam en instrument, zodat andere muzikanten je een verzoek kunnen sturen. Nooit je andere bands.</span></span></label>
    <h3>In je band</h3>
    <label class="pvsw"><input type="checkbox" id="pvWhere"${p.show_where ? ' checked' : ''}> <span><b>Laat mijn band zien waar ik ben in Akkoord</b><br><span class="small">Bovenin zien je bandgenoten welke pagina je open hebt (een liedje, setlijst, opname of kanaal, alleen als ze dat zelf ook kunnen openen) en of je bewerkt, meespeelt, opneemt of luistert. Staat dit uit, dan zien ze alleen dat je Akkoord open hebt. Aanhang ziet dit nooit.</span></span></label>
    <h3 id="pvRequests">Verzoeken voor jou (${incoming.length})</h3>
    ${incoming.length ? `<p class="small">Bij Accepteren kies je: een gesprek met alleen jullie twee, of een gedeelde ruimte tussen jullie bands. Dit bericht staat er als eerste in.</p>` : ''}
    <ul class="tkcards" id="pvIn">${incoming.map(c => `<li data-contact="${c.id}" data-from="${esc(c.from ?? '')}" data-to="${esc(c.to)}"><div class="grow"><b>${esc(c.from ?? '')}</b> <span class="small">aan ${esc(c.to)} · ${day(c.at)}</span><p class="pvtext">${esc(c.text)}</p></div>
      <span class="acts"><button class="sm pri" data-pv="accept" data-id="${c.id}">Accepteren</button><button class="sm" data-pv="ignore" data-id="${c.id}">Negeren</button><button class="sm danger" data-pv="block" data-id="${c.id}">Blokkeren</button></span></li>`).join('') || '<li class="small">Geen open verzoeken.</li>'}</ul>
    <h3>Door jou verstuurd</h3>
    <ul class="tkcards" id="pvOut">${outgoing.map(c => `<li data-contact="${c.id}" data-state="${c.state}"><div class="grow"><b>${esc(c.to)}</b> <span class="small">${day(c.at)} · ${c.state === 'accepted' ? 'geaccepteerd' : 'verstuurd'}</span><p class="pvtext">${esc(c.text)}</p></div>
      <span class="acts">${c.state === 'accepted' && c.conv ? `<a class="btn sm" href="/overleg/${c.conv}">${icon('chat')} Naar het gesprek</a>` : c.state === 'accepted' && c.space ? `<a class="btn sm" href="/overleg/ruimte/${c.space}">${icon('space')} Naar de ruimte</a>` : c.state === 'accepted' ? '' : `<button class="sm" data-pv="withdraw" data-id="${c.id}">Intrekken</button>`}</span></li>`).join('') || '<li class="small">Nog niets verstuurd.</li>'}</ul>
    <h3>Meldingen via een pushdienst (${devices.length})</h3>
    <p class="small">Apparaten die een melding krijgen als Akkoord dicht is. Die gaat versleuteld via de pushdienst van de browsermaker: die ziet dat er iets binnenkomt, niet wat. Aanzetten doe je per apparaat onder Ik → Instellingen.</p>
    <ul class="tkcards" id="pvPush">${devices.map(d => `<li data-push="${d.id}"><span class="grow">${icon('bell')} <b>${esc(d.device || 'Browser')}</b>${d.this ? ' <span class="small">(dit apparaat)</span>' : ''}<br><span class="small">via ${esc(d.service)} · sinds ${new Date(d.created_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' })} · ${esc(d.kinds.map(k => KIND_LABEL[k] ?? k).join(', '))}</span></span>
      <span class="acts"><button class="sm" data-pv="pushdel" data-id="${d.id}">Verwijderen</button></span></li>`).join('') || '<li class="small">Geen.</li>'}</ul>
    <h3>Geblokkeerd (${blocks.length})</h3>
    <ul class="tkcards" id="pvBlocks">${blocks.map(b => `<li data-member="${b.member}"><span class="grow">${esc(b.name)} <span class="small">sinds ${day(b.at)}</span></span><span class="acts"><button class="sm" data-pv="unblock" data-id="${b.member}">Deblokkeren</button></span></li>`).join('') || '<li class="small">Niemand.</li>'}</ul>`;
  if (location.hash === '#pvIn') document.getElementById('pvRequests')?.scrollIntoView({block:'start'});
}

async function put(body: Partial<Privacy>) {
  const r = await api('PUT', '/api/me/privacy', body);
  toast(r.ok ? 'Opgeslagen.' : 'Opslaan lukte niet.', 2500, r.ok ? 'nod' : 'shake');
  if (root) showPrivacy(root);
}

export function initPrivacy(visible: () => boolean) {
  const el = document.getElementById('ikPrivacy');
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
        const mode = await choosePair({ title: `Verzoek van ${from} accepteren`, other: from, mine, theirs, ok: 'Accepteren' });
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
      case 'pushdel': {
        const r = await api('DELETE', `/api/push/devices/${id}`);
        toast(r.ok ? 'Verwijderd: dat apparaat krijgt geen meldingen meer als Akkoord dicht is.' : 'Lukte niet.', 4000);
        if (r.ok && b.closest('li')?.textContent?.includes('(dit apparaat)')) await forgetDevice(); // this device: its switch goes off too
        redraw();
        return;
      }
      case 'unblock': {
        const r = await api('DELETE', `/api/person-blocks/${id}`);
        toast(r.ok ? 'Gedeblokkeerd.' : 'Lukte niet.', 3000);
        redraw();
        return;
      }
    }
  });
  onLive(e => {
    if (e.type === 'changed' && e.topic === 'push') { if (visible() && root) showPrivacy(root); return }
    if (e.type !== 'changed' || e.topic !== 'privacy') return;
    // Another device of mine flipped the presence switch: this page follows.
    api<Data>('GET', '/api/me/privacy', undefined, true).then(r => { if (r.ok && app.me && !!app.me.hide_where === r.j.privacy.show_where) { app.me.hide_where = !r.j.privacy.show_where; whereChanged() } });
    if (visible() && root) showPrivacy(root);
  });
}
