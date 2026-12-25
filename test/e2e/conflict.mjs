// Two independent musicians edit the same revision. Exercise every resolution
// with actual saves and verify both the new head and the local rescue copy.
import { chooseEditorItem } from './editor-ui.mjs';
import { page, check, finish, sleep } from './cdp.mjs';
const [base,one,two]=process.argv.slice(2);
const call=(p,method,path,body)=>p.ev(`const r=await fetch('${path}',{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});
  if(!r.ok)throw Error('${method} ${path} '+r.status); return r.json()`);
const key=async(p,key,n,modifiers=0)=>{
  for(const type of ['keyDown','keyUp'])await p.send('Input.dispatchKeyEvent',{type,key,code:key==='z'?'KeyZ':key,windowsVirtualKeyCode:n,modifiers});
};
const edit=async(a,id)=>{
  await a.go('/liedjes/'+id);
  await a.until('return !!pEdit.offsetWidth && document.getElementById("src").value.includes("[Refrein]")');
  if(await a.ev('return !document.getElementById("src").offsetWidth'))await a.click('#pEdit');
  if(!await a.until('return !!document.getElementById("src").offsetWidth && /^Bewaard [0-9]{2}:[0-9]{2}$/.test(edSaved.textContent)'))throw Error('Editor and save time missing at '+id);
};
const saved=(a,id,text)=>a.until(`return !document.getElementById('conflict').open && edSaved.textContent.startsWith('Bewaard ') &&
  (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(text)}`);
