import {coverLookup} from './cover-fixture.mjs';
import { songAction, sources } from './song-actions.mjs';
import { listenShots } from './listenshots.mjs';
// An import must remain a draft until the user applies it.
import { readFileSync } from 'node:fs';
import { zip } from '../../web/src/app/zip.ts';
import { page, check, finish } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const chart = 'Title: Fietspad\nArtist: Voorbeeld\nOrder: Intro, Couplet, Refrein, Couplet, Refrein, Solo\n[Intro]\nG\n[Couplet]\nG B\n[Refrein]\nC Cm\n[Solo]\nC\ne|--0-3--|';
const lrc = '[ti:Fietspad]\n[ar:Voorbeeld]\n[00:04.10][00:14.10]Rood licht\n[00:08.00]Mijn eigen wiel\n[00:18.00]Rond de rotonde';
try {
  const a = await page(base);
  // Tekst importeren → the words' card → Bestand, audio of hele tekst: the whole importer on an existing song.
  const toImporter = async () => { await songAction(a,'lyrics'); await a.until(`return !!document.querySelector('#fillPane [data-importer]')`); await a.click('#fillPane [data-importer]'); await a.until(`return !!document.querySelector('#songImport')`) };
  await a.go('/liedjes');
  check(await a.ev(`return document.querySelector('#sLookup').hidden`),'lookup: signed out stays local');
  // Song create: one + Liedje button; its menu says what each way in does.
  const rows = `return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(b=>b.querySelector('.mi-l').firstChild.textContent+'|'+(b.querySelector('.small')?.textContent||'')+'|'+!!b.querySelector('.mi-i svg'))`;
  const key = async k => { for (const type of ['keyDown','keyUp']) await a.send('Input.dispatchKeyEvent',{type,key:k,code:k,...(k==='Enter'&&type==='keyDown'?{text:'\r'}:{}),windowsVirtualKeyCode:{Enter:13,ArrowDown:40,Escape:27}[k]}) };
  check(await a.ev(`const c=document.querySelector('.song-create');return [...c.querySelectorAll('button')].filter(b=>!b.closest('[hidden]')).map(b=>b.id).join()==='sAdd' && document.getElementById('sAdd').getAttribute('aria-label')==='Liedje toevoegen'`),'song create: one + Liedje button at the top of the list');
  await a.click('#sAdd');
  check((await a.ev(rows)).map(r=>r.split('|')[0]).join()==='Voorstellen aan de band,Leeg liedblad,Plakken of bestand','song create: signed out offers no lookup and no bulk (a lid may propose, K38)', await a.ev(rows));
  await key('Escape');
  await a.join(invite,'Test');
  await a.go('/liedjes');
  await a.ev(`document.getElementById('sAdd').focus()`); await key('Enter');
  const four = await a.until(`const r=(()=>{${rows}})();return r.length===5&&r`);
  check(four && four.map(r=>r.split('|')[0]).join()==='Voorstellen aan de band,Opzoeken,Leeg liedblad,Plakken of bestand,Hele map of zip' && four.every(r=>r.split('|')[1].length>10 && r.endsWith('|true')),'song create: one + Liedje button opens five options with hints (Voorstellen first, K38)', four);
  check(await a.ev(`return document.getElementById('sAdd').getAttribute('aria-expanded')==='true' && document.activeElement?.textContent.startsWith('Voorstellen aan de band')`),'song create: the keyboard opens the menu on the first option');
  await key('ArrowDown'); await key('ArrowDown'); await key('ArrowDown');
  check(await a.ev(`return document.activeElement?.textContent.startsWith('Plakken of bestand')`),'song create: arrows move through the options');
  await key('Enter');
  check(await a.until(`return document.querySelector('#songImport')?.open && !document.querySelector('.pop.ctx') && !document.getElementById('imRaw').closest('[hidden]')`),'song create: Plakken of bestand opens the importer (Enter)');
  await a.type('#imRaw', chart);
  await a.click('#imShow');
  check(await a.ev(`return (await (await fetch('/api/songs')).json()).length===0`),'import: preview does not save');
  await a.click('#imSave');
  const id = await a.until(`return !document.querySelector('#songImport') && +location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').split('/')[2]`);
  check(!!id,'import: creates song');
  // The actual provider never sees the test, even when running online.
  await a.ev(`const orig=window.fetch; window.calls=[];
    window.other={artist:'De Fietsers',title:'Fietspad',id:'cover',centiseconds:2000,changes:'0:E 500:D 1000:G',match:false};
    window.exact={...other,artist:'Voorbeeld',id:'test',changes:'0:C 500:F 1000:G',match:true};
    window.catalog={available:true,charts:[other]};
    window.fetch=async (url,options)=>{
      if(url==='/api/song-lookup')return Response.json({results:[]});
      if(String(url).endsWith('/chord-search')) return catalog ? Response.json(catalog) : new Response(null,{status:503});
      if(!String(url).startsWith('https://lrclib.net/')) return orig(url,options);
      window.calls.push({url,credentials:options.credentials,cache:options.cache,ref:options.referrerPolicy});
      if(url.includes('track_name=Limit')) return new Response(null,{status:429,headers:{'Retry-After':'60'}});
      const match={id:25,trackName:'Fietspad',artistName:'Voorbeeld',albumName:'<img src=bad>',duration:20,hasSyncedLyrics:true};
      if(url.endsWith('/get/25')) return Response.json({...match,syncedLyrics:${JSON.stringify(lrc)}});
      return Response.json([match,{...match,id:26,instrumental:true}]);
    }`);
  // Tekst importeren on an existing song (A11): the editor's Aanvullen proposal with the words' card first,
  // filtered to Tekst; the whole importer is one tap from that card.
  await songAction(a,'lyrics');
  check(await a.until(`return document.querySelector('#fillPane .fsrc')?.dataset.card==='lyrics' && document.querySelector('#fillPane [data-ff=lyrics]')?.getAttribute('aria-pressed')==='true' && !document.querySelector('#songImport')`), 'Tekst importeren opens the proposal with Tekst erbij first, filtered to Tekst');
  check(await a.ev(`return !calls.length && document.querySelector('#fillPane [data-card=lyrics] .fsrch').textContent.includes('Nog zonder tekst')`), 'the card opens without a request and names the sections without words');
  await a.click('#fillPane [data-importer]');
  check(await a.until(`return !!document.querySelector('#songImport') && !document.getElementById('fillPane')`), 'Bestand, audio of hele tekst opens the importer and leaves the proposal');
  await a.click('#imTabs [data-tab=Lookup]');
  check(await a.ev(`return imTitle.textContent==='Waar vandaan' && imTask.textContent==='Tekst of akkoorden zoeken'`), 'the importer on a song is titled Tekst of akkoorden zoeken, not Liedje aanvullen');
  check(await a.ev(`return !document.querySelector('#imLookup').hidden && document.querySelector('#imLookup [name=title]').value==='Fietspad' && !calls.length`),'lookup: prefilled, no automatic requests');
  await a.click('#imFind');
  check(await a.until(`return document.querySelectorAll('#imHits button').length===2 && !document.querySelector('#imHits button:last-child').disabled && !document.querySelector('#imHits img')`),'lookup: safe results, instrumental available');
  check(await a.ev(`return document.querySelector('#imHits button').textContent.includes('Titel en artiest gelijk')`),'lookup explains rank in the result itself');
  check(await a.until(`return document.querySelector('#imChordHits').textContent.includes('Geen schema van deze artiest')`),'lookup: cover-only results explain the mismatch');
  await a.click('#imHits button:last-child');
  check(await a.until(`const t=document.querySelector('#imBody').value;return t.includes('[Spel]') && t.includes('Duration: 0:20') && !t.includes('[Zang') && document.querySelector('#imMode').value==='new' && !document.querySelector('#imExtra').hidden && calls.length===1`),'instrumental: recording metadata without a lyric request');
  check(await a.ev(`return !document.getElementById('imLoop').open && document.querySelector('#imCollection option')!=null`),'no chart offers saved collections for an instrumental');
  await a.click('#imLoop summary');
  await a.click('#imUseVerse');
  await a.click('#imLoopApply');
  check(await a.ev(`return document.getElementById('imMode').value==='loop' && document.getElementById('imChanges').textContent.includes('Volgorde') && document.getElementById('imBody').value.includes(document.getElementById('imVerse').value.split(' ')[0])`),'collection progression creates an editable preview with section order');
  await a.type('#imMode','duration');
  check(await a.ev(`const t=document.querySelector('#imBody');return t.readOnly && t.value==='Duration: 0:20\\n'+${JSON.stringify(chart)}`),'instrumental: existing chart and tab preserved in duration preview');
  await a.click('#imBack');
  await a.size(375,750);
  check(await a.ev(`const d=document.querySelector('#songImport');return d.scrollWidth<=d.clientWidth+1`),'lookup: mobile width');
  await a.click('#imHits button');
  check(await a.until(`return document.querySelector('#imBody')?.value.includes('Rood licht') && document.querySelector('#imMode').value==='merge'`),'lookup: recording opens in the merge preview');
  check(await a.ev(`return calls.length===2 && calls[0].url==='https://lrclib.net/api/v2/search?track_name=Fietspad&artist_name=Voorbeeld' && calls[1].url==='https://lrclib.net/api/get/25' && calls.every(c=>c.credentials==='omit'&&c.ref==='no-referrer'&&c.cache==='no-store')`),'lookup: minimal requests without credentials or referrer');
  check(await a.ev(`return !document.querySelector('#imMode [data-scheme]')`),'lookup: no automatic pairing with a different artist');
  await a.click('#imCheck summary');
  await a.click('#imCheck button');
  check(await a.ev(`const t=document.querySelector('#imBody');return document.activeElement===t && t.value.slice(t.selectionStart,t.selectionEnd)==='B' && document.querySelector('#imTools').open`),'import: estimated chord jumps to the editable symbol');
  await a.click('#imTools summary');
  await a.type('#imMode','new');
  await a.ev(`window.pickAudio=(sel,loop=false,tempo=false)=>{
    const n=(tempo?30:20)*8192, data=new DataView(new ArrayBuffer(44+n*2));
    const label=(i,s)=>[...s].forEach((c,j)=>data.setUint8(i+j,c.charCodeAt(0)));
    label(0,'RIFF');data.setUint32(4,36+n*2,true);label(8,'WAVEfmt ');
    data.setUint32(16,16,true);data.setUint16(20,1,true);data.setUint16(22,1,true);
    data.setUint32(24,8192,true);data.setUint32(28,16384,true);data.setUint16(32,2,true);data.setUint16(34,16,true);
    label(36,'data');data.setUint32(40,n*2,true);
    const song=[[220,261.63,329.63],[196,247,293.66],[164.81,196,247],[174.61,220,261.63]];
    for(let i=0;i<n;i++) data.setInt16(44+2*i,song[loop?Math.floor(i/16384)%4:0].reduce((x,f)=>x+(tempo?1475:6000)*Math.sin(2*Math.PI*f*i/8192),0),true);
    if(tempo) for(let t=.11;t<30;t+=60/(t<15?90:120)) {
      const i=Math.round(t*8192);
      for(let j=i;j<Math.min(n,i+92);j++) data.setInt16(44+2*j,29491,true);
    }
    const dt=new DataTransfer();dt.items.add(new File([data.buffer],'Fietspad.wav',{type:'audio/wav'}));
    const field=document.querySelector(sel);field.files=dt.files;field.dispatchEvent(new Event('change'));
  };pickAudio('#imMatch')`);
  check(await a.until(`const t=document.querySelector('#imBody').value;return document.querySelector('#imMode').value==='audio' && t.includes('Am') && t.includes('Rood licht') && calls.length===2`),'audio: timed recording plus local chords, no extra lookups');
  await a.click('#imBack');
  await a.click('#imNoLyrics');
  check(await a.ev(`return !document.querySelector('#imExtra').hidden && calls.length===2`),'instrumental: starting from a typed title needs no lookup');
  await a.ev(`pickAudio('#imMatch',true)`);
  check(await a.until(`const t=document.querySelector('#imBody').value;return document.querySelector('#imMode').value==='audio' && t.includes('Artist: Voorbeeld') && t.includes('[Schema A 2 @') && !t.includes('Line times:') && calls.length===2`),'instrumental: local audio builds a chord sheet without vocals');
  await a.click('#imClose');
  await a.until(`return !document.querySelector('#songImport')`);
  await a.click('#sImport'); await a.click('[data-tab=Audio]');
  await a.ev(`pickAudio('#imRecording')`);
  check(await a.until(`return document.querySelector('#imBody').value.includes('Am') && document.querySelector('#imMode').value==='new'`),'audio: independent chord-only preview');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  await a.click('#sImport');await a.click('[data-tab=Audio]');
  await a.ev(`pickAudio('#imRecording',true)`);
  check(await a.until(`return document.querySelector('#imBody').value.includes('[Schema A 2 @') && document.querySelectorAll('#imWeak details button').length>=2`),'audio: named repeats and playable occurrences');
  await a.click('#imWeak summary');await a.click('#imWeak button:nth-child(2)');
  check(await a.until(`return document.querySelector('#imPlayer ak-preview[data-current]') && document.querySelector('#recAudio').currentTime>=7.5 && calls.length===2`),'audio: jump to second progression locally');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  await a.click('#sImport');await a.click('[data-tab=Audio]');
  await a.ev(`pickAudio('#imRecording',false,true)`);
  check(await a.until(`return document.querySelector('#imBody').value.includes('Tempo map: 0:00=90 0:15=120') && document.querySelector('#imWeak').textContent.includes('120 BPM')`),'audio: changing tempo shows both local grids');
  await a.click('#imWeak summary');await a.click('#imWeak button:nth-child(2)');
  check(await a.until(`return document.querySelector('#imPlayer ak-preview[data-current]') && document.querySelector('#recAudio').currentTime>=15 && calls.length===2`),'audio: listen from the tempo change');
  await listenShots(a,'import','#imPlayer');
  check(await a.ev(`return document.querySelector('#recAudio').src.startsWith('blob:')&&!document.querySelector('#songImport audio')`),'preview uses shared player with local file');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  check(await a.ev(`return !document.querySelector('#recAudio').hasAttribute('src')`),'closing import releases local file');
  await a.click('#sAdd'); await a.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Opzoeken')).click()`);
  check(await a.until(`return document.querySelector('#songImport')?.open && !document.querySelector('#imLookup').hidden`),'song create: Opzoeken opens the lookup');
  await a.type('#imLookup [name=title]','Fietspad');
  await a.type('#imLookup [name=artist]','Voorbeeld');
  const search = async (fixture,message) => {
    await a.ev('window.catalog='+fixture);
    await a.click('#imChordFind');
    check(await a.until(`return document.querySelector('#imChordHits').textContent.includes(${JSON.stringify(message)})`),'local catalog: '+message);
  };
  await search('null','Controleer je verbinding');
  await search('{available:false,charts:null}','geen akkoordencatalogus');
  await search('{available:true,charts:[]}','Geen akkoorden in de open datasets voor dit nummer.');
  await a.click('#imNoLyrics');
  check(await a.ev(`const t=document.querySelector('#imBody').value;return calls.length===2 && document.querySelector('#imLoop').open && t.includes('Title: Fietspad') && t.includes('Artist: Voorbeeld')`),'local catalog: a miss opens progression entry with the search metadata');
  await a.click('#imBack');
  await search('{available:true,charts:[other,exact]}','Artiest en titel komen overeen');
  check(await a.ev(`const p=document.querySelector('#imChordHits');return p.querySelector('button').textContent.includes('Voorbeeld') && !p.querySelector('details').open && p.querySelector('details button').textContent.includes('De Fietsers')`),'local catalog: exact artist first, other artists collapsed');
  await a.click('#imChordHits summary');
  const inspect=async name=>{
    for (const [w,h] of [[1440,900],[390,844]]) {
      await a.size(w,h);
      check(await a.ev(`const d=document.querySelector('#songImport'),x=document.querySelector('#imClose').getBoundingClientRect();return d.scrollWidth<=d.clientWidth+1 && x.top>=0 && x.bottom<innerHeight`),'catalog '+name+' fits '+w);
      if (process.env.SHOTS) await a.shot(process.env.SHOTS+'/catalog-'+name+'-'+w+'.png');
    }
  };
  await inspect('search');
  await a.click('#imChordHits details button');
  check(await a.ev(`const t=document.querySelector('#imBody');return !t.readOnly && t.value.includes('Chord source:') && document.querySelector('#imHint').textContent.includes('Andere artiest') && document.querySelector('#imChartInfo').textContent.includes('De Fietsers · Fietspad · 0:20 → Band Importband') && calls.length===2`),'local catalog: explicit cover opens an editable credited preview without fetching lyrics');
  await inspect('cover');
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    check(await a.ev(`const left=document.querySelector('.imTextReview').getBoundingClientRect(),right=document.querySelector('.imOptions').getBoundingClientRect();
      return imTitle.textContent==='Controleren' && !imLoop.open && !imExtra.querySelector('details').open && !imTools.open &&
        songImport.dataset.overlay==='page' && (${w}>900 ? left.right<right.left : left.bottom<right.top) &&
        songImport.querySelector('.ovBody').scrollWidth<=songImport.querySelector('.ovBody').clientWidth+1`),'review text and folded options fit at '+w);
  }
  const edited=(await a.ev('return imBody.value'))+'\n> Rustig einde';
  await a.type('#imBody',edited);
  await a.click('#imClose');
  const prompt='dialog[open][data-overlay=ask]';
  check(await a.until(`return document.querySelector('${prompt} h2')?.textContent==='Weggooien?'`),'a changed preview cannot be closed accidentally');
  await a.click(prompt+' .dlga button[type=button]');
  check(await a.until(`return imBody.value===${JSON.stringify(edited)}&&!document.querySelector('${prompt}')`),'return to the exact draft');
  for(const type of ['keyDown','keyUp'])await a.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  check(await a.until(`return document.querySelector('${prompt} h2')?.textContent==='Weggooien?'`),'Escape protects the edited draft too');
  await a.click(prompt+' .dlga button[type=button]');
  await a.until(`return !document.querySelector('${prompt}')`);
  await a.click('#imBack');
  await a.until(`return !!document.querySelector('${prompt} .pri')`);
  await a.click(prompt+' .pri');
  await a.until('return imReview.hidden');
  check(await a.ev(`return document.querySelector('#imLookup [name=artist]').value==='Voorbeeld' && document.querySelector('#imLookup [name=title]').value==='Fietspad'`),'local catalog: back restores original search');
  await a.ev(`window.catalog={available:true,charts:[{...exact,centiseconds:14000},other]}`);
  await a.click('#imFind');
  await a.until(`return document.querySelector('#imHits button:last-child')`);
  await a.click('#imHits button:last-child');
  check(await a.until(`const m=document.querySelector('#imMode');return m.value==='new' && m.querySelectorAll('[data-scheme]').length===1 && m.querySelector('[data-scheme]').textContent.includes('Afwijkende duur')`),'local catalog: instrumental with mismatched duration offers explicit override only');
  await a.type('#imMode','chart0');
  check(await a.ev(`return document.querySelector('#imHint').textContent.includes('duur wijkt sterk af') && calls.length===3`),'local catalog: duration warning stays visible without a lyric request');
  await a.click('#imBack');
  await a.type('#imLookup [name=title]','Limit');
  await a.type('#imLookup [name=artist]','Voorbeeld');
  await a.click('#imFind');
  check(await a.until(`return document.querySelector('#imLookup [role=status]').textContent.includes('60 s')`),'lookup: rate limit displayed');
  await a.click('#imFind');
  check(await a.until(`return document.querySelector('#imLookup [role=status]').textContent.startsWith('Probeer') && calls.length===4`),'lookup: honours retry delay');
  await a.click('[data-tab=Text]');
  check(await a.ev(`return !!document.querySelector('#imRaw').offsetWidth`),'lookup: local import still available');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  await a.size(1280,900);
  await toImporter();
  await a.type('#imRaw',lrc); await a.click('#imShow');
  const value = await a.ev(`return document.querySelector('#imBody').value`);
  check(value.includes('[Couplet 2 @0:14.1]') && value.includes('e|--0-3--|') && value.includes('G    B\nRood licht'),'import: matches repeated sections and keeps tabs');
  await a.click('#imClose');
  check(await a.ev(`return (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(chart)}`),'import: cancel leaves song untouched');
  await a.until(`return !document.querySelector('#songImport')`);
  const copy = JSON.stringify({trackName:'Fietspad',artistName:'Voorbeeld',syncedLyrics:lrc});
  await a.ev(`const dt=new DataTransfer();dt.setData('text/plain',${JSON.stringify(copy)});document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))`);
  check(await a.until(`return document.querySelector('#imMode')?.value==='merge' && document.querySelector('#imBody').value.includes('Rood licht')`),'import: paste copied recording from reading view');
  await a.click('#imClose');
  await a.until(`return !document.querySelector('#songImport')`);
  await a.ev(`const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(lrc)}],'Fietspad.lrc'));document.querySelector('.song').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}))`);
  check(await a.until(`return document.querySelector('#imBody')?.value.includes('Rood licht')`),'import: drop onto open song');
  await a.click('#imSave');
  check(await a.until(`return !document.querySelector('#songImport') && document.querySelector('#src').value.includes('Rood licht')`),'import: updates existing song');
  check(await a.ev(`return (await (await fetch('/api/songs')).json()).length===1 && (await (await fetch('/api/songs/${id}/revisions')).json()).length===2`),'import: saved as revision without duplicate');
  await a.ev(`const dt=new DataTransfer();dt.setData('text/plain',${JSON.stringify(lrc)});document.querySelector('#src').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,cancelable:true}))`);
  check(await a.until(`return document.querySelector('#imMode')?.value==='new' && document.querySelector('#imHint').textContent.includes('al tekst')`),'import: protects existing lyrics on paste');
  await a.type('#imMode','merge');
  check(await a.ev(`return !document.querySelector('#imLayout').hidden && document.querySelectorAll('.imParts>div').length===4`),'import: opt-in replace with section controls');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  await toImporter();
  await a.click('#imReflow');
  check(await a.ev(`return document.querySelector('#imLayout details').open && document.querySelector('#imBody').value.includes('Rood licht')`),'import: reflow saved lyrics locally');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  await toImporter();
  await a.type('#imRaw',Array.from({length:12},(_,i)=>'Regel '+(i+1)).join('\n'));
  await a.click('#imShow');await a.type('#imMode','merge');
  await a.click('#imLayout summary');
  const first=await a.ev(`return document.querySelector('#imBody').value`);
  await a.click('.imParts>div:nth-child(2) button:last-child');
  check(await a.ev(`return document.querySelector('#imBody').value!==${JSON.stringify(first)} && document.querySelector('.imParts').textContent.includes('Handmatig')`),'import: adjust a boundary');
  await a.ev(`const ta=document.querySelector('#imBody');ta.value+='\\n> eigen wijziging';ta.dispatchEvent(new Event('input',{bubbles:true}))`);
  await a.click('.imParts>div:nth-child(2) button:nth-child(2)');
  check(await a.ev(`return document.querySelector('#imBody').value.includes('eigen wijziging')`),'import: manual edits survive reflow');
  await a.click('#imClose');
  check(await a.until(`return !!document.querySelector('${prompt} .pri')`),'manually reflowed text is protected');
  await a.click(prompt+' .pri');await a.until(`return !document.querySelector('#songImport')`);
  await toImporter();
  await a.type('#imRaw',lrc.replace('00:04.10','00:04.40'));await a.click('#imShow');
  await a.type('#imMode','timing');
  check(await a.ev(`const t=document.querySelector('#imTimes');return !!t.offsetHeight && t.children.length===8 && t.children[0].textContent==='0:04.4' && t.children[1].textContent==='Rood licht' && document.querySelector('#imBody').hidden`),'import: shows each new time beside the saved words');
  const timed=value.replace('Line times: 4.1 ','Line times: 4.4 ');
  check(timed!==value && await a.ev(`const ta=document.querySelector('#imBody');return ta.readOnly && ta.value===${JSON.stringify(timed)} && document.querySelector('#imTools').hidden`),'import: timing-only preserves grips and text');
  await a.type('#imMode','merge');
  await a.ev(`const ta=document.querySelector('#imBody');window.initial=ta.value;ta.focus();ta.setSelectionRange(ta.value.indexOf('G    B'),ta.value.indexOf('G    B'));`);
  await a.click('#imTools summary');
  await a.click('[data-edit=right]');await a.click('[data-edit=right]');
  await a.click('#imUndo');
  check(await a.ev(`return document.querySelector('#imBody').value!==window.initial && !document.querySelector('#imUndo').disabled`),'import: multiple nudges have separate undo steps');
  await a.click('#imUndo');
  check(await a.ev(`return document.querySelector('#imBody').value===window.initial`),'import: undo restores original layout');
  await a.type('#imMode','timing');await a.click('#imSave');
  check(await a.until(`return !document.querySelector('#songImport') && document.querySelector('#src').value===${JSON.stringify(timed)}`),'import: applies timing-only as a revision');
  check(await a.ev(`return (await (await fetch('/api/songs')).json()).length===1 && (await (await fetch('/api/songs/${id}/revisions')).json()).length===3 && calls.length===4`),'import: timing-only saves without duplicate or lookup');
  await toImporter();
  await a.type('#imRaw',lrc.replace('Rood licht','<00:04.10>Rood <00:05.10>licht'));await a.click('#imShow');
  await a.type('#imMode','timing');await a.click('#imSave');
  check(await a.until(`return !document.querySelector('#songImport') && document.querySelector('#src').value.includes('Word times:')`),'import: saves word timing to a private revision');
  await toImporter();await a.click('#imReflow');
  check(await a.ev(`return document.querySelector('#imStats').textContent.includes('Woordtijden') && calls.length===4`),'import: word timings survive local reflow');
  await a.click('#imClose');await a.until(`return !document.querySelector('#songImport')`);
  await a.size(375,750); await toImporter();
  check(await a.ev(`const d=document.querySelector('#songImport');return d.scrollWidth<=d.clientWidth+1`),'import: fits mobile');
  await a.click('#imClose');
  await a.size(1440,900);
  await a.go('/liedjes');
  await a.click('#sAdd');
  await a.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Hele map of zip')).click()`);
  const fx = n=>readFileSync(new URL('../../testdata/bulk/'+n,import.meta.url),'utf8');
  const bandHelper = await zip([{name:'Songs.csv',data:fx('bandhelper.csv')},{name:'Setlists.tsv',data:fx('setlists.tsv')}]);
  const backup = await zip([{name:'OnSong.sqlite3', data:'synthetic file, deliberately not parsed'},
    {name:'Songs/kade.onsong',data:fx('kade.onsong')},{name:'Sets.json',data:fx('sets.json')},
    {name:'Media/Track.mp3',data:'never shared'},{name:'Contacts.csv',data:'Name,Email\nHidden,email'},
    {name:'Notes.txt',data:'Title: Privé\n\n[Intro]\nLees dit niet'},
    {name:'Sets/Avond.plist',data:'<plist><dict><key>name</key><string>Avond</string><key>songs</key><array><string>Fietspad</string></array></dict></plist>'}]);
  await a.ev(`const save=window.fetch;window.biWrites=[];
    window.fetch=(url,opt)=>{
      if(opt?.method==='POST' && ['/api/songs','/api/setlists'].includes(url))biWrites.push(opt.body);
      return save(url,opt)
    };
    const d=new DataTransfer();d.items.add(new File([new Uint8Array(${JSON.stringify([...bandHelper])})],'BandHelper.zip'));
    d.items.add(new File([new Uint8Array(${JSON.stringify([...backup])})],'OnSong.backup'));
    const f=document.getElementById('biFiles');f.files=d.files;f.dispatchEvent(new Event('change'))`);
  const sets = `return await (await fetch('/api/setlists')).json()`;
  const songs = `return await (await fetch('/api/songs')).json()`;
  check(await a.until(`return document.querySelectorAll('#biSets [data-set-row]').length===3 && document.querySelectorAll('#biList [data-verdict=nieuw]').length===3`),
    'library: review shows sets, spreadsheet and OnSong songs',await a.text('#biProgress'));
  check(await a.ev(`return !!document.querySelector('#biList [data-verdict=dubbel] [data-r=skip].on') && document.querySelector('#biList').textContent.includes('OnSong-database') && !document.querySelector('#biList').textContent.includes('Track.mp3')`),'library: duplicate skipped, unsupported database explained, media ignored');
  check(await a.ev(`return [...document.querySelectorAll('#biList [data-verdict=nieuw]')].some(r=>r.textContent.includes('Notes.txt') && r.querySelector('[data-r=skip].on')) && !document.querySelector('#biList').textContent.includes('Hidden')`), 'library: unrelated CSV is skipped, plain backup notes require explicit consent');
  check((await a.ev(songs)).length===1 && !(await a.ev(sets)).length,'library: preview leaves the band unchanged');
  const toggle = action=>a.ev(`[...document.querySelectorAll('#biList li')].find(r=>r.querySelector('.bi-t').textContent==='Over het water, heen').querySelector('[data-r='+${JSON.stringify(action)}+']').click()`);
  await toggle('skip');
  check(await a.ev(`return document.querySelector('#biSets [data-set-row="0"]').textContent.includes('niet eenduidig') && !document.querySelector('#biSets [data-set-row="0"] [data-r=take]')`),'library: skipping a required song blocks its entire set');
  await toggle('take');
  await a.click('#biSets [data-r=pre]');
  check(await a.ev(`return document.querySelector('.bi-order').textContent.includes('Uit de band')`),'library: links identify existing band songs');
  for (const [w,h] of [[1440,900],[390,844]]) {
    await a.size(w,h);
    check(await a.ev(`const d=document.querySelector('#bulkImport');return [d,...d.querySelectorAll('.bi-list,.bi-row')].every(e=>e.scrollWidth<=e.clientWidth+1)&&d.getBoundingClientRect().right<=innerWidth+1`), 'library: review fits '+w);
    if (process.env.E2E_SHOTS) await a.shot(process.env.E2E_SHOTS+'/library-'+w+'.png');
  }
  await a.click('#biSets [data-set-row="2"] [data-r=skip]');
  await a.click('#biGo');
  check(await a.until(`return /Setlijsten: 2 van 2/.test(document.querySelector('#biProgress').textContent)`),'library: two chosen setlists created',await a.text('#biProgress'));
  check(await a.ev(`return biWrites.length===4&&!/Privé|Hidden|Lees dit niet|Avond|never shared/.test(biWrites.join(''))`),'only the selected songs and setlists are sent');
  const all = await a.ev(songs), saved = await a.ev(sets);
  check(all.length===3 && all.filter(s=>s.title==='Fietspad').length===1,'library: duplicate left intact');
  const get = name=>all.find(s=>s.title===name)?.id;
  const sheet = await a.ev(`return (await (await fetch('/api/songs/${get('Over het water, heen')}')).json()).body`);
  check(sheet.includes('Artist: Studiohaven') && sheet.includes('Tempo: 112') && sheet.includes('Key: D') && sheet.includes('Notes: Tweemaal "zacht"') && sheet.includes('D              G\nZeilen naar de kade'),'library: spreadsheet metadata and chord positions saved');
  const items = name=>saved.find(s=>s.name===name)?.items.map(i=>i.song).join(',');
  check(saved.length===2 && items('Havenfeest')===[get('Over het water, heen'),id,get('Over het water, heen')].join(',') && items('Kadeconcert')===[get('Langs de Kade'),id].join(','),
    'library: both setlists preserve order, repeats and existing references',saved);
  // The provider fixtures are deliberately local. The clicked card
  // identifies a recording, then only checked sources enter the revision.
  await a.go('/liedjes/'+id);
  await a.until(`return document.querySelector('#src').value.includes('Fietspad')`);
  await a.ev(`window.beforeFind=document.querySelector('#src').value;
    window.findCalls=[];const orig=window.fetch;
    window.fetch=async (url,opt)=>{
      const song={artist:'Voorbeeld',title:'Fietspad',album:'Naar de kust',duration:20,source:'MusicBrainz',year:2025};
      if(url==='/api/song-lookup'){
        const data=JSON.parse(opt.body);findCalls.push(data);
        // The pick's other sources come by id; a match on title stays unticked.
        if(data.ids)return Response.json({results:[{...song,source:'Spotify',spotify:'https://open.spotify.com/track/0123456789012345678901',via:'isrc',match:'waarschijnlijk'},{...song,source:'YouTube',youtube:'https://www.youtube.com/watch?v=abcdefghijk',via:'musicbrainz',match:'waarschijnlijk'}]});
        return Response.json({results:[{...song,isrc:'NLAAA2500123'},{...song,title:'Fietspad (live)',duration:103}]});
      }
      if(url==='/api/catalogue/search')return Response.json({results:[],charts:[{source:'Chordonomicon',id:'review',license:'CC BY-NC 4.0',chords:['Am','D','G'],via:'spotify',match:'zeker'}]});
      if(String(url).includes('lrclib.net'))return Response.json([]);
      return orig(url,opt)
    }`);
  const screens=async name=>{
    for(const [w,h] of [[1440,900],[1024,768],[390,844]]){
      await a.size(w,h);
      await a.ev(`document.getElementById('songImport').scrollTop=0;await new Promise(r=>setTimeout(r,140))`);
      check(await a.ev(`const d=document.querySelector('#songImport'),x=document.getElementById('imClose').getBoundingClientRect();
        return d.scrollWidth<=d.clientWidth+1&&x.top>=0&&x.bottom<=innerHeight`),name+' fits '+w);
      if(name==='find-preview')check(await a.ev(`const b=document.getElementById('imSave').getBoundingClientRect();
        return b.height>0 && b.bottom<=innerHeight && document.querySelector('#imBody').hidden &&
          document.querySelector('#imExtra').hidden`),'source-only confirmation stays in view at '+w);
      if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/'+name+'-'+w+'.png');
    }
  };
  await toImporter(); await a.click('#imTabs [data-tab=Lookup]');
  check(await a.ev(`return !findCalls.length && imTitle.textContent==='Waar vandaan' && imTask.textContent==='Tekst of akkoorden zoeken'`),'the lookup never searches on open');
  await a.click('#imFind');
  check(await a.until(`return document.querySelectorAll('#imHits button').length===2 && Object.keys(findCalls[0]).sort().join()==='artist,service,title' && findCalls[0].service==='musicbrainz'`),'one recording search sends only the entered metadata, to MusicBrainz');
  await screens('find-song');
  await a.click('#imHits button');
  check(await a.until(`return document.querySelectorAll('#imChoices input[data-slot]').length===2 && !document.querySelector('#imChoices :checked')&&document.querySelector('#imMode').value==='supplement'&&document.querySelector('#imSave').disabled && Object.keys(findCalls[1]).join()==='ids'`),'only chosen links can be added to the existing sheet; the pick asks by id');
  await a.click('#imChoices input[data-slot=spotify]');
  await screens('find-preview');
  check(await a.ev(`return document.querySelector('#src').value===beforeFind && !document.getElementById('imSave').disabled`),'a link preview does not edit the live sheet');
  await a.click('#imSave');
  check(await a.until(`const s=(await (await fetch('/api/songs/${id}')).json()).body;return s.includes('Link: https://open.spotify.com/track/0123456789012345678901') && !s.includes('abcdefghijk') && s.replace('Link: https://open.spotify.com/track/0123456789012345678901'+String.fromCharCode(10),'')===beforeFind`),'the checked Spotify source is the only change in the revision');
  await a.until(`return !document.querySelector('#songImport')`);
  await a.click('#sLookup');
  await a.type('#imLookup [name=title]','Fietspad');
  await a.type('#imLookup [name=artist]','Voorbeeld');
  await a.click('#imFind');
  await a.until(`return document.querySelector('#imHits button')`);
  await a.click('#imHits button');
  check(await a.until(`const v=document.querySelector('#imBody').value;return v.includes('Chord source: Chordonomicon')&&v.includes('[Schema]'+String.fromCharCode(10)+'Am   D   G')&&!v.includes('Line times:')`),'a Spotify-matched chart becomes chord-only sections, credited, with no invented clock');
  check(await a.ev(`return document.getElementById('imHint').textContent.includes('Zeker, via de Spotify-link')`),'the preview says how the chart was matched');
  await a.click('#imBack');
  // Akkoorden zoeken also asks the server's chord catalogue, by title and artist.
  await a.click('#imChordFind');
  check(await a.until(`return !!document.querySelector('#imChordHits [data-catalogue] button')`),'chord search lists the catalogue charts with their match');
  await a.click('#imChordHits [data-catalogue] button');
  check(await a.until(`const v=document.querySelector('#imBody').value;return document.querySelector('#imMode').value==='catalogue'&&v.includes('Chord source: Chordonomicon · review')`),'a catalogue chart opens the preview before anything is saved');
  await a.click('#imBack');
  await a.ev(`findCalls.length=0`);
  await a.type('#lpUrl','https://open.spotify.com/track/0123456789012345678901?si=discard-me');
  await a.click('#lpSubmit');
  check(await a.until(`return findCalls.length===1 && Object.keys(findCalls[0]).join()==='url' &&
    findCalls[0].url==='https://open.spotify.com/track/0123456789012345678901' &&
    !!document.querySelector('#imHits button')`),'pasted track lookup sends no playlist or share parameters');
  await a.click('#imClose');
  // Song sources (P21 S4–S5). The lookup contract: one service by title, or
  // ids only; never a mix. Rejected requests reach no provider.
  await a.go('/liedjes/'+id);
  const post = body => a.ev(`return (await fetch('/api/song-lookup',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})})).status`);
  const mixes = [{service:'youtube',title:'Fietspad',isrc:'NLAAA2500123'},{ids:{isrc:'NLAAA2500123'},title:'Fietspad'},{ids:{spotify:'kort'}},{ids:{}},{service:'soundcloud',title:'Fietspad'}];
  const codes = []; for (const m of mixes) codes.push(await post(m));
  check(codes.every(c=>c===400),'lookup: a service search or an id lookup never mixes in other fields',codes);
  const status = await a.ev(`return (await fetch('/api/song-lookup')).json()`);
  check(status && 'youtube_remaining' in status && !Object.keys(status).some(k=>/secret|key/.test(k)),'lookup: members see which services are on, never a key',status);
  // Source keys live in the song text, play no part on paper and never leave the band.
  const keys = 'ISRC: NLAAA2500123\nMusicBrainz: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\nLink: https://www.deezer.com/track/3135556 · studio\nLink: https://www.youtube.com/watch?v=abcdefghijk · live\n';
  check(await a.ev(`const s=await (await fetch('/api/songs/${id}')).json();
    return (await fetch('/api/songs/${id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(keys)}+s.body,base:s.rev})})).status`)===200,'sources: keys saved as a normal revision');
  await a.go('/liedjes/'+id);
  await sources(a);
  const chips = await a.until(`const c=[...document.querySelectorAll('#sourceLinks a[data-link]')].map(x=>x.textContent.trim()+'|'+(x.target||'')+'|'+x.hasAttribute('data-inapp'));return c.length>=3&&c`);
  check(chips && chips.includes('Deezer · studio ↗|_blank|false') && chips.some(c=>c.startsWith('YouTube · live')&&c.endsWith('|true')),'sources: a Deezer link is an outbound chip; a label follows the service name',chips);
  check(await a.ev(`const t=document.getElementById('pages').textContent;return !!t.trim() && !/NLAAA|aaaaaaaa|studio|deezer/i.test(t)`),'sources: ISRC, MusicBrainz and labels stay off the sheet');
  if(process.env.E2E_SHOTS){for(const [w,h] of [[1440,900],[390,844]]){await a.size(w,h);await a.shot(process.env.E2E_SHOTS+'/sources-chips-'+w+'.png')}}
  await a.click('#inspX');
  await songAction(a,'scat'); await a.click('#inspB [data-a=scat]');
  const scatPath = await a.until(`return document.getElementById('scatLink')?.getAttribute('href')`);
  const shared = await a.ev(`return (await (await fetch('/api/s/${(scatPath||'').slice(3)}')).json()).body||''`);
  check(/^\/s\//.test(scatPath||'') && shared.includes('Fietspad') && !/NLAAA|aaaaaaaa|deezer|youtube|studio|· live|ISRC|MusicBrainz/i.test(shared),'sources: a share without lyrics carries no ids, links or labels',shared.slice(0,400));
  // One proposal on both widths. Stop at preview on the first pass, then
  // actually save, inspect the revision and continue in both existing tools.
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    await a.go('/liedjes');
    await a.until(`return !!document.querySelector('#sFind:not([hidden])')`);
    await coverLookup(a);
    await a.type('#sFind','Dwaallicht – Zon op de kade');
    check(await a.until(`return !!document.querySelector('[data-find-cover]')&&!coverCalls.length`),'cover '+w+': filtering the band stays private');
    await a.click('[data-find-cover]');
    await a.until(`return document.querySelector('#imHits .imTags')?.textContent.includes('Akkoordvoorstel')`);
    await a.click('#imHits button');
    check(await a.until(`return document.querySelector('#imReview.imCover #imWords:checked') && document.querySelector('#imSheet .imPair b')
      && document.querySelector('#imChoices input[data-slot=youtube]:checked')&&!document.querySelector('#imChoices input[data-slot=spotify]').checked
      && document.querySelector('#imBody').value.includes('De veerpont zwaait terug')`),'cover '+w+': review words, matching chords and selected links together');
    check(await a.ev(`const d=document.querySelector('#songImport'),a=document.querySelector('#imSheet').getBoundingClientRect(),
      b=document.querySelector('#imVocals').getBoundingClientRect();return d.scrollWidth<=d.clientWidth+1&&a.width>0&&b.height>=44&&(${w}<900?a.bottom<=b.top:a.right<=b.left)`),'cover '+w+': the sheet sits above or beside the choices');
    check(await a.ev(`const q=coverCalls.filter(c=>c.path.endsWith('song-lookup')),l=coverCalls.filter(c=>c.path.endsWith('catalogue/search'));
      return q.length===2&&q[0].data.artist==='Dwaallicht'&&q[0].data.title==='Zon op de kade'&&Object.keys(q[1].data).join()==='ids'
        &&l.length===1&&coverCalls.filter(c=>c.path==='/api/v2/search').length===1&&coverCalls.filter(c=>c.path==='/api/get/501').length===1
        &&!JSON.stringify(coverCalls).includes('veerpont zwaait')&&!(await (await fetch('/api/songs')).json()).some(s=>s.title==='Zon op de kade')`),'cover '+w+': one query, ID enrichment only, no early save');
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/cover-preview-'+w+'.png');
    await a.click('#imWords');
    check(await a.ev(`const v=document.querySelector('#imBody').value;return !/veerpont|Line times|Word times/.test(v)&&v.includes('Chord source:')`),'cover '+w+': omit lyrics and timing independently');
    await a.click('#imWords');
    await a.type('#imMode','new');
    check(await a.ev(`const v=document.querySelector('#imBody').value;return v.includes('De veerpont')&&!v.includes('Chord source:')`),'cover '+w+': keep only the words and chosen links');
    await a.type('#imMode','catalogue');
    if(w===1440){
      await a.click('#imBack');
      await a.ev('coverCalls.length=0');
      await a.click('#imChordFind');
      check(await a.until(`return coverCalls.length>=2&&coverCalls.every(c=>c.data&&!c.data.wide&&!c.path.endsWith('song-lookup'))`),'cover: local-only never requests the online Spotify extension or LRCLIB');
      await a.click('#imClose');
      continue;
    }
    await a.click('#imSave');
    const savedID=await a.until(`return !document.querySelector('#songImport')&&document.querySelector('#coverNext')&&Number(location.pathname.split('/').pop())`);
    check(!!savedID&&await a.ev(`const v=(await (await fetch('/api/songs/${savedID}')).json()).body;return v.includes('De veerpont')&&v.includes('Chord source:')&&v.includes('youtube.com/watch?v=abcdefghijk')&&!v.includes('spotify.com/')`),'cover: one save stores lyrics, chord credit and only selected links');
    await a.click('[data-cover-sources]');
    check(await a.until(`return document.querySelector('#inspB [data-slot=youtube][data-state=linked]')&&location.pathname.endsWith('/${savedID}')`),'cover: Bronnen continues on that recording');
    await a.click('#inspX');
    await a.click('[data-cover-fill]');
    check(await a.until(`const f=document.querySelector('#fillPane [data-card=lyrics]');return f&&f.querySelector('[name=artist]')?.value==='Dwaallicht'&&f.querySelector('[name=title]')?.value==='Zon op de kade'&&location.pathname.endsWith('/${savedID}')`),'cover: Aanvullen keeps artist and title on the same song');
  }
  finish();
} catch(e) {finish(e)}
