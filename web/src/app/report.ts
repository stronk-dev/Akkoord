import { t as uiText, uiTable } from './i18n.ts';
// Melden and Blokkeren (the trust layer, DESIGN §10.5). Every social place
// offers both on what other people write:
//   reportButton(kind, id)   the HTML of a "Melden" menu item (any menu built as HTML)
//   reportItem(kind, id, …)  the same as a CtxItem (menus built with menu()/ctxMenu())
//   blockItem(member, name)  "Blokkeren" as a CtxItem
// The report dialog asks a category and a note; for a message it offers the
// messages just before it to send along (the reporter picks; at most 10).
// Beheer sees only that snapshot, and the other person never learns who
// reported. A block is invisible to the blocked person.
import { t as labelText } from './i18n.ts';
import { formDialog, api, esc, toast, modal, uid, type CtxItem } from './core.ts';
import { icon } from './icons.ts';

/** What the reporter can send along with a message: earlier messages. */
export interface Earlier { id: number; who: string; text: string }
/** plein: said in a plein, so its moderators get it too (store/pleinreports.go). */
export interface ReportOpts { label?: string; earlier?: Earlier[]; plein?: boolean }

const categories = (): [string, string, string][] => [
  ['spam', uiText('modr.catSpam'), 'Steeds dezelfde reclame, volgers kopen, links overal.'],
  ['oplichting', 'Oplichting', uiText('uiShell.betalenOmTeMogenSpelen')],
  ['intimidatie', 'Intimidatie', 'Lastigvallen, ongewenste toenadering, bedreigen.'],
  ['onwettig', uiText('uiShell.onwettigDSA'), uiText('uiShell.ietsWatInStrijdIs')],
  ['jonger16', uiText('modr.catJonger16'), labelText('runband.age')],
  ['anders', uiText('uiAgenda.anders'), uiText('uiShell.ietsAndersWatNietHoort')],
];
/** Only on a release (releases.ts): someone else's work. */
const COPYRIGHT: [string, string, string] = uiTable(() => (['auteursrecht', uiText('uiShell.auteursrecht'), uiText('uiShell.ditIsWerkVanEen')]));

const pending = new Map<string, ReportOpts>();

/** A "Melden" menu item as HTML. Clicking it opens the report dialog. */
export function reportButton(kind: string, id: number): string {
  return `<button type="button" role="menuitem" class="ctxi" data-report="${esc(kind)}" data-report-id="${id}">${icon('flag')}<span>${uiText('uiIk.melden')}</span></button>`;
}

/** "Melden…" as a menu item for menu()/ctxMenu(). */
export function reportItem(kind: string, id: number, o: ReportOpts = {}): CtxItem {
  return { label: uiText('uiIk.melden'), icon: 'flag', hint: uiText('uiShell.naarBeheerMetWatJij'), run: () => { openReport(kind, id, o) } };
}

/** "Blokkeren…" as a menu item: the person behind this member. */
export function blockItem(member: number, name: string, done?: () => void): CtxItem {
  return { label: uiText('copy.block'), icon: 'x', danger: true, hint: uiText('uiScene.jeZietDezePersoonNiet'), run: () => { blockPerson(member, name).then(ok => { if (ok) done?.() }) } };
}

export async function blockPerson(member: number, name: string): Promise<boolean> {
  const ok = await modal({ title: `${name} blokkeren?`, icon: 'x', ok: uiText('request.block'),
    note: uiText('uiShell.jeZietDeBerichtenVan') });
  if (ok !== true) return false;
  const r = await api('POST', '/api/person-blocks', { member });
  if (!r.ok) { toast(r.status === 400 ? uiText('uiShell.jezelfBlokkerenKanNiet') : uiText('uiShell.blokkerenLukteNiet'), 5000, 'shake'); return false }
  toast(`${name} is geblokkeerd.`, 4000, 'nod');
  return true;
}

