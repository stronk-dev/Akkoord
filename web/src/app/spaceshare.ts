import { t as uiText, uiTable } from './i18n.ts';
// Pass references only. The server validates visibility, produces the scat
// rendition and checks membership again when the card is opened.
import { formDialog, api, esc, actToast, toast, nav, full, may, app, owner } from './core.ts';
import { icon } from './icons.ts';

type SharedKind = 'recording'|'song'|'setlist';
const types = uiTable(() => ({
  recording: ['take','opname','opnames',uiText('uiShell.alleenDezeOpnameGaatMee')],
  song: ['liedje','liedje','liedjes',uiText('uiShell.deAndereBandZietDe')],
  setlist: ['setlijst','setlijst','setlijsten',uiText('uiShell.deAndereBandZietDe2')],
}));
export function pendingShare() {
  const q = new URLSearchParams(location.search);
  for (const [param,label,route] of Object.values(types)) {
    const id = Number(q.get(param));
    if (Number.isSafeInteger(id) && id>0) return {
      query: '?' + param + '=' + id,
      html: `<div class="jcard"><b>${uiText('uiShell.verderMetJe')} ${label}</b><span class="small">${uiText('uiShell.erIsNogNietsGedeeld')}</span><a href="/${route}/${id}?delen=1">${uiText('uiShell.terugNaarJe')} ${label}</a></div>`
    };
  }
  return {query:'',html:''};
}

export async function shareCard(anchor: HTMLElement, kind: SharedKind, id:number, title:string, meta='') {
  if (!app.me || !full()) return;
  const who = owner();
  const [param,label,,description] = types[kind];
  const create = '/overleg/ruimte/nieuw?' + param + '=' + id;
  const sp = await api<{ id: number; name: string }[]>('GET', '/api/spaces');
  if (!sp.ok) { toast(uiText('firstsub.failed')); return }
  const chans = (await Promise.all(sp.j.map(async s => {
    const c = await api<{ id: number; title: string }[]>('GET', `/api/convs?space=${s.id}&kind=channel`, undefined, true);
    return c.ok ? c.j.filter(x => !(x as {archived_at?:number}).archived_at).map(x => ({ id: x.id, label: `${s.name} · ${x.title}` })) : [];
  }))).flat();
  if (!anchor.isConnected || owner()!==who) return;
  if (!chans.length) {
    // Making a space is the band's beheer (a lid); an invaller hears there is none yet.
    if (!may('beheer')) { toast(uiText('uiShell.erIsNogGeenGedeelde')); return }
    const row = anchor.parentElement;
    if (row && !row.querySelector('.rmake')) row.insertAdjacentHTML('beforeend',`<a class="btn sm rmake" href="${create}">${uiText('uiShell.ruimteMakenOmTeDelen')}</a>`);
    actToast(uiText('uiShell.erIsNogGeenGedeelde'), [{ label: uiText('uiShell.ruimteMaken'), run: () => nav(create) }], 15000);
    return;
  }
  const { dialog: d, show: showForm } = formDialog('ask');
  d.id = 'rXshare'; d.className = 'dlg';
  d.innerHTML = `<form method="dialog" class="rReviewBody"><h2>${icon('space')} ${esc(title || label)} ${uiText('uiShell.delenMetAndereBand')}</h2>
    ${meta}
    <p class="small">${description}</p>
    <label class="small">${uiText('uiShell.waar')} <select name="c" required><option value="">${uiText('uiShell.kiesEenRuimteEnKanaal')}</option>${chans.map(c => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}</select></label>
    <label class="small">${uiText('uiShell.berichtMagLeeg')} <input name="t" maxlength="500"></label>
    <div class="row"><button class="pri" value="ok">${icon('share')} ${uiText('setlist.share')}</button><button value="" formnovalidate>${uiText('firstsub.cancel')}</button><button value="new" formnovalidate>${uiText('uiShell.nieuweRuimte')}</button></div></form>`;
  document.body.append(d);
  d.onclose = async () => {
    const ok = d.returnValue === 'ok', f = d.querySelector('form')!, conv = +(f.elements.namedItem('c') as HTMLSelectElement).value, text = (f.elements.namedItem('t') as HTMLInputElement).value.trim();
    d.remove();
    if (owner()!==who) return;
    if (d.returnValue==='new') { nav(create); return }
    if (!ok || !conv) return;
    const res = await api('POST', `/api/convs/${conv}/messages`, { text, card: {kind,id} });
    if (res.ok) actToast(uiText('uiShell.gedeeldInDeRuimte'),[{label:uiText('uiShell.openGesprek'),run:()=>nav('/overleg/'+conv)}]);
    else toast(uiText('uiShell.delenLukteNietControleerDe'),5000,'shake');
  };

  showForm();
}
