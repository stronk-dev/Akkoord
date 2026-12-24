import { t as uiText, tn, uiAttribute } from './i18n.ts';
// Songs shared without lyrics: a member makes a public scat link from a song;
// anyone with the link sees a read-only sheet whose text the server already
// replaced by scat (DESIGN §6). Nothing here ever holds the real lyrics.
import { parseSong, arranged } from '../song/parse.ts';
import { fit, paper, headRows, PRINT } from '../song/layout.ts';
import { renderPages } from '../song/render.ts';
import { strokeFloor } from '../song/staff.ts';
import { chordStrip, type Grip } from '../song/resolve.ts';
import { sheetStrip } from '../song/strip.ts';
import { showChord } from '../song/display.ts';
import { useTuning, parseTuning } from '../music/tuning.ts';
import { $, api, copy, esc, notation, settings, toast } from './core.ts';
import { icon } from './icons.ts';

/** band, bandPage: who shared it, and its public page while that is open (server scat.go). */
export interface Scat { kind: 'scat'; title: string; body: string; chords: Grip[]; band?: string; bandPage?: string }

const CSS = `
#scatView{position:fixed;inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);box-shadow:0 0 0 100vmax var(--desk);z-index:50;background:var(--desk);overflow:auto;display:flex;flex-direction:column}
#scatView .bar{position:sticky;flex:none;z-index:2;top:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
#scatView .bar .ic{width:20px;height:20px;color:var(--acc)}
#scatView .scjt:not(:empty){flex:none;display:grid;gap:6px;padding:10px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
#scatView .scjt .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#scatView .bar .grow{flex:1;min-width:180px;display:grid}
#scatView .bar .grow .small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
@media(max-width:600px){
  #scatView .bar{display:grid;grid-template-columns:1fr auto;gap:4px;padding:8px}
  #scatView .bar .grow{min-width:0}#scatView .bar>.ic{display:none}
  #scatX{grid-area:1/2}#scatPrint{justify-self:start}
}
#scatView #scatPage{color:var(--accent-text);font-weight:600}
#scatView .pages{display:grid;justify-items:center;gap:14px;padding:16px}
#scatView .pw{box-shadow:0 1px 4px #0003}
#scatView .pw>.ak-page{transform-origin:0 0}
`;

/** Show a shared scat song full-screen, read-only. */
export function showScat(s: Scat, close: () => void) {
  const song = parseSong(s.body);
  useTuning(parseTuning(song.meta.tuning));
  const n = notation();
  const frame = paper(settings.paper, 36, headRows(song));
  const items = chordStrip(song, s.chords || []).map(i => ({ ...i, sym: showChord(i.sym, n) }));
  const st = sheetStrip(items, settings, frame.width - 2 * frame.margin, 40 * settings.diaSize, 'pt');
  const fr = { ...frame, headExtra: st.height };
  const f = fit(arranged(song), fr, PRINT);
  const html = renderPages(song, f, fr, PRINT, 'pt', { strip: st.html, notation: n });

  let style = document.getElementById('scatCss');
  if (!style) { style = Object.assign(document.createElement('style'), { id: 'scatCss', textContent: CSS }); document.head.append(style) }
  document.getElementById('scatView')?.remove();
  const v = Object.assign(document.createElement('div'), { id: 'scatView' });
  v.setAttribute('role', 'dialog');
  v.setAttribute('aria-label', uiText('uiShell.gedeeldeVersieZonderSongtekst'));
  v.innerHTML = `<div class="bar">${icon('page')}<div class="grow"><b>${uiText('uiShell.gedeeldeVersieZonderSongtekst')}</b>
    <span class="small">${uiText('uiShell.akkoordenEnOpbouwVan')}${esc(song.title || s.title || uiText('firstday.untitled'))}${uiText('uiShell.deTekstIsVervangenDoor')}</span>${s.band ? `<span class="small" id="scatBand">${esc(uiText('scat.sharedBy', { band: s.band }))}${s.bandPage ? ` · <a id="scatPage" href="${esc(s.bandPage)}">${esc(uiText('scat.bandPage'))}</a>` : ''}</span>` : ''}</div>
    <button id="scatPrint">${uiText('songs.print')}</button><button id="scatX" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></div><div class="pages"></div>`;
  document.body.append(v);
  document.title = (song.title || s.title || uiText('uiShell.liedje')) + ' · Akkoord';

  const pages = v.querySelector<HTMLElement>('.pages')!;
  const draw = () => {
    const pageW = fr.width * 4 / 3, pageH = fr.height * 4 / 3, k = Math.min(1.25, (v.clientWidth - 32) / pageW);
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    pages.replaceChildren(...[...tmp.children].map(p => {
      const w = document.createElement('div');
      w.className = 'pw';
      w.style.cssText = `width:${pageW * k}px;height:${pageH * k}px`;
      (p as HTMLElement).style.transform = `scale(${k})`;
      (p as HTMLElement).style.setProperty('--ak-px', strokeFloor(k));
      w.append(p);
      return w;
    }));
  };
  draw();
  addEventListener('resize', draw);
  $('scatPrint').onclick = () => { $('print').innerHTML = html; print() };
  $('scatX').onclick = () => { removeEventListener('resize', draw); v.remove(); close() };
}

/** "Delen zonder tekst": make a scat link for a band song, copy it, show it in `out`. */
/** version: a version that is not the Bandversie (the link then shows that one; else it follows the Bandversie). */
export async function shareScat(songId: number, button: HTMLButtonElement, out: HTMLElement, days = 0, version?: number) {
  button.disabled = true;
  const r = await api('POST', `/api/songs/${songId}/share`, { days, ...(version ? { version } : {}) });
  button.disabled = false;
  if (!r.ok) { toast(uiText('firstday.noLink'), 4000, 'shake'); return }
  const url = location.origin + r.j.path;
  const copied = await copy(url);
  out.hidden = false;
  out.innerHTML = `<a class="small" id="scatLink" href="${esc(r.j.path)}" target="_blank" rel="noopener">${esc(url)}</a>
    <span class="small">${days ? tn('scat.validDays', days) : uiText('uiShell.geldigTotJeHemIntrekt')} · ${version ? uiText('uiShell.volgtDezeVersie') : uiText('scat.followsBand')} · ${esc(uiText('scat.ref', { ref: r.j.ref.slice(0, 4) }))} ${uiText('uiShell.intrekkenOnderBandLedenActieve')}</span>`;
  toast(copied ? uiText('uiShell.linkGekopieerdWieHemOpent') : uiText('uiShell.kopieerDeLinkHieronder'), 5000, 'nod');
}
