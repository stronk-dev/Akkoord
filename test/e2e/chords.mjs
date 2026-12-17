// Real same-origin catalog if installed, simulated lyrics only.
import {page,check,finish} from './cdp.mjs';
const [base,invite]=process.argv.slice(2);
try {
  const a=await page(base);
  await a.go('/liedjes');
  const search=`return await fetch('/api/chord-search',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({artist:'Radiohead',title:'Creep'})})`;
  check(await a.ev(search.replace('return await','return (await')+').status')===401,'catalog requires membership');
  await a.join(invite,'Tester');
  await a.go('/liedjes');
  const installed=await a.ev(search.replace('return await','return await (await')+').json()');
  if (installed.available) check(installed.charts[0]?.match,'real chart index finds exact artist');
  await a.ev(`const orig=window.fetch;window.external=0;
    window.fetch=async (url,options)=>{
      if(url==='/api/song-lookup')return Response.json({results:[]});
      if(String(url).startsWith('https://lrclib.net/')){
        external++;
        const row={trackName:'Creep',artistName:'Radiohead',duration:234,id:9,hasSyncedLyrics:true};
        return Response.json(url.endsWith('/get/9')?{...row,syncedLyrics:'[00:05]Op een oude fiets\\n[00:10]Langs de kade'}:[row]);
      }
      if(url==='/api/chord-search' && !${!!installed.available}) return Response.json({available:true,charts:[
        {artist:'Radiohead',title:'Creep',id:'demo',centiseconds:23400,changes:'0:Am 500:C 900:G 1300:D',match:true}]});
      return orig(url,options)
    }`);
  await a.size(375,750);
  await a.click('#sLookup');
  await a.type('#imLookup [name=title]','Creep');await a.type('#imLookup [name=artist]','Radiohead');
  await a.click('#imChordFind');
  check(await a.until(`return !!document.querySelector('#imChordHits button') && external===0`),'chord-only search sends nothing to providers');
  await a.click('#imChordHits button');
  check(await a.until(`return document.querySelector('#imBody').value.includes('Chord source:') && external===0`),'instrumental chart preview without a recording');
  await a.click('#imBack');
  await a.click('#imFind');
  await a.until(`return !!document.querySelector('#imHits button')`);
  await a.click('#imHits button');
  check(await a.until(`const b=document.querySelector('#imBody').value;return external===2 && b.includes('Chord source:') && b.includes('Langs de kade') && b.includes('Line times: 5 10')`),'one selection combines catalog changes and timed text');
  check(await a.ev(`const d=document.querySelector('#songImport');return d.scrollWidth<=d.clientWidth+1`),'catalog draft fits a phone');
  const original=await a.ev(`return document.querySelector('#imBody').value`);
  await a.type('#imShift','2');await a.click('#imRecalc');
  check(await a.ev(`return document.querySelector('#imBody').value!==${JSON.stringify(original)}`),'adjust timing');
  await a.click('#imUndo');
  check(await a.ev(`return document.querySelector('#imBody').value===${JSON.stringify(original)}`),'undo timing adjustment');
  await a.type('#imMode','new');
  check(await a.ev(`return !document.querySelector('#imBody').value.includes('Chord source:')`),'lyric-only alternative stays available');
  await a.click('#imLoop summary');await a.type('#imVerse','Am G D F');await a.click('#imLoopApply');
  check(await a.ev(`return document.querySelector('#imBody').value.includes('Am') && (await (await fetch('/api/songs')).json()).length===0`),'manual cycle creates a separate unsaved draft');
  await a.type('#imMode','chart0');await a.click('#imSave');
  check(await a.until(`return !document.querySelector('#songImport') && document.querySelector('#src').value.includes('Chord source:') && document.querySelectorAll('#pages .ak-c').length>0`),'saved draft opens with playable chords');
  finish();
} catch(e){finish(e)}
