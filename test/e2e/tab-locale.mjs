// The same unlabelled staff belongs to every player, regardless of UI language.
// A two-system paste also exercises the text preview rather than just the grid.
import { readFileSync } from 'node:fs';
import { newTab } from './editor-ui.mjs';

export async function localizedTab(p,lang,check,shot) {
  const cat=JSON.parse(readFileSync(new URL('../../web/i18n/'+lang+'.json',import.meta.url),'utf8'));
  const staff=['e|----|','B|----|','G|----|','D|-4--|','A|----|','E|----|'].join('\n');
  const clip=staff+'\n\n'+staff;
  const paste=sel=>p.ev(`const data=new DataTransfer();data.setData('text/plain',${JSON.stringify(clip)});
    document.querySelector('${sel}').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))`);
  const original=await p.ev("return localStorage.getItem('akkoord.songs.view')");
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:true,tab:'text',prev:true}))");
  await p.size(1440,900);
  const title='Bruglicht '+lang;
  const id=await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({body:'Title: ${title}\\n\\n[Riff]\\n'})});return (await r.json()).id`);
  await p.go('/liedjes/'+id);
  await p.until(`return src.offsetWidth&&src.value.includes('${title}')`);
  await p.ev('src.focus();src.setSelectionRange(src.value.length,src.value.length)');
  await newTab(p);
  // insertTab waits for the song's parts (partsReady) before the editor opens.
  await p.until(`return !!document.querySelector('#tabEdit .tgmh [data-a=menu]')`, 6000);
  await p.click('#tabEdit .tgmh [data-a=menu]');
  const menu=await p.ev(`return [tabEdit.querySelector('.tgops').innerText,tabEdit.querySelector('.tgx').ariaLabel,tabEdit.querySelector('[data-a=menu]').ariaLabel].join(' ')`);
  check(lang==='nl'?menu.includes('Maat ervoor'):!/Maat ervoor|maat \d|plek \d|aanpassen|Kopie erna/.test(menu),lang+': measure menu and cell names use the interface language',menu);
  await shot(p,lang+'-tab-menu-1440');
  await p.ev("tgPart.value='';tgPart.dispatchEvent(new Event('change',{bubbles:true}))");
  await paste('#tabEdit .tgx.on');
  check(await p.until(`return tgPart.selectedOptions[0].textContent===${JSON.stringify(cat['tabsheet.everyone'])} && !tabEdit.querySelector('[data-a=ok]').disabled`),
    lang+': the selected audience survives pasting two systems');
  await p.click('#tabEdit [data-a=ok]');
  const unlabelled=text=>text.includes(clip)&&!text.split('\n').some(line=>/^[^|:]+:$/.test(line));
  const card=await p.ev('return src.value');
  check(unlabelled(card),lang+': the tab card writes two systems without a translated part label',card);
  await p.ev('src.focus();src.setSelectionRange(src.value.length,src.value.length)');
  await paste('#src');
  const offer=await p.ev("return cpOffer.querySelector('strong')?.textContent");
  check(lang==='nl'?offer.includes('herkend'):!/herkend|snaren|maten|tekst ertussen/.test(offer),lang+': paste preview uses the interface language',offer);
  await p.click('#cpOffer [data-cp=all]');
  const after=await p.ev('return src.value');
  check(unlabelled(after)&&after.split('D|-4--|').length===5,lang+': For everyone also keeps a direct paste unlabelled',after);
  check(await p.until(`return (await(await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(after)}`,8000),lang+': the unlabelled notation is saved intact');
  check(await p.until(`return edSaved.textContent.startsWith(${JSON.stringify(cat['sheetUI.saved']+' ')})`,1200),lang+': the song save chip uses the interface language',await p.text('#edSaved'));
  await shot(p,lang+'-tab-saved-1440');
  await p.ev(`const prior=${JSON.stringify(original)};if(prior===null)localStorage.removeItem('akkoord.songs.view');else localStorage.setItem('akkoord.songs.view',prior)`);
}
