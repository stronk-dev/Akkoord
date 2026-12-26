import { t as uiText, uiAttribute } from './i18n.ts';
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
  root.innerHTML = `<section><p class="small">${uiText('firstguide.loading')}</p></section>`;
  const r = await api<Form>('GET', '/api/fan-requests/form?band=' + encodeURIComponent(slug), undefined, true);
  if (r.status === 404 || !slug) { root.innerHTML = `<section><h2 id="fjH">${icon('warn')} ${uiText('uiBand.dezeBandVindJeHier')}</h2><p>${uiText('uiBand.deBandpaginaBestaatNietMeer')}</p></section>`; return }
  if (!r.ok) { root.innerHTML = `<section><p>${uiText('common.offline')}</p></section>`; return }
  form = r.j; fetched = Date.now();
  const band = esc(form.band);
  const intro = `<h2 id="fjH">${icon('heart')} ${uiText('uiBand.aanhangWordenVan')} ${band}</h2>
    <p>${uiText('uiBand.alsAanhangZieJeDe')} ${band} ${uiText('uiBand.metDeLiedjesOpDe')}</p>`;
  if (form.member) {
    const waiting = form.member === 'wacht';
    root.innerHTML = `<section>${intro}<p id="fjIn">${waiting ? uiText('uiBand.jeVroegHetAlEen') : uiText('uiBand.jeZitAlBijDeze')}</p>
      <p><a class="btn pri" href="/b/${esc(form.slug)}/agenda" data-band-link>${uiText('fanjoin.naarBand', { band })}</a></p></section>`;
    return;
  }
  if (!form.open) {
    root.innerHTML = `<section>${intro}<p id="fjClosed"><b>${icon('lock')} ${uiText('uiBand.aanmeldenKanNuNiet')}</b></p>${form.message ? `<p>${esc(form.message)}</p>` : ''}</section>`;
    return;
  }
  work = solve(form.challenge, form.bits); // runs while the person types
  root.innerHTML = `<section>${intro}
    <form id="fjForm" autocomplete="on">
      <label for="fjName">${uiText('invite.namePlaceholder')}</label><input id="fjName" name="name" maxlength="40" required autocomplete="name" value="${esc(form.name ?? '')}">
      <label for="fjNote">${uiText('uiBand.hoeKenJeDeBand')}</label><textarea id="fjNote" name="note" maxlength="300" placeholder="${uiAttribute('uiBand.bijvoorbeeldIkKomNaarElk')}"></textarea>
      ${app.me ? '' : `<label class="check" id="fjAge"><input type="checkbox" id="fjAgeBox" name="age16" required> ${labelText('invite.age16')} <a href="/afspraken" target="_blank" rel="noopener">${labelText('invite.age16Terms')}</a></label>`}
      <div class="hp" aria-hidden="true"><label for="fjSite">${uiText('uiAgenda.website')}</label><input id="fjSite" name="website" tabindex="-1" autocomplete="off"></div>
      <ul class="fjlist small">
        <li>${uiText('uiBand.eenLidVanDeBand')}</li>
        <li>${app.me ? `${uiText('uiBand.jeDoetHetAls')} <b>${esc(app.me.name)}</b>${uiText('uiBand.metJeAccountJeAndere')}` : uiText('uiBand.jeKrijgtMeteenEenAccount')}</li>
        <li>${uiText('uiBand.jeKuntHetVerzoekIntrekken')}</li>
      </ul>
      <button class="pri" id="fjSend">${icon('send')} ${uiText('uiBand.verzoekVersturen')}</button>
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
      if (!r.j.workspace) { root.innerHTML = `<section><p>${uiText('uiBand.verstuurd')}</p></section>`; return }
      sessionStorage.setItem('akkoord.hello', `${uiText('uiBand.jeVerzoekStaatBij')} ${r.j.workspace.name}${uiText('uiBand.eenLidKeurtHetGoed')}`);
      location.assign('/b/' + r.j.workspace.slug + '/liedjes'); // the waiting screen (tiers.ts showWait)
      return;
    }
    if (r.j?.pow && retry) { // a stale or used challenge: once more with a new one
      const g = await api<Form>('GET', '/api/fan-requests/form?band=' + encodeURIComponent(form!.slug));
      if (g.ok) { form = g.j; fetched = Date.now(); work = solve(form.challenge, form.bits); await send(root, false); return }
    }
    msg.textContent = r.j?.age16 ? uiText('uiBand.vinkAanDatJe16') : r.j?.member ? uiText('uiBand.jeZitAlBijDeze') : refusedText(r.j) ?? (r.status === 423 ? r.j?.message ?? uiText('uiBand.aanmeldenKanNuNiet')
      : r.status === 429 ? (r.j?.busy ? uiText('uiBand.erWachtenBijDezeBand') : uiText('uiBand.teVeelVerzoekenVanafDit'))
      : r.j?.too_long ? uiText('uiBand.jeNaamOfJeBericht') : !r.status || r.status >= 500 ? uiText('common.offline') : uiText('uiBand.versturenLukteNietVulJe'));
    mascot('shake');
  } finally { if (btn.isConnected) btn.disabled = false }
}
