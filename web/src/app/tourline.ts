// The line on top of Vandaag that offers the tour (I20 F18, design §5.1).
// It stands in the Kop, above the first tile: a compass, the sentence for
// the person's role (design §4), Rondleiding (or Verder: <chapter>, stap n)
// and, for a lid, Alleen het hoognodige; without a band Zonder band and Een
// avond organiseren. × hides it for this membership (the server keeps that,
// GET/PUT /api/me/tour line). It goes by itself once the chapters Voor jou
// are done; a membership that was there before the tour reads "Nieuw: …" and
// sees it once (leader, 22 Dec 2026): until × or until the tour is opened
// from it. The line never starts a chapter by itself. Begin hier is about
// doing, this line about learning: they point at each other with Hoe?.
import { app, esc, owner, toast } from './core.ts';
import { t } from './i18n.ts';
import { icon } from './icons.ts';
import { hideLine, openBook, startTour, tourEligible, tourParts, chapterName, goOnParts, goOnHtml, wireGoOn, GOON_CSS } from './tour.ts';
import { lineModel } from './tourlinepure.ts';

/** × tapped in this tab for this seat: a redraw of Vandaag before the server answered keeps it away. */
let gone = '';
/** Draw the line into Vandaag's Kop (after each render of Vandaag). */
export async function tourLine(root: HTMLElement, active: () => boolean) {
  if (!app.me || !tourEligible()) return;
  const [p, goOn] = await Promise.all([tourParts(), goOnParts()]);
  if (!active()) return;
  const kop = root.querySelector<HTMLElement>('.tkop');
  root.querySelector('#tourLine')?.remove();
  root.querySelector('#tourGoOn')?.remove();
  // After Nu echt (F22): Verder met de rondleiding takes the line's place, also when the line was hidden.
  if (goOn && kop) {
    css();
    kop.insertAdjacentHTML('beforeend', goOnHtml('tourGoOn', goOn));
    wireGoOn(kop.querySelector<HTMLElement>('#tourGoOn')!);
    return;
  }
  if (gone === owner()) return;
  const m = lineModel(p.st.line, p, app.me.tier ?? '');
  if (!kop || !m) {
    // All chapters Voor jou are done: the line does not come back for this membership.
    if (kop && p.st.line?.show && p.list.length && !p.resume && p.top.length) void hideLine();
    return;
  }
  const band = app.me.workspace?.name ?? '';
  const sentence = t(m.sentence, { band, chapter: m.resume ? chapterName(m.resume.chapter) : '' });
  const go = m.resume
    ? `<button type="button" class="pri" id="tourLineGo" data-line="go">${icon('start')} ${esc(t('tour.lineGoOn', { chapter: chapterName(m.resume.chapter), n: m.resume.shown || m.resume.step + 1 }))}</button>`
    : m.noband.length
      ? m.noband.map((id, i) => `<button type="button" class="${i ? '' : 'pri'}" id="tourLine-${id}" data-line-chapter="${id}">${esc(chapterName(id))}</button>`).join('')
      : `<button type="button" class="pri" id="tourLineGo" data-line="go">${esc(t('tour.start'))}</button>`;
  const el = document.createElement('div');
  el.id = 'tourLine';
  el.className = 'tline';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', t('tour.lineLabel'));
  el.innerHTML = `<span class="tlIc" aria-hidden="true">${icon('compass')}</span><p class="tlText">${esc(sentence)}</p>
    <div class="tlBtns">${go}${m.essentials ? `<button type="button" id="tourLine-hoognodige" data-line-chapter="hoognodige">${esc(t('tour.lineEssentials'))}</button>` : ''}</div>
    <button type="button" class="tlX" data-line="hide" aria-label="${esc(t('tour.lineHide'))}" title="${esc(t('tour.lineHide'))}">${icon('x')}</button>`;
  css();
  kop.append(el);
  const existing = !!p.st.line?.existing;
  el.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    // An existing member's line is a one-time notice: opened, it has done its work.
    const once = () => { if (existing) { gone = owner(); void hideLine(); el.remove() } };
    if (b.dataset.line === 'hide') {
      gone = owner();
      el.remove();
      void hideLine();
      toast(t('tour.lineHidden'), 5000);
      // Focus stays in the Kop: on its heading.
      const h = kop.querySelector<HTMLElement>('h2');
      if (h) { h.tabIndex = -1; h.focus() }
    } else if (b.dataset.line === 'go') {
      once();
      if (m.resume) void startTour(m.resume.chapter, m.resume.step, b);
      else void openBook(b);
    } else if (b.dataset.lineChapter) {
      once();
      void startTour(b.dataset.lineChapter, 0, b);
    }
  });
}

const LINE_CSS = `.tkop .tline{grid-column:1/-1;display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"ic text x" "btns btns btns";gap:8px 12px;align-items:center;
  padding:10px 4px 10px 12px;border:1px solid var(--line);border-radius:14px;background:color-mix(in srgb,var(--accent,var(--ink)) 6%,var(--bg,transparent))}
.tline .tlIc{grid-area:ic;display:inline-flex}.tline .tlIc .ic{width:22px;height:22px}
.tline .tlText{grid-area:text;margin:0;font-size:15px;line-height:1.35;overflow-wrap:anywhere}
.tline .tlBtns{grid-area:btns;display:flex;flex-wrap:wrap;gap:8px}
.tline .tlBtns button{min-height:44px}
.tline .tlX{grid-area:x;min-width:44px;min-height:44px;border:0;background:none;display:inline-flex;align-items:center;justify-content:center;border-radius:10px}
@media (min-width:701px){.tkop .tline{grid-template-columns:auto minmax(0,1fr) auto auto;grid-template-areas:"ic text btns x"}.tline .tlBtns{justify-content:flex-end}}`;
function css() {
  if (!document.getElementById('tourLineCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'tourLineCss', textContent: LINE_CSS + GOON_CSS }));
}