/** The report dialog. */
export function openReport(kind: string, id: number, o: ReportOpts = {}): Promise<boolean> {
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask');
    const h = 'rp' + uid();
    d.className = 'dlg'; d.id = 'reportDlg'; d.setAttribute('aria-labelledby', h);
    const earlier = (o.earlier ?? []).slice(-10);
    d.innerHTML = `<form method="dialog"><h2 id="${h}">${icon('flag')}<span>${o.label ? 'Melden: ' + esc(o.label) : 'Melden'}</span></h2>
      <p class="small">${o.plein ? uiText('modr.dialogPlein') : uiText('uiShell.jeMeldingGaatNaarDe')}</p>
      <fieldset class="rpcats"><legend>${uiText('uiShell.watIsErAanDe')}</legend>${(kind === 'release' ? [COPYRIGHT, ...categories()] : categories()).map(([k, l, hint], i) => `<label class="rpcat"><input type="radio" name="cat" value="${k}"${i === 0 ? ' checked' : ''}> <span><b>${esc(l)}</b><br><span class="small">${esc(hint)}</span></span></label>`).join('')}</fieldset>
      ${earlier.length ? `<fieldset class="rpctx"><legend>${uiText('uiShell.meesturenEerdereBerichtenNietVerplicht')}</legend>${earlier.map(x => `<label class="rpm"><input type="checkbox" name="ctx" value="${x.id}"> <span><b>${esc(x.who)}</b> ${esc(x.text.slice(0, 160))}</span></label>`).join('')}</fieldset>` : ''}
      <label class="dlgf"><span>${uiText('uiOpnames.toelichtingNietVerplicht')}</span><textarea name="note" rows="3" maxlength="1000"></textarea></label>
      <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" value="ok" id="reportSend">${uiText('uiShell.melden')}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v) };
    const f = d.querySelector('form')!;
    f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => end(false);
    d.onclose = () => end(false);
    f.onsubmit = async e => {
      e.preventDefault();
      const category = f.querySelector<HTMLInputElement>('[name=cat]:checked')?.value ?? 'anders';
      const context = [...f.querySelectorAll<HTMLInputElement>('[name=ctx]:checked')].map(x => +x.value);
      const note = (f.elements.namedItem('note') as HTMLTextAreaElement).value;
      const btn = f.querySelector<HTMLButtonElement>('#reportSend')!;
      btn.disabled = true;
      const r = await api<{ moderators?: boolean }>('POST', '/api/reports', { kind, id, category, note, context });
      btn.disabled = false;
      if (!r.ok) { toast(r.status === 400 ? uiText('uiShell.ditKunJeNietMelden') : r.status === 404 ? uiText('uiShell.ditBestaatNietMeer') : uiText('uiShell.meldenLukteNiet'), 5000, 'shake'); return }
      toast(r.j?.moderators ? uiText('modr.sentPlein') : uiText('uiShell.gemeldBeheerKijktErnaarJe'), 6000, 'nod');
      end(true);
    };
    showForm();
  });
}

const CSS = `
#reportDlg fieldset{border:1px solid var(--line);border-radius:10px;display:grid;gap:6px;padding:8px 10px;margin:0 0 8px}
#reportDlg .rpcat,#reportDlg .rpm{display:flex;gap:8px;align-items:flex-start}
#reportDlg .rpm span{overflow-wrap:anywhere}
#reportDlg textarea{width:100%}
`;

let ready = false;
/** Delegated clicks on reportButton() items anywhere in the app. */
export function initReport() {
  if (ready) return;
  ready = true;
  const s = document.createElement('style'); s.textContent = CSS; document.head.append(s);
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-report]');
    if (!b) return;
    e.preventDefault();
    const kind = b.dataset.report!, id = +(b.dataset.reportId ?? 0);
    const key = kind + ':' + id;
    openReport(kind, id, pending.get(key) ?? {});
  });
}

/** Optional context for a reportButton() rendered as HTML (its earlier messages). */
export function reportContext(kind: string, id: number, o: ReportOpts) { pending.set(kind + ':' + id, o) }

// Other modules may call reportButton without importing it (the 16 Dec social build,
// guarded with `typeof reportButton === 'function'`).
(globalThis as Record<string, unknown>).reportButton = reportButton;