const visible=`const el=document.querySelector('#edSaved'),r=el.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1`;
const fits=id=>`const d=document.getElementById('${id}'),b=d.querySelector('.ovBody,form'),r=d.getBoundingClientRect();return d.open&&d.dataset.overlay==='panel'&&r.left>=-1&&r.right<=innerWidth+1&&b.scrollWidth<=b.clientWidth+1`;
try{
  const a=await page(base),b=await page(base);
  await a.join(one,'Anna');await b.join(two,'Pim');
  const chart='Title: In de verte\nKey: C\nTempo: 82\n\n[Refrein]\nC    F\nZie de kust\n';
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    const doc=await call(a,'POST','/api/songs',{body:chart});
    await edit(a,doc.id);
    await a.click('#sFacts [data-fact=gegevens]');
    check(await a.until(fits('edData')),'Gegevens fits at '+w);
    await a.type('#edData [name=key]','D');
    await a.type('#edData [name=artist]','De Bogen');
    await a.type('#edData [name=url]','https://example.org/oefenen');
    await a.type('#edData [name=label]','Oefenversie');
    await a.click('#edData .pri');
    check(await a.until(`const t=document.getElementById('src');return t.value.includes('Key: D') && t.value.includes('Artist: De Bogen') &&
      t.value.includes('Link: https://example.org/oefenen · Oefenversie') && t.value.includes('C    F')`),'Gegevens changes only header fields at '+w);
    await a.ev('document.getElementById("src").focus()');
    // M59: the focused editor shows the focus ring, inside its edge.
    const ring=await a.ev('const c=getComputedStyle(document.getElementById("src"));return {style:c.outlineStyle,width:parseFloat(c.outlineWidth),offset:parseFloat(c.outlineOffset)}');
    check(ring.style!=='none'&&ring.width>=2&&ring.offset<=-ring.width+0.5,'M59: the focused song text shows its focus ring inside the editor at '+w,ring);
    await key(a,'z',90,2);
    check(await a.until(`return document.getElementById('src').value===${JSON.stringify(chart)}`),'one undo restores original song at '+w);
    await a.click('#edSaved');
    check(await a.until(`return !insp.hidden && !!document.querySelector('#inspB [data-va=history]')`),'save chip opens history at '+w);
    await a.click('#inspX');
    if(w===390){
      await a.click('#edMore');
      await chooseEditorItem(a,'Hulp');
    }else await a.click('#edHelp');
    check(await a.until(fits('edGuide'))&&await a.ev('return document.querySelectorAll("#edGuide h3").length===7'),'structured writing help at '+w);
    check(await a.ev(`const d=document.getElementById('edGuide'),sample=d.querySelector('[data-writing-example]')?.textContent||'';
      return ['[Refrein]','> Zacht beginnen','| C','| G','e|--0--3--|'].every(s=>sample.includes(s))&&d.textContent.includes('Akkoorden meeschuiven met tekst')`),'the guide illustrates notation and names the actual chord movement control at '+w);
    await key(a,'Escape',27);
    await a.until("return !document.querySelector('#edGuide[open]')");
    for(const [choice,needle,expected] of [['Sectie','[Refrein]','[Intro]\n\n[Refrein]'],['Aanwijzing','Zie de kust','> \nC    F\nZie de kust']]){
      await a.ev(`const t=document.getElementById('src');t.focus();const i=t.value.indexOf('${needle}');t.setSelectionRange(i,i)`);
      await a.click(w===1440 && choice==='Aanwijzing'?'#edNote':'#edAdd');
      if(w===390)await chooseEditorItem(a,choice);
      if(choice==='Sectie')await chooseEditorItem(a,'Intro');
      if(choice==='Aanwijzing')await chooseEditorItem(a,'De hele band'); // M46: Aanwijzing asks for whom
      check(await a.until(`const t=document.getElementById('src');return document.activeElement===t && t.value.includes(${JSON.stringify(expected)})`),
        choice+' is inserted at the lyric pair or section with typing focus at '+w);
      await key(a,'z',90,2);
      check(await a.until(`return document.getElementById('src').value===${JSON.stringify(chart)}`),choice+' is a single undo at '+w);
    }
    for(const [word,target] of [['Title:', '[data-a=field]'],['C    F','[data-a=pick]'],['[Refrein]','#secBar button']]){
      await a.ev(`const t=document.getElementById('src');t.focus();const i=t.value.indexOf('${word}');t.setSelectionRange(i,i)`);
      await key(a,'Tab',9);
      check(await a.until(`return document.activeElement.matches('${target}')`),'Tab reaches '+word+' at '+w);
      await key(a,'Escape',27);
      check(await a.until('return document.activeElement.id==="src"'),'Escape returns to the editor at '+w);
    }
    for(const choice of ['mine','theirs','merge']){
      const original=chart.replace('In de verte','Aan de kust '+w+' '+choice);
      const song=await call(a,'POST','/api/songs',{body:original}), path='/api/songs/'+song.id;
      const mine=original.replace('Tempo: 82','Tempo: 94'),theirs=original.replace('Key: C','Key: G');
      await edit(a,song.id);
      await a.ev('document.getElementById("src").focus()');
      await a.type('#src',mine);
      check(await a.ev('return edSaved.textContent==="Bewaren…"')&&await a.ev(visible),'save state visible while typing at '+w);
      const newer=await call(b,'PUT',path,{body:theirs,base:song.rev});
      check(await a.until(fits('conflict')),'conflict panel fits '+choice+' '+w);
      check(await a.ev(`const d=document.getElementById('conflict'),h=document.getElementById(d.getAttribute('aria-labelledby')||'');return !!h&&d.contains(h)&&h.textContent.trim()==='Conflict'`),'M59: the conflict dialog is named by its heading at '+w);
      check(await a.ev(`return /Pim bewaarde om \\d\\d:\\d\\d/.test(conflictT.textContent)&&edSaved.textContent==='Conflict'&&!!document.querySelector('#confDiff .hdiff .dl')`),'name, time and changes at '+w);
      if(choice==='mine'){
        await key(a,'Escape',27);
        check(await a.until('return !document.getElementById("conflict").open && edSaved.textContent==="Conflict"'),'dismissing does not discard the conflict');
        await a.click('#edSaved');await a.click('#cMine');
      }else if(choice==='theirs'){
        await a.click('#cTheirs');
        check(await a.ev(`return JSON.parse(localStorage.getItem('akkoord.songs.v1')||'[]').some(s=>s.body===${JSON.stringify(mine)})`),'taking their revision preserves the device copy at '+w);
      }else{
        await a.click('#cMerge');
        check(await a.ev('return document.querySelector("#confLines [data-save-lines]").disabled && document.querySelectorAll("#confLines fieldset").length===2'),'merge requires a choice for each difference');
        await a.click('#confLines fieldset:first-child [value=theirs]');
        check(await a.ev('return document.querySelector("#confLines [data-save-lines]").disabled'),'partial merge is blocked');
        await a.click('#confLines fieldset:nth-child(2) [value=mine]');
        if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/conflict-'+w+'.png');
        await a.click('#confLines [data-save-lines]');
      }
      const expected=choice==='mine'?mine:choice==='theirs'?theirs:mine.replace('Key: C','Key: G');
      check(await saved(a,song.id,expected),choice+' resolves to the chosen text at '+w);
      const latest=await call(a,'GET',path);
      check(choice==='theirs'?latest.rev===newer.rev:latest.rev>newer.rev,choice+' respects the remote revision at '+w);
    }
    await sleep(100);
  }
}catch(e){finish(e)}
finish();
