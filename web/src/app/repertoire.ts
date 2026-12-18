// Repertoire answers (DESIGN §10.12, UX §4y, docs/DISCOVERY.md §2 item 4):
//
//   - Bandinstellingen: "Overlap tonen bij invallers, prikbord en jams", a lid switches it (bandRepertoire).
//   - Ik → Muzikantkaart: "Nummers die ik ken", a private list (tunebook).
//   - The fraction next to a name (knowsHint): invaller results ("kent 9 van
//     de 14"), prikbord reactions and samen spelen ("kent 9 van jullie 40").
//
// The server compares and decides when to answer (thresholds, opt-ins,
// under-16, the probing limits: internal/store/repertoire.go); it only ever
// sends {known, of}. This file only draws and sends.

import { esc, api, toast, arm } from './core.ts';
import { icon } from './icons.ts';
import { parseTunes, knowsText } from './reppure.ts';

interface Can { ok: boolean; code?: string; message?: string }
interface Info { on: boolean; songs: number; originals: number; taken_at?: number; next?: number; min_list: number; min_shown: number; per_day: number }
interface Tune { id: number; title: string; artist: string; at: number }
interface Book { songs: Tune[]; pending: boolean; from: number; max: number; can: Can; min_list: number; min_shown: number }
export interface Knows { known: number; of: number }

