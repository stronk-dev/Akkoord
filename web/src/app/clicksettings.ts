import { t as uiText } from './i18n.ts';
// Song-wide pattern, stored as ordinary text in the current revision.
import { formDialog, esc } from './core.ts';
import { accentGroups, parseGroups, parseMeter, readMeter, type Meter } from '../music/beat.ts';

export function choosePattern(name:string, time?:string, tempo?:string):Promise<Meter | null> {
  const meter=parseMeter(time,tempo);
  const { dialog: box, show: showForm } = formDialog('ask');
  box.className='dlg'; box.id='clickSettings'; box.setAttribute('aria-labelledby','clickTitle');
  box.innerHTML=`<form method="dialog">
    <h2 id="clickTitle">${uiText('uiLiedjes.klikInstellen')}</h2>
    <p class="small"><b>${esc(name)}</b><br>${esc(tempo || uiText('uiLiedjes.geenVastTempo'))} ${uiText('uiLiedjes.hetLiedtempoEnSettempoBlijven')}</p>
    <label class="dlgf"><span>${uiText('uiLiedjes.maatsoort')}</span><input id="clickTime" required maxlength="8" value="${meter.beats}/${meter.unit}"></label>
    <label class="dlgf"><span>${uiText('uiLiedjes.accenten')}</span><input id="clickGroups" maxlength="64" value="${meter.groups?.join('+') ?? ''}" aria-describedby="clickHelp"></label>
    <p class="small" id="clickHelp">${uiText('uiLiedjes.elkeGroepBegintMetEen')}</p>
    <label class="dlgf"><span>${uiText('uiLiedjes.onderverdeling')}</span><select id="clickDiv"><option value="1">${uiText('uiLiedjes.alleenDeTel')}</option><option value="2">${uiText('uiLiedjes.tweePerTelAchtstenIn')}</option><option value="3">${uiText('tabsheet.triplets')}</option></select></label>
    <p class="small">${uiText('uiLiedjes.deBandKrijgtEenNieuwe')}</p>
    <div class="dlga"><button type="button">${uiText('firstsub.cancel')}</button><button class="pri">${uiText('uiLiedjes.bewarenVoorDeBand')}</button></div>
  </form>`;
  document.body.append(box);
  const signature=box.querySelector<HTMLInputElement>('#clickTime')!, groups=box.querySelector<HTMLInputElement>('#clickGroups')!;
  const div=box.querySelector<HTMLSelectElement>('#clickDiv')!;
  div.value=String(meter.subdivision ?? 1);
  function validate():Meter | null {
    const m=/^\s*\d{1,2}\s*(?:\/\s*\d{1,2})?\s*$/.test(signature.value) ? readMeter(signature.value) : null;
    signature.setCustomValidity(m ? '' : uiText('uiLiedjes.kiesEenMaatMet1'));
    groups.placeholder=m ? accentGroups(m).join('+') : '';
    const pattern=m && parseGroups(groups.value,m.beats);
    groups.setCustomValidity(m && groups.value.trim() && !pattern ? `De groepen moeten samen ${m.beats} ${uiText('uiLiedjes.tellenZijn')}` : '');
    if (m && pattern) m.groups=pattern;
    if (m && (div.value==='2' || div.value==='3')) m.subdivision=div.value==='2' ? 2 : 3;
    return m;
  }
  validate();
  box.oninput=validate;
  return new Promise(resolve=>{
    let result:Meter | null=null;
    box.querySelector('button')!.onclick=()=>box.close();
    box.querySelector('form')!.onsubmit=()=>{ result=validate() };
    box.onclose=()=>{ box.remove(); resolve(result) };
    showForm();
  });
}
