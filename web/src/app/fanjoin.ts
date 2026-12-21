// Aanhang worden (/aanhang/{slug}, DESIGN §10.2): the public band page's
// button lands here. A visitor asks to follow the band as aanhang; a lid
// approves in Band → Leden. Signed out, the request makes an account and
// signs this browser in, waiting (tiers.ts showWait, with Verzoek intrekken);
// signed in, the band joins the account's bands, waiting. The form solves a
// small proof of work (pow.ts) while the person types; a hidden field
// catches bots (internal/server/fanrequests.go).
import { t as labelText } from './i18n.ts';
import { $, api, app, esc, mascot, type Me } from './core.ts';
import { icon } from './icons.ts';
import { solve } from './pow.ts';
import { refusedText } from './badges.ts';

interface Form { open: boolean; message: string; band: string; slug: string; bits: number; challenge: string; min_seconds: number; name?: string; member?: string }

const CSS = `
#vFan{overflow:auto;width:100%}
.fjwrap{max-width:560px;margin:0 auto;padding:16px;display:grid;gap:12px;align-content:start}
.fjwrap>section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:10px}
.fjwrap h2{margin:0;display:flex;gap:10px;align-items:center;overflow-wrap:anywhere}
.fjwrap h2 .ic{color:var(--accent-text);flex:none}
.fjwrap p{margin:0}
#fjForm{display:grid;gap:6px}
#fjForm input,#fjForm textarea{font-size:16px;min-height:44px}
#fjForm textarea{min-height:84px}
#fjForm .pri{justify-self:start;min-height:44px;margin-top:6px}
#fjForm .hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
#fjMsg{color:var(--accent-text)}#fjMsg:empty{display:none}
.fjlist{margin:0;padding-left:20px;display:grid;gap:2px}
@media(max-width:700px){.fjwrap{padding:8px}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

let work: Promise<string> | null = null, form: Form | null = null, fetched = 0;

const slugOf = () => /^\/aanhang\/([a-z0-9-]{1,64})\/?$/.exec(location.pathname)?.[1] ?? '';

export async function showFanJoin() {
  style();
  document.title = 'Aanhang worden · Akkoord';
  const root = $('fjWrap'), slug = slugOf();
  root.innerHTML = '<section><p class="small">Laden…</p></section>';
  const r = await api<Form>('GET', '/api/fan-requests/form?band=' + encodeURIComponent(slug), undefined, true);
  if (r.status === 404 || !slug) { root.innerHTML = `<section><h2 id="fjH">${icon('warn')} Deze band vind je hier niet</h2><p>De bandpagina bestaat niet (meer), of staat niet open.</p></section>`; return }
  if (!r.ok) { root.innerHTML = '<section><p>Geen verbinding. Probeer het zo opnieuw.</p></section>'; return }
  form = r.j; fetched = Date.now();
  const band = esc(form.band);
  const intro = `<h2 id="fjH">${icon('heart')} Aanhang worden van ${band}</h2>
    <p>Als aanhang zie je de optredens van ${band} met de liedjes op de setlijst, praat je mee in het kanaal Aanhang en hoor je de opnames die de band met je deelt. Teksten en repetities blijven van de band.</p>`;
  if (form.member) {
    const waiting = form.member === 'wacht';
    root.innerHTML = `<section>${intro}<p id="fjIn">${waiting ? 'Je vroeg het al. Een lid van de band moet het nog goedkeuren.' : 'Je zit al bij deze band.'}</p>
      <p><a class="btn pri" href="/b/${esc(form.slug)}/agenda" data-band-link>Naar ${band}</a></p></section>`;
    return;
  }
  if (!form.open) {
    root.innerHTML = `<section>${intro}<p id="fjClosed"><b>${icon('lock')} Aanmelden kan nu niet.</b></p>${form.message ? `<p>${esc(form.message)}</p>` : ''}</section>`;
    return;
  }
  work = solve(form.challenge, form.bits); // runs while the person types
  root.innerHTML = `<section>${intro}
    <form id="fjForm" autocomplete="on">
      <label for="fjName">Je naam</label><input id="fjName" name="name" maxlength="40" required autocomplete="name" value="${esc(form.name ?? '')}">
      <label for="fjNote">Hoe ken je de band? (niet verplicht)</label><textarea id="fjNote" name="note" maxlength="300" placeholder="Bijvoorbeeld: ik kom naar elk optreden, of ik ben de zus van de drummer."></textarea>
      ${app.me ? '' : `<label class="check" id="fjAge"><input type="checkbox" id="fjAgeBox" name="age16" required> ${labelText('invite.age16')} <a href="/afspraken" target="_blank" rel="noopener">${labelText('invite.age16Terms')}</a></label>`}
      <div class="hp" aria-hidden="true"><label for="fjSite">Website</label><input id="fjSite" name="website" tabindex="-1" autocomplete="off"></div>
      <ul class="fjlist small">
        <li>Een lid van de band keurt je verzoek goed. Tot dan zie je nog niets van de band.</li>
        <li>${app.me ? `Je doet het als <b>${esc(app.me.name)}</b>, met je account. Je andere bands blijven zoals ze zijn.` : 'Je krijgt meteen een account op dit apparaat. Maak daarna onder Ik een wachtwoord of passkey, zodat je ook elders kunt inloggen.'}</li>
        <li>Je kunt het verzoek intrekken en later stoppen met volgen.</li>
      </ul>
      <button class="pri" id="fjSend">${icon('send')} Verzoek versturen</button>
      <div id="fjMsg" role="alert"></div>
    </form></section>`;
  $<HTMLFormElement>('fjForm').onsubmit = e => { e.preventDefault(); send(root) };
}

async function send(root: HTMLElement, retry = true) {
  const f = $<HTMLFormElement>('fjForm'), btn = $<HTMLButtonElement>('fjSend'), msg = $('fjMsg');
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  btn.disabled = true;
  msg.textContent = 'Even rekenen (bescherming tegen bots)…';
  try {
    const nonce = await work!;
    const wait = form!.min_seconds * 1000 - (Date.now() - fetched);
    if (wait > 0) await new Promise(r => setTimeout(r, wait + 200));
    const r = await api<Me & { waiting?: boolean }>('POST', '/api/fan-requests', { band: form!.slug, challenge: form!.challenge, nonce, name: v('name'), note: v('note'), website: v('website'), age16: !!(document.getElementById('fjAgeBox') as HTMLInputElement | null)?.checked });
    if (r.ok) {
      mascot('nod');
      if (!r.j.workspace) { root.innerHTML = '<section><p>Verstuurd.</p></section>'; return }
      sessionStorage.setItem('akkoord.hello', `Je verzoek staat bij ${r.j.workspace.name}. Een lid keurt het goed.`);
      location.assign('/b/' + r.j.workspace.slug + '/liedjes'); // the waiting screen (tiers.ts showWait)
      return;
    }
    if (r.j?.pow && retry) { // a stale or used challenge: once more with a new one
      const g = await api<Form>('GET', '/api/fan-requests/form?band=' + encodeURIComponent(form!.slug));
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await send(root, false); return }
    }
    msg.textContent = r.j?.age16 ? 'Vink aan dat je 16 jaar of ouder bent.' : r.j?.member ? 'Je zit al bij deze band.' : refusedText(r.j) ?? (r.status === 423 ? r.j?.message ?? 'Aanmelden kan nu niet.'
      : r.status === 429 ? (r.j?.busy ? 'Er wachten bij deze band nu te veel verzoeken. Probeer het later opnieuw.' : 'Te veel verzoeken vanaf dit adres. Probeer het morgen opnieuw.')
      : r.j?.too_long ? 'Je naam of je bericht is te lang.' : !r.status || r.status >= 500 ? 'Geen verbinding. Probeer het zo opnieuw.' : 'Versturen lukte niet. Vul je naam in.');
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}
