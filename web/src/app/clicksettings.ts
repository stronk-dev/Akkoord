// Song-wide pattern, stored as ordinary text in the current revision.
import { formDialog, esc } from './core.ts';
import { accentGroups, parseGroups, parseMeter, readMeter, type Meter } from '../music/beat.ts';

export function choosePattern(name:string, time?:string, tempo?:string):Promise<Meter | null> {
  const meter=parseMeter(time,tempo);
  const { dialog: box, show: showForm } = formDialog('ask');
  box.className='dlg'; box.id='clickSettings'; box.setAttribute('aria-labelledby','clickTitle');
  box.innerHTML=`<form method="dialog">
    <h2 id="clickTitle">Klik instellen</h2>
    <p class="small"><b>${esc(name)}</b><br>${esc(tempo || 'Geen vast tempo')} · Het liedtempo en settempo blijven gelijk.</p>
    <label class="dlgf"><span>Maatsoort</span><input id="clickTime" required maxlength="8" value="${meter.beats}/${meter.unit}"></label>
    <label class="dlgf"><span>Accenten</span><input id="clickGroups" maxlength="64" value="${meter.groups?.join('+') ?? ''}" aria-describedby="clickHelp"></label>
    <p class="small" id="clickHelp">Elke groep begint met een accent. Schrijf bijvoorbeeld 3+2+2 voor 7/8 of laat leeg voor de standaardindeling.</p>
    <label class="dlgf"><span>Onderverdeling</span><select id="clickDiv"><option value="1">Alleen de tel</option><option value="2">Twee per tel (achtsten in 4/4)</option><option value="3">Triolen</option></select></label>
    <p class="small">De band krijgt een nieuwe versie van het liedje.</p>
    <div class="dlga"><button type="button">Annuleren</button><button class="pri">Bewaren voor de band</button></div>
  </form>`;
  document.body.append(box);
  const signature=box.querySelector<HTMLInputElement>('#clickTime')!, groups=box.querySelector<HTMLInputElement>('#clickGroups')!;
  const div=box.querySelector<HTMLSelectElement>('#clickDiv')!;
  div.value=String(meter.subdivision ?? 1);
  function validate():Meter | null {
    const m=/^\s*\d{1,2}\s*(?:\/\s*\d{1,2})?\s*$/.test(signature.value) ? readMeter(signature.value) : null;
    signature.setCustomValidity(m ? '' : 'Kies een maat met 1 tot 16 tellen, bijvoorbeeld 4/4 of 6/8.');
    groups.placeholder=m ? accentGroups(m).join('+') : '';
    const pattern=m && parseGroups(groups.value,m.beats);
    groups.setCustomValidity(m && groups.value.trim() && !pattern ? `De groepen moeten samen ${m.beats} tellen zijn.` : '');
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