const CSS = `
.rphint{display:inline-flex;align-items:center;gap:4px;margin-left:6px;border-radius:999px;padding:0 8px 0 6px;font-size:11.5px;font-weight:600;line-height:20px;white-space:nowrap;vertical-align:middle;
  color:var(--ink);background:color-mix(in srgb,var(--ink) 7%,transparent);border:1px solid color-mix(in srgb,var(--ink) 10%,transparent)}
.rphint .ic{width:12px;height:12px;color:var(--mut)}
.rpsec{display:grid;gap:12px;border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:var(--card);max-width:560px;margin-top:18px}
.rpsec:not(.flat) h3{margin:0;font-size:16px;display:flex;gap:8px;align-items:center}.rpsec h3 .ic{color:var(--sup)}
/* in Bandinstellingen: a plain section like its neighbours */
.rpsec.flat{border:0;border-radius:0;padding:0;background:none;max-width:720px;margin-top:6px;gap:10px}.rpsec.flat h3{margin-bottom:0}
.rplead{margin:0;color:var(--mut);font-size:13px;line-height:1.5}
.rpsw{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--bg);cursor:pointer;min-height:48px}
.rpsw>span{display:grid;gap:2px;min-width:0}.rpsw b{font-weight:600;font-size:14.5px;line-height:1.3}.rpsw .small{color:var(--mut);font-size:12.5px;line-height:1.4}
.rpsw.dim{cursor:default}.rpsw.dim>span{opacity:.6}
input.rptg{appearance:none;-webkit-appearance:none;flex:none;width:44px;height:26px;margin:0;border-radius:999px;background:color-mix(in srgb,var(--mut) 38%,transparent);position:relative;cursor:pointer;transition:background .15s}
input.rptg::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px #0004;transition:transform .15s}
input.rptg:checked{background:var(--sup)}input.rptg:checked::after{transform:translateX(18px)}
input.rptg:focus-visible{outline:2px solid var(--sup);outline-offset:2px}input.rptg:disabled{opacity:.45;cursor:not-allowed}
.rpfacts{margin:0;padding:0;list-style:none;display:grid;gap:6px;font-size:13px;line-height:1.45}
.rpfacts li{display:flex;gap:8px;align-items:flex-start}.rpfacts .ic{flex:none;width:15px;height:15px;margin-top:2px;color:var(--sup)}
.rpfacts .no .ic{color:var(--mut)}
.rpnote{margin:0;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--sup) 7%,var(--bg));font-size:13px;line-height:1.45;display:flex;gap:8px;align-items:flex-start}
.rpnote .ic{flex:none;width:16px;height:16px;margin-top:1px;color:var(--sup)}
.rpwarn{background:color-mix(in srgb,var(--acc) 9%,var(--bg))}.rpwarn .ic{color:var(--accent-text)}
.rpstat{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.rpstat div{border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--bg);display:grid;gap:1px}
.rpstat b{font-size:20px;line-height:1.2}.rpstat span{font-size:12px;color:var(--mut)}
.rpfine{margin:0;font-size:12px;color:var(--mut);line-height:1.45}
.rpadd{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) auto;gap:8px;align-items:end}
.rpadd label{display:grid;gap:4px;font-size:12.5px;font-weight:600;color:var(--mut)}.rpadd input{width:100%;font-weight:400;color:var(--ink)}
.rppaste{border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.rppaste summary{cursor:pointer;padding:9px 12px;font-size:13.5px;font-weight:600;display:flex;gap:6px;align-items:center;list-style:none}
.rppaste summary::-webkit-details-marker{display:none}.rppaste summary .ic{width:14px;height:14px;color:var(--mut);transition:transform .15s}
.rppaste[open] summary .ic{transform:rotate(90deg)}
.rppaste>div{display:grid;gap:8px;padding:0 12px 12px}.rppaste textarea{width:100%;min-height:120px;font-size:13.5px;line-height:1.5}
.rppaste .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rphead{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}.rphead b{font-size:14px}
.rplist{list-style:none;margin:0;padding:0;display:grid;border:1px solid var(--line);border-radius:12px;background:var(--bg);max-height:320px;overflow:auto}
.rplist li{display:flex;gap:10px;align-items:center;padding:6px 6px 6px 12px;min-height:40px}.rplist li+li{border-top:1px solid var(--line)}
.rplist .t{flex:1;min-width:0;display:grid;line-height:1.3}.rplist .t b{font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rplist .t span{font-size:12.5px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rplist button{flex:none;border-color:transparent;background:none;color:var(--mut)}.rplist button:hover,.rplist button:focus-visible{color:var(--ink);background:color-mix(in srgb,var(--ink) 8%,transparent)}
.rpempty{margin:0;padding:14px 12px;border:1px dashed var(--line);border-radius:12px;font-size:13px;color:var(--mut);text-align:center}
@media (max-width:520px){.rpadd{grid-template-columns:1fr}.rpadd button{width:100%}.rpsec:not(.flat){padding:12px}.rpstat b{font-size:17px}.rpstat span{font-size:11.5px}.rpstat div{padding:7px 8px}}
`;
function css() {
  if (document.getElementById('rpCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'rpCss', textContent: CSS }));
}

/** The fraction next to a name, or nothing (the server sends it only past the thresholds). */
export function knowsHint(k: Knows | undefined, jullie = false) {
  if (!k) return '';
  css();
  const what = jullie ? `${k.of} actieve nummers van jullie band` : `de ${k.of} nummers van deze setlijst`;
  return `<span class="rphint" data-knows="${k.known}/${k.of}" title="Kent ${k.known} van ${what}. Welke nummers, laat Akkoord nooit zien.">${icon('list')}${knowsText(k, jullie)}</span>`;
}

const when = (s: number) => {
  const d = new Date(s * 1000), today = new Date(), tom = new Date(Date.now() + 864e5);
  const day = d.toDateString() === today.toDateString() ? 'vandaag' : d.toDateString() === tom.toDateString() ? 'morgen' : d.toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day} ${d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}`;
};

// ---------- Bandinstellingen ----------

/** The band's switch and what it means; el is a slot in Bandinstellingen. */
export async function bandRepertoire(el: HTMLElement) {
  css();
  const r = await api<{ info: Info; lid: boolean }>('GET', '/api/band/repertoire', undefined, true);
  if (!r.ok) { el.hidden = true; return }
  el.hidden = false;
  const { info: i, lid } = r.j;
  el.innerHTML = `<section class="rpsec flat" id="rpBand" aria-labelledby="rpBandH">
    <h3 id="rpBandH">Repertoire-overlap</h3>
    <p class="rplead">Zoeken jullie een invaller of reageert iemand op jullie prikbordbericht, dan zie je hoeveel van jullie nummers die persoon kent: <i>kent 9 van de 14</i>. Alleen het getal, nooit welke nummers. Standaard staat dit uit.</p>
    <label class="rpsw${lid ? '' : ' dim'}"><span><b>Overlap tonen bij invallers, prikbord en jams</b><span class="small">${lid ? 'Geldt voor de hele band.' : 'Een lid zet dit aan of uit.'}</span></span>
      <input type="checkbox" class="rptg" role="switch" id="rpOn"${i.on ? ' checked' : ''}${lid ? '' : ' disabled'} aria-label="Overlap tonen bij invallers, prikbord en jams"></label>
    <ul class="rpfacts">
      <li>${icon('check')}<span>Akkoord vergelijkt de <b>titel en artiest</b> van jullie nummers, alleen op deze server. Hoofdletters, accenten, leestekens en “The” tellen niet.</span></li>
      <li class="no">${icon('lock')}<span>Nooit songteksten, akkoorden of grepen, en nooit welke nummers het zijn of van welke band.</span></li>
      <li class="no">${icon('lock')}<span>Eigen nummers (zonder artiest, of met jullie bandnaam als artiest) tellen buiten jullie band nooit mee.</span></li>
      <li>${icon('lock')}<span>Bij jullie open jams ziet elke speler hoeveel nummers die zelf kent. Alleen covers van bands die dit aanzetten kunnen een match geven. Verandert de lijst? Dan kan het een uur duren voor je het getal weer ziet.</span></li>
      <li>${icon('users')}<span>Andersom tellen jullie nummers mee voor wat jullie leden en invallers kennen, als een andere band die dit ook aanzette naar hen kijkt.</span></li>
    </ul>
    ${i.on ? `<div class="rpstat" id="rpStat"><div><b>${i.songs}</b><span>actieve nummers</span></div><div><b>${i.songs - i.originals}</b><span>covers</span></div><div><b>${i.originals}</b><span>eigen nummers</span></div></div>
      ${i.taken_at ? `<p class="rpnote">${icon('calendar')}<span>Vergeleken wordt de lijst van ${esc(when(i.taken_at))}. Wat jullie daarna toevoegen of wijzigen, telt mee vanaf ${esc(when(i.next!))}.</span></p>` : ''}` : ''}
    <p class="rpfine">Een getal verschijnt pas bij een lijst van minstens ${i.min_list} nummers en als iemand er minstens ${i.min_shown} van kent; anders staat er niets. Een lijst wordt hoogstens één keer per dag bijgewerkt, en per dag krijgen jullie getallen voor hoogstens ${i.per_day} verschillende lijsten. Zo kan niemand een lijst uitpluizen. De uitkomst wordt nergens bewaard. Muzikanten jonger dan 16 tellen nooit mee.</p>
  </section>`;
  const sw = el.querySelector<HTMLInputElement>('#rpOn')!;
  sw.onchange = async () => {
    const s = await api<{ info: Info }>('PUT', '/api/band/repertoire', { on: sw.checked });
    if (!s.ok) { toast(s.j?.message ?? 'Opslaan lukte niet.', 4000, 'shake'); sw.checked = !sw.checked; return }
    toast(sw.checked ? 'Repertoire-overlap staat aan.' : 'Repertoire-overlap staat uit.', 3500, 'nod');
    bandRepertoire(el);
  };
}

// ---------- Ik → Muzikantkaart: Nummers die ik ken ----------

let pasteOpen = false;

/** The person's own list; el is a section under the Muzikantkaart. */
export async function tunebook(el: HTMLElement) {
  css();
  const r = await api<Book>('GET', '/api/me/repertoire', undefined, true);
  if (!r.ok) { el.hidden = true; return }
  el.hidden = false;
  const b = r.j, blocked = !b.can.ok, dis = blocked ? ' disabled' : '';
  el.innerHTML = `<section class="rpsec" id="rpOwn" aria-labelledby="rpOwnH">
    <h3 id="rpOwnH">${icon('note')} Nummers die ik ken</h3>
    <p class="rplead">Covers die je kunt meespelen, ook buiten je bands. <b>Alleen jij ziet deze lijst.</b> Een band die repertoire-overlap aanzette, ziet bij je invalantwoord of prikbordreactie alleen een getal, zoals <i>kent 9 van de 14</i>. De nummers van je eigen bands tellen al mee als die band het aanzette.</p>
    ${blocked ? `<p class="rpnote rpwarn" id="rpRefused">${icon('lock')}<span>${esc(b.can.message ?? 'Dit kan niet vanuit dit account.')}</span></p>` : ''}
    <form class="rpadd" id="rpAdd">
      <label>Titel<input name="title" maxlength="120" autocomplete="off" placeholder="bv. Jolene"${dis}></label>
      <label>Artiest<input name="artist" maxlength="120" autocomplete="off" placeholder="bv. Dolly Parton"${dis}></label>
      <button class="pri"${dis}>${icon('plus')} Toevoegen</button>
    </form>
    <details class="rppaste" id="rpPaste"${pasteOpen ? ' open' : ''}><summary>${icon('right')} Een hele lijst plakken</summary>
      <div><textarea id="rpText" aria-label="Lijst met nummers" placeholder="Hey Jude - The Beatles&#10;Jolene - Dolly Parton&#10;Zoutelande - BLØF"${dis}></textarea>
      <div class="row"><button class="pri" id="rpPasteGo"${dis}>${icon('plus')} Alles toevoegen</button><span class="small" id="rpPasteSum">Eén nummer per regel: titel - artiest.</span></div></div>
    </details>
    ${b.songs.length ? `<div class="rphead"><b id="rpCount">${b.songs.length} ${b.songs.length === 1 ? 'nummer' : 'nummers'}</b><button class="sm" id="rpClear">Alles weghalen</button></div>
      <ul class="rplist" id="rpList">${b.songs.map(t => `<li data-tune="${t.id}"><span class="t"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></span><button class="sm" data-rm="${t.id}" aria-label="${esc(t.title)} weghalen" data-tip="Weghalen">${icon('x')}</button></li>`).join('')}</ul>`
      : '<p class="rpempty" id="rpEmpty">Nog geen nummers. Voeg er een toe, of plak je lijst.</p>'}
    ${b.pending ? `<p class="rpnote" id="rpPending">${icon('calendar')}<span>Je wijzigingen tellen mee vanaf ${esc(when(b.from))}. Een lijst wordt hoogstens één keer per dag bijgewerkt, zodat niemand hem kan uitpluizen.</span></p>` : ''}
    <p class="rpfine">Titel en artiest zijn allebei nodig. Hoogstens ${b.max} nummers. Een getal verschijnt pas bij een lijst van minstens ${b.min_list} nummers en als je er minstens ${b.min_shown} van kent. Wat een band over je zag, wordt nergens bewaard. Je lijst zit in je eigen export (Ik → Account).</p>
  </section>`;
  const add = async (songs: { title: string; artist: string }[], skipped = 0) => {
    const s = await api<{ added: number; dupes: number; bad: number }>('POST', '/api/me/repertoire', { songs });
    if (!s.ok) { toast(s.j?.message ?? 'Toevoegen lukte niet.', 5000, 'shake'); return false }
    const bad = s.j.bad + skipped;
    const parts = [s.j.added === 1 ? '1 nummer toegevoegd' : `${s.j.added} nummers toegevoegd`];
    if (s.j.dupes) parts.push(`${s.j.dupes} stond${s.j.dupes === 1 ? '' : 'en'} er al`);
    if (bad) parts.push(`${bad} zonder artiest overgeslagen`);
    toast(parts.join(', ') + '.', 4500, s.j.added ? 'nod' : undefined);
    return true;
  };
  const f = el.querySelector<HTMLFormElement>('#rpAdd')!;
  f.onsubmit = async e => {
    e.preventDefault();
    const title = (f.elements.namedItem('title') as HTMLInputElement).value.trim(), artist = (f.elements.namedItem('artist') as HTMLInputElement).value.trim();
    if (!title || !artist) { toast(title ? 'Vul ook de artiest in.' : 'Vul een titel in.', 3000, 'shake'); (f.elements.namedItem(title ? 'artist' : 'title') as HTMLInputElement).focus(); return }
    if (await add([{ title, artist }])) { await tunebook(el); el.querySelector<HTMLInputElement>('#rpAdd [name=title]')?.focus() }
  };
  const det = el.querySelector<HTMLDetailsElement>('#rpPaste')!;
  det.ontoggle = () => { pasteOpen = det.open };
  const ta = el.querySelector<HTMLTextAreaElement>('#rpText')!, sum = el.querySelector<HTMLElement>('#rpPasteSum')!;
  ta.oninput = () => {
    const p = parseTunes(ta.value);
    sum.textContent = ta.value.trim() ? `${p.songs.length} ${p.songs.length === 1 ? 'nummer' : 'nummers'} herkend${p.bad.length ? `, ${p.bad.length} zonder artiest` : ''}.` : 'Eén nummer per regel: titel - artiest.';
  };
  el.querySelector<HTMLButtonElement>('#rpPasteGo')!.onclick = async () => {
    const p = parseTunes(ta.value);
    if (!p.songs.length) { toast('Geen nummers herkend. Schrijf ze als titel - artiest, één per regel.', 4500, 'shake'); return }
    if (await add(p.songs, p.bad.length)) { pasteOpen = false; tunebook(el) }
  };
  el.querySelector<HTMLElement>('#rpList')?.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rm]');
    if (!b) return;
    const s = await api('DELETE', '/api/me/repertoire/' + b.dataset.rm);
    if (!s.ok) { toast('Weghalen lukte niet.', 3000, 'shake'); return }
    tunebook(el);
  });
  const clear = el.querySelector<HTMLElement>('#rpClear');
  if (clear) clear.onclick = () => arm(clear, 'Echt alles weghalen?', async () => {
    const s = await api('DELETE', '/api/me/repertoire');
    toast(s.ok ? 'Je lijst is leeg.' : 'Weghalen lukte niet.', 3000, s.ok ? 'nod' : 'shake');
    tunebook(el);
  });
}
