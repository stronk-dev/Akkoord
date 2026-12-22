// Same chart, different slots. Personal taps must never silently edit either.
import {page, check, finish, sleep} from './cdp.mjs';
const [base,invite]=process.argv.slice(2);
const shots=process.env.E2E_SHOTS;
try {
  const p=await page(base);
  const post=(path,j)=>p.ev(`const r=await fetch('/api/${path}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(j))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
  await p.join(invite,'Jip');
  const body='Title: Pendel\nTempo: 92\nTime: 4/4\n\n[Intro]\nC G\n';
  const {id:song}=await post('songs',{body});
  const unknown=await post('songs',{body:'Title: Wind\n\n[Intro]\nG D\n'});
  const set=await post('setlists',{name:'Op en neer',items:[{song,bpm:92},{song},{break:true,note:'Water'},{song},{song:unknown.id}]});
  // The key and click on the sheet use the same controls on both heads.
  // Leave the two slot fixtures alone: these are personal changes.
  for(const [w,h] of [[390,844],[1440,900]]){
    const score=await post('songs',{body:'Title: Nachtveer '+w+'\nKey: Bm\nTempo: 120\nDuration: 3:15\n\n[Intro]\nBm G\n'});
    await p.size(w,h);
    await p.go('/liedjes/'+score.id);
    const head='#sFacts', key=head+' [data-fact=key]', beat=head+' [data-fact=bpm]';
    check(await p.until(`const k=document.querySelector('${key} .score-key');const b=document.querySelector('${key}');return b?.checkVisibility()&&b.querySelector('b')?.textContent==='Bm'&&k?.checkVisibility()===(${w}>390)&&k.getAttribute('aria-label').includes('Bm, 2 kruisen')&&document.querySelector('${head} [data-fact=duur]')?.textContent==='3:15'`),'the shown key, staff and duration at '+w);
    if(shots)await p.shot(shots+'/song-score-'+w+'.png');
    await p.click(beat);
    check(await p.until(`const b=document.querySelector('${beat}'),note=b?.querySelector('.score-note');return b?.getAttribute('aria-pressed')==='true'&&(${w}<=700 ? b.checkVisibility() && note?.checkVisibility() : b.innerText.includes('klik aan'))&&note&&(matchMedia('(prefers-reduced-motion: reduce)').matches?getComputedStyle(note).animationName==='none':getComputedStyle(note).animationDuration==='0.5s')`),'120 bpm starts the click and signals its state at '+w);
    await p.click(beat);
    check(await p.until(`const b=document.querySelector('${beat}');return b?.getAttribute('aria-pressed')==='false'&&getComputedStyle(b.querySelector('.score-note')).animationName==='none'`),'stopping the click stops the note at '+w);
    await p.click(key);
    check(await p.until(`return document.querySelector('#inspB')?.innerText.includes('Jij: Bm')`),'the key opens the personal and band keys');
    await p.click('#inspX');
    await p.click('#sUp');
    check(await p.until(`return document.querySelector('${key} b')?.textContent==='Cm'&&document.querySelector('${key} .score-key')?.getAttribute('aria-label').includes('Cm, 3 mollen')`),'a half-step changes the key signature at '+w);
  }
  await p.go('/liedjes/'+song);
  check(await p.until("return document.querySelector('#sFacts [data-fact=bpm]')?.dataset.bpm==='92'&&!document.querySelector('#sFacts .score-key')"),'a tempo without a key keeps the simple chip');
  const path='/setlijsten/'+set.id;
  const slot=i=>`#lItems [data-i="${i}"] .slotTempo`;
  const edit=async (i,v)=>{
    await p.click(slot(i));
    await p.type('.dlg input[name=v]',v);
    await p.click('.dlg .pri');
  };
  await p.go(path);
  check(await p.until(`return document.querySelector('${slot(1)}')?.textContent==='92 bpm'`),'slot inherits the song');
  check(await p.text(slot(4))==='– bpm','unknown is never saved as 100');
  await edit(1,'118');
  check(await p.until(`return (await(await fetch('/api/setlists/${set.id}')).json()).items[1].bpm===118`),'only the repeat gets the override');
  for(const w of [390,1440]){
    await p.size(w,w===390?844:900); await sleep(220);
    check(await p.ev(`const el=document.querySelector('${slot(1)}'),b=el.getBoundingClientRect();return b.width>0&&b.right<=innerWidth+1&&b.left>=0&&document.documentElement.scrollWidth<=innerWidth+1`),'tempo control fits '+w);
    if(shots)await p.shot(shots+'/tempo-set-'+w+'.png');
  }
  await p.go(path);
  check(await p.until(`return document.querySelector('${slot(1)}')?.textContent==='Set · 118 bpm' && document.querySelector('${slot(3)}')?.textContent==='92 bpm'`),'reopening restores separate tempos');
  await p.click('#lMain [data-a=playall]');
  await p.until("return !stage.hidden && stage.textContent.includes('92 bpm')");
  await p.click('#stagePlayAlong');
  const act=a=>p.click('#dkTools [data-a='+a+']');
  const bpm=n=>p.until(`return document.getElementById('dkBpm')?.textContent==='${n}'`,2500);
  const next=async()=>{await p.ev("stage.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");await sleep(250)};
  check(await bpm(92),'Podium inherits the first slot');
  await p.ev(`let time=performance.now();try {
    for(let i=0;i<4;i++){performance.now=()=>time;document.querySelector('#dkTools [data-a=tap]').click();time+=60000/110}
  }finally{delete performance.now}`);
  await p.size(1180,800);await sleep(250);
  check(await bpm(110)&&await p.ev("return document.querySelector('#dkTools [data-a=tempo-save]').hidden"),'local adjustment survives a repaint and cannot edit the chart from a set');
  await next();
  check(await bpm(118)&&await p.ev("return stage.textContent.includes('118 bpm')"),'adjacent repeat resets personal tempo');
  await next();
  check(await bpm('–')&&await p.ev("return !!stage.querySelector('.ak-pause')"),'break clears the click');
  await next(); check(await bpm(92),'the next slot inherits');
  await next(); check(await bpm(100)&&await p.text('#dkTempoFrom')==='Startwaarde','unknown uses a labelled starting point');
  await p.go(path);
  await p.until(`return document.querySelector('${slot(1)}')?.textContent==='Set · 118 bpm'`);
  await edit(1,'');
  check(await p.until(`return !(await(await fetch('/api/setlists/${set.id}')).json()).items[1].bpm`),'clear follows the chart again');
  await p.click('#toast .undo');
  check(await p.until(`return (await(await fetch('/api/setlists/${set.id}')).json()).items[1].bpm===118`),'undo saves a new set revision');

  // Two edits to the same repetition. No automatic remapping or overwrite.
  await p.ev(`const send=window.fetch;window.fetch=async (url,o)=>{
    if(String(url).endsWith('/setlists/${set.id}')&&o?.method==='PUT'){
      window.fetch=send;
      const data=JSON.parse(o.body); data.items[1].bpm=99;
      const r=await send(url,{...o,body:JSON.stringify(data)});
      if(!r.ok)throw Error('intervening set edit '+r.status);
    }
    return send(url,o)
  }`);
  await edit(1,'121');
  check(await p.until("const d=document.querySelector('#lMain .banner details');return d?.textContent.includes('121 bpm')&&d.textContent.includes('99 bpm')"),'conflict preserves and compares both tempos');
  await p.click('#lMain [data-a=mine]');
  check(await p.ev("return document.querySelector('.dlg').textContent.includes('Hele setlijst')"),'replacing the set needs explicit approval');
  await p.click('.dlg [type=button]');
  await p.click('#lMain [data-a=theirs]');
  check(await p.text(slot(1))==='Set · 99 bpm','cancel and accept the current set');
  await p.go('/liedjes/'+song);
  await p.until("return !!document.querySelector('#sLinks [data-play]')&&src.value.includes('Pendel')");
  await p.click('#sLinks [data-play]');
  check(await bpm(92),'set tempo never modified the original');
  await act('faster'); await act('tempo-reset');
  check(await bpm(92),'explicit reset');
  await act('faster'); await act('tempo-save');
  check(await p.ev("return ['Pendel','92','93'].every(x=>document.querySelector('.dlg').textContent.includes(x))"),'preview names song and compares old and new');
  await p.click('.dlg [type=button]');
  check(await bpm(93)&&await p.ev("return src.value.includes('Tempo: 92')"),'cancel keeps personal choice');
  await act('tempo-save'); await p.click('.dlg .pri');
  const saved=(b,rev)=>p.until(`const s=await(await fetch('/api/songs/${song}')).json();return s.body===${JSON.stringify(b)}&&s.rev>${rev}&&s.rev`);
  const rev=await saved(body.replace('92','93'),0);
  check(!!rev,'only Tempo changes');
  await p.until("return !toast.hidden&&toast.textContent.includes('Liedtempo')");
  await p.click('#toast .undo');
  check(!!await saved(body,rev),'undo saves the prior chart as a new revision');
  check(await bpm(92),'undo restores the click');
  // Prepare once. With both hands occupied, the chart must keep counting
  // through group boundaries without a gesture. These are viewport profiles,
  // not latency evidence for a physical device.
  const beat=await post('songs',{body:'Title: Zevensprong\nTempo: 150\nMaat: 4/4\n\n[Intro]\n| HIT . . STOP . . . | x8\n'});
  for(const [w,h] of [[390,844],[1024,768]]){
    await p.size(w,h);
    await p.go('/liedjes/'+beat.id);
    await p.until("return !!document.querySelector('#sLinks [data-play]')&&src.value.includes('Zevensprong')");
    await p.click('#sLinks [data-play]');
    check(await bpm(150),'written tempo at '+w);
    if(w===390){
      await act('pattern');
      await p.type('#clickTime','7/8');
      await p.type('#clickGroups','3+2');
      check(await p.ev("return !document.querySelector('#clickGroups').validity.valid"),'invalid groups cannot be committed');
      await p.type('#clickGroups','3+2+2');
      await p.type('#clickDiv','3');
      await p.click('#clickSettings .pri');
      check(await p.until(`const s=await(await fetch('/api/songs/${beat.id}')).json();return s.body.includes('Tempo: 150 triolen\\nMaat: 7/8 3+2+2')`),'the song stores accents and subdivision');
    }
    check(await p.until("return document.getElementById('dkPattern')?.textContent==='3+2+2 · triolen'"),'Meespelen reads the saved pattern at '+w);
    const metro='#recNow.np-along [data-src=metro]';
    if(!await p.ev(`return document.querySelector('${metro}')?.getAttribute('aria-pressed')==='true'`))await p.click(metro);
    await p.click('#dkPlay');
    const estimate=await p.until("const e=document.getElementById('dkLatency');return e&&!e.hidden&&e.textContent");
    check(!!estimate&&/≈ \d+ ms|onbekend/.test(estimate),'browser output estimate at '+w,estimate);
    console.log('Metronome, viewport '+w+' × '+h,estimate);
    await p.click('#sStage');
    const pulse=`const el=document.querySelector('#stagePulse'), box=el?.getBoundingClientRect();
      return el?.checkVisibility()&&box.bottom<=stage.getBoundingClientRect().top&&box.left>=0&&box.right<=innerWidth&&el.querySelectorAll('i').length===7&&el.dataset.beat`;
    check(await p.until(pulse+`==='4'&&el.dataset.accent==='true'&&el.dataset.rhythm==='STOP'`,8000),
      'written stop and the accent of the second group coincide on Podium at '+w);
    check(await p.ev(`return document.querySelector('#stage [data-rhythm="STOP"]')?.checkVisibility()`),
      'the stop stays on the chart between pulses at '+w);
    check(await p.until(pulse+`==='5'&&el.dataset.accent==='false'`),'hands-free next beat at '+w);
    if(shots)await p.shot(shots+'/stage-click-'+w+'.png');
    await p.click('#dkPlay');
    check(await p.until("return document.getElementById('stagePulse')?.hidden"),'pause cancels the visible click at '+w);
  }
  await p.go('/liedjes/'+song);
  await p.until("return !!document.querySelector('#sLinks [data-play]')&&src.value.includes('Pendel')");
  await p.click('#sLinks [data-play]');
  check(await bpm(92),'the earlier song retains its tempo');
  // Drop only the chart write. Reopening offers explicit review, never a background replay.
  await p.ev(`const send=window.fetch;window.fetch=(url,o)=>String(url).endsWith('/songs/${song}')&&o?.method==='PUT'?Promise.reject(Error('offline')):send(url,o)`);
  await act('faster'); await act('tempo-save'); await p.click('.dlg .pri');
  check(await p.until("return toast.textContent.includes('Tempo lokaal')"),'interrupted tempo edit is a personal draft');
  await p.go('/liedjes/'+song);
  await p.until("return !!document.querySelector('#sLinks [data-play]')&&src.value.includes('Pendel')");
  await p.click('#sLinks [data-play]');
  check(await bpm(92)&&await p.ev("return document.querySelector('[data-a=tempo-save]').textContent.includes('93')"),'draft awaits review on the current song');
  await act('tempo-save');
  await p.ev(`const send=window.fetch;window.fetch=async (url,o)=>{
    if(String(url).endsWith('/songs/${song}')&&o?.method==='PUT'){
      window.fetch=send;
      const data=JSON.parse(o.body);
      const r=await send(url,{...o,body:JSON.stringify({...data,body:${JSON.stringify(body+'Am F\n')}})});
      if(!r.ok)throw Error('intervening edit '+r.status);
    }
    return send(url,o)
  }`);
  await p.click('.dlg .pri');
  check(await p.until("return !document.getElementById('conflict').hidden")&&!!await saved(body+'Am F\n',rev),'stale review preserves the intervening edit and shows a conflict');

  // Bladeren and the set's audio start together (E34). A singer-guitarist runs
  // the set with the band's recordings: both hands on the guitar after the
  // first play. When a recording ends, the next song comes up; after the wait
  // its ready recording starts with the count-in. A song whose music is still
  // loading, or has none, says so and the sheet goes on. No tap between songs.
  await p.go('/liedjes');
  const tone=async (name,seconds)=>p.ev(`const rate=8000,n=rate*${seconds},b=new Uint8Array(44+2*n),v=new DataView(b.buffer);
    const u32=(i,x)=>v.setUint32(i,x,true),tag=(i,t)=>[...t].forEach((c,j)=>v.setUint8(i+j,c.charCodeAt(0)));
    tag(0,'RIFF');u32(4,b.length-8);tag(8,'WAVEfmt ');u32(16,16);u32(20,65537);u32(24,rate);u32(28,rate*2);u32(32,1048578);tag(36,'data');u32(40,n*2);
    for(let i=0;i<n;i++)v.setInt16(44+2*i,9000*Math.sin(i*440*2*Math.PI/rate),true);
    const H={'X-Akkoord':'1','Content-Type':'application/json'};
    const {id}=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-10',type:'audio/wav',size:b.length})})).json();
    await fetch('/api/recordings/'+id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    await fetch('/api/recordings/'+id+'/complete',{method:'POST',headers:H});
    return id`);
  const ff=await p.ev(`return (await (await fetch('/api/recordings/caps')).json()).ffmpeg`);
  const door=[];
  for(const t of ['Kade','Brug','Sluis','Dijk']) door.push((await post('songs',{body:`Title: ${t}\nTempo: 240\nTime: 4/4\n\n[Intro]\n| C | G | Am | F |\n| C | G | Am | F |\n`})).id);
  const recs={};
  for(const [i,name] of [[0,'Kade doorloop'],[1,'Brug doorloop'],[2,'Sluis doorloop']]){
    const id=await tone(name,3);
    const ready=await p.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`,30000);
    const put=await p.ev(`const r=await fetch('/api/recordings/${id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-10',rev:${ready.rev},state:'draft',duration:3,chapters:[{start:0,end:3,song:${door[i]}}],skips:[]})});
      const d=await r.json(),sh=await fetch('/api/recordings/${id}/share',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({band:true,rev:d.rev})});
      const f=await fetch('/api/recordings/refs',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({song:${door[i]},recording:${id}})});return r.ok&&sh.ok&&f.ok||[r.status,sh.status,f.status,await f.text()]`);
    check(put===true,'setup: '+name+' is shared and the reference of its song',put);
    recs[i]=id;
  }
  const doorSet=await post('setlists',{name:'Doorlopen',items:door.map(song=>({song}))});
  for(const [w,h] of [[390,844],[1440,900]]){
    await p.size(w,h);
    // Bladeren is chosen on this device (J40) and the count-in is on (the default).
    await p.ev("localStorage.setItem('akkoord.stage.auto','true');localStorage.setItem('akkoord.play.countin','true')");
    await p.go('/setlijsten/'+doorSet.id);
    await p.until("return !!document.querySelector('#lMain [data-a=playall]')");
    await p.click('#lMain [data-a=playall]');
    check(await p.until("return !stage.hidden&&stageQ.textContent.startsWith('1/4')&&stagePlay.getAttribute('aria-pressed')==='true'&&document.querySelector('#plAudio')?.readyState>=2&&plAudio.paused",10000),
      'Podium with Bladeren on prepares the first recording paused at '+w);
    // The one tap: the first song's play. Everything after it is hands-free.
    await p.click('#stageSrc [data-ss=play]');
    check(await p.until("return !plAudio.paused&&plAudio.currentTime>.1"),'the first recording plays at '+w);
    // Watch the run from inside the page: song changes, count-in and play, and every input the test would make.
    await p.ev(`window.__door=[];window.__inputs=0;
      for(const t of ['pointerdown','keydown'])addEventListener(t,()=>window.__inputs++,true);
      let last='';const t0=performance.now();window.__doorT=setInterval(()=>{const a=document.querySelector('#plAudio'),d=document.getElementById('dkPlay');
        const s=[stageQ.textContent.split(' ')[0],a?a.currentSrc.match(/recordings\\/(\\d+)/)?.[1]:'',a?(a.paused?'paused':'playing'):'none',d?.dataset.on,!stageBar.hidden,(t=>!t?'-':t.includes('telt af')?'A':t.includes('nog niet')?'L':t.includes('Geen opname')?'M':t.slice(0,8))(document.getElementById('toast')?.hidden?'':document.getElementById('toast')?.textContent)].join('|');
        if(s!==last){last=s;window.__door.push(Math.round(performance.now()-t0)+':'+s)}},50)`);
    const next=await p.until("return stageQ.textContent.startsWith('2/4')&&toast.textContent",9000);
    check(!!next&&next.includes('de muziek telt af'),'when the recording ends the next song comes up and says its music counts in at '+w,next);
    const counted=await p.until(`const a=document.querySelector('#plAudio');return a&&a.currentSrc.includes('/recordings/${recs[1]}')&&a.paused&&dkPlay.dataset.on==='true'`,12000);
    check(!!counted,'after the wait the next recording counts in at '+w,await p.ev('return window.__door.slice().reverse().join(" ")'));
    check(await p.until(`return stageQ.textContent.startsWith('2/4')&&!plAudio.paused&&plAudio.currentTime>.1&&plAudio.currentSrc.includes('/recordings/${recs[1]}')`,4000),
      'and then plays, without a tap at '+w);
    check(await p.until("return stage.querySelector('.ak-now')?.dataset.seq==='0'"),'the sheet marks the song\'s first section with the music at '+w);
    // The third song's recording is still loading when its turn comes: its
    // element gets no source yet, as on a slow connection (readyState 0).
    // (CDP Fetch cannot hold it: the service worker makes the request.)
    await p.ev(`const d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
      Object.defineProperty(HTMLMediaElement.prototype,'src',{configurable:true,get(){return d.get.call(this)},
        set(v){if(!String(v).includes('/recordings/${recs[2]}/'))d.set.call(this,v)}});
      window.__release=()=>Object.defineProperty(HTMLMediaElement.prototype,'src',d)`);
    const late=await p.until("return stageQ.textContent.startsWith('3/4')&&!stageBar.hidden&&!!stage.querySelector('.ak-now')&&toast.textContent.includes('nog niet klaar')&&toast.textContent",22000);
    check(!!late,'a recording that is not ready says so and the sheet runs on its own clock at '+w,await p.ev('return window.__door.slice().reverse().join(" ")'));
    check(await p.ev("const a=document.querySelector('#plAudio');return !a||a.paused"),'the late recording does not start in the middle of the song at '+w);
    await p.ev('window.__release()');
    // The fourth song has no recording or link: it says so and goes on.
    const none=await p.until("return stageQ.textContent.startsWith('4/4')&&!stageBar.hidden&&!!stage.querySelector('.ak-now')&&toast.textContent.includes('Geen opname of link')&&toast.textContent",22000);
    check(!!none,'a song without music says so and the sheet goes on at '+w,await p.ev('return window.__door.slice().reverse().join(" ")'));
    const run=await p.ev('clearInterval(window.__doorT);return {inputs:window.__inputs,steps:window.__door}');
    check(run.inputs===0,'zero taps between songs at '+w,run);
    console.log('set door '+w,JSON.stringify(run.steps));
    if(shots)await p.shot(shots+'/set-door-'+w+'.png');
    await p.ev("stage.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  }
  await p.ev("localStorage.removeItem('akkoord.stage.auto')");
  finish();
} catch(e){finish(e)}
