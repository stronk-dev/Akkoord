// Pass references only. The server validates visibility, produces the scat
// rendition and checks membership again when the card is opened.
import { formDialog, api, esc, actToast, toast, nav, full, app, owner } from './core.ts';
import { icon } from './icons.ts';

type SharedKind = 'recording'|'song'|'setlist';
const types = {
  recording: ['take','opname','opnames','Alleen deze opname gaat mee. De bron, andere nummers en de tekst blijven in de band.'],
  song: ['liedje','liedje','liedjes','De andere band ziet de bandversie met akkoorden en klanktekst. De echte liedtekst blijft in je band.'],
  setlist: ['setlijst','setlijst','setlijsten','De andere band ziet de setlijst. Er gaan geen liedteksten mee.'],
};
export function pendingShare() {
  const q = new URLSearchParams(location.search);
  for (const [param,label,route] of Object.values(types)) {
    const id = Number(q.get(param));
    if (Number.isSafeInteger(id) && id>0) return {
      query: '?' + param + '=' + id,
      html: `<div class="jcard"><b>Verder met je ${label}</b><span class="small">Er is nog niets gedeeld. Kies na het verbinden zelf het kanaal en bevestig het delen.</span><a href="/${route}/${id}?delen=1">Terug naar je ${label}</a></div>`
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
  if (!sp.ok) { toast('Dat lukte niet.'); return }
  const chans = (await Promise.all(sp.j.map(async s => {
    const c = await api<{ id: number; title: string }[]>('GET', `/api/convs?space=${s.id}&kind=channel`, undefined, true);
    return c.ok ? c.j.filter(x => !(x as {archived_at?:number}).archived_at).map(x => ({ id: x.id, label: `${s.name} · ${x.title}` })) : [];
  }))).flat();
  if (!anchor.isConnected || owner()!==who) return;
  if (!chans.length) {
    const row = anchor.parentElement;
    if (row && !row.querySelector('.rmake')) row.insertAdjacentHTML('beforeend',`<a class="btn sm rmake" href="${create}">Ruimte maken om te delen</a>`);
    actToast('Er is nog geen gedeelde ruimte met een actief kanaal.', [{ label: 'Ruimte maken', run: () => nav(create) }], 15000);
    return;
  }
  const { dialog: d, show: showForm } = formDialog('ask');
  d.id = 'rXshare'; d.className = 'dlg';
  d.innerHTML = `<form method="dialog" class="rReviewBody"><h2>${icon('space')} ${esc(title || label)} delen met andere band</h2>
    ${meta}
    <p class="small">${description}</p>
    <label class="small">Waar? <select name="c" required><option value="">Kies een ruimte en kanaal…</option>${chans.map(c => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}</select></label>
    <label class="small">Bericht (mag leeg) <input name="t" maxlength="500"></label>
    <div class="row"><button class="pri" value="ok">${icon('share')} Delen</button><button value="" formnovalidate>Annuleren</button><button value="new" formnovalidate>Nieuwe ruimte…</button></div></form>`;
  document.body.append(d);
  d.onclose = async () => {
    const ok = d.returnValue === 'ok', f = d.querySelector('form')!, conv = +(f.elements.namedItem('c') as HTMLSelectElement).value, text = (f.elements.namedItem('t') as HTMLInputElement).value.trim();
    d.remove();
    if (owner()!==who) return;
    if (d.returnValue==='new') { nav(create); return }
    if (!ok || !conv) return;
    const res = await api('POST', `/api/convs/${conv}/messages`, { text, card: {kind,id} });
    if (res.ok) actToast('Gedeeld in de ruimte.',[{label:'Open gesprek',run:()=>nav('/overleg/'+conv)}]);
    else toast('Delen lukte niet. Controleer de rechten en de ruimte.',5000,'shake');
  };

  showForm();
}
