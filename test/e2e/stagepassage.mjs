import {writeFileSync} from 'node:fs';
import {check, sleep} from './cdp.mjs';

// The same score on two stands. Numbers identify original lines in the rendered
// score, independently of page layout, overlapping chunks and section names.
function score(name) {
  let n = 0;
  const section = (s, length) => '[' + s + ']\n' + Array.from({length},
    () => 'C       G\nAan de kade ' + String(++n).padStart(2, '0')).join('\n');
  return ['Title: ' + name + '\nKey: C', section('Couplet', 16), section('Refrein', 10),
    section('Brug', 20), section('Refrein', 14), section('Solo', 22), section('Outro', 12)].join('\n\n');
}

// Read the actual ink on the visible page, including clipping by the chunk.
// Only positions enter the report. An off-screen lyric in the DOM is no pass.
const read = `
  const current = stage.querySelector(':scope > [data-page]:not([hidden])');
  const pages = Array.from(stage.querySelectorAll(':scope > [data-page]'));
  const all = [...stage.querySelectorAll('.ak-ly')];
  const id = row => +(row.textContent.trim().match(/([0-9]+)$/)?.[1] || 0);
  const inside = row => {
    const r = row.getBoundingClientRect();
    if (!r.width || !r.height || row.closest('[hidden]')) return false;
    return [stage, row.closest('.ak-cb'),current].filter(Boolean).every(box => {
      const b = box.getBoundingClientRect();
      return r.left >= Math.max(0,b.left)-1 && r.right <= Math.min(innerWidth,b.right)+1 &&
        r.top >= Math.max(0,b.top)-1 && r.bottom <= Math.min(innerHeight,b.bottom)+1;
    });
  };
  return {slot:parseInt(stageQ.textContent)||0, width:innerWidth, page:Number(current?.dataset.page),
    pages:pages.length, cur:stage.dataset.cur, away:!stageNow.hidden,
    auto:stagePlay.getAttribute('aria-pressed')==='true'||!stageBar.hidden,
    lines:all.filter(inside).map(id), order:pages.map(p=>[...p.querySelectorAll('.ak-ly')].map(id))};
`;
const at = async p => p.ev(read);
const loc = s => ({slot:s.slot,page:s.page,chunk:s.cur,first:s.lines[0],last:s.lines.at(-1),local:s.away});
const equal = (s,t) => s.slot===t.slot && s.page===t.page && s.lines.join()===t.lines.join();
const required = (ok,what) => {if (!ok) throw Error('stage passage: '+what)};

export async function stagePassage({a,b,add,key,action,status,settled,shots}) {
  const song = await add(a,'/api/songs',{body:score('Kadeproef')});
  await add(a,'/api/songs',{body:score('Steigerproef')});
  const set = await add(a,'/api/setlists',{name:'Op de kade',items:[{song:song.id,bpm:92},{song:song.id,bpm:118}]});
  const log = [];
  let trial;
  function start(mode,width) {
    trial = {mode, leaderWidth:width, pedal:{390:0,1440:0}, personalTurns:{390:0,1440:0},
      slotChanges:{390:0,1440:0}, sharedControls:[], jumps:[], passages:[]};
    log.push(trial);
  }
  async function turn(p,d) {
    const before = await at(p);
    await key(p,d>0?'PageDown':'PageUp');
    required(await settled(p),'turn settled');
    const after = await at(p);
    trial.pedal[before.width]++;
    if (before.slot!==after.slot) trial.slotChanges[before.width]++;
    else if (before.page!==after.page) trial.personalTurns[before.width]++;
    required(!after.auto && !equal(before,after),'manual turn at '+JSON.stringify(loc(before)));
    return after;
  }
  async function reach(p,n) {
    let s = await at(p);
    const target = s.order.findIndex(lines=>lines.includes(n))+1;
    required(target>0 && s.page>0,'missing line '+n+' at '+s.width);
    for(let i=0;!s.lines.includes(n) && s.page!==target && i<s.pages;i++) {
      s = await turn(p,Math.sign(target-s.page));
    }
    required(!s.auto && s.lines.includes(n),'line '+n+' outside '+s.width+' '+JSON.stringify(loc(s)));
    return s;
  }
  const both = async () => Promise.all([at(a),at(b)]);
  async function opening(p) {
    await p.go('/setlijsten/'+set.id);
    required(await p.until("return !!document.querySelector('#lMain [data-a=playall]')"),'open set');
    await p.click('#lMain [data-a=playall]');
    required(await p.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&stage.querySelectorAll('.ak-ly').length>=94"),'set in Podium');
    const s = await at(p);
    required(s.lines.includes(1) && s.pages>1 && !s.auto && !s.cur,'manual long score '+s.width);
  }
  // With no new signal there is no way to detect how many bars the band
  // actually held. This is a stability check, not an eight-bar timer.
  async function readTogether() {
    for(const n of [1,16,17,26,27,46,47,60,47,60,83,94]) {
      const peer = await at(b);
      const s = await reach(a,n);
      const before = await at(b);
      required(equal(peer,before),'other reader moved at '+n);
      const t = await reach(b,n);
      required(equal(s,await at(a)) && s.slot===1 && t.slot===1,'local turns stay local');
      trial.passages.push({line:n,first:loc(s),second:loc(t)});
      if(n===46) {
        await sleep(650);
        const [u,v] = await both();
        required(equal(u,s) && equal(v,t) && !u.auto && !v.auto,'unmeasured hold stays still');
      }
    }
    check(trial.passages.length===12 && trial.passages.at(-1).line===94,trial.mode+': extra chorus, held bridge, skipped solo and last rendered line on both stands');
  }
  async function control(p,label) {
    await action(p,label);
    trial.sharedControls.push(label);
  }
  try {
    for(const p of [a,b]) {
      await p.ev("localStorage.removeItem('akkoord.stage.auto')");
      await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    }
    await a.size(1440,900); await b.size(390,844);
    start('independent');
    await opening(a); await opening(b);
    await readTogether();
    const before = await at(b);
    check((await turn(a,1)).slot===2 && equal(before,await at(b)) && (await turn(b,1)).slot===2,
      'independent: each player selects the repeat once, with no group control');

    for(const width of [1440,390]) {
      await a.size(width,width===390?844:900); await b.size(width===390?1440:390,width===390?900:844);
      await b.go('/liedjes');
      await opening(a);
      start('hold shared position',width);
      await control(a,'Sessie starten');
      required(await status(b,'Lars leidt'),'invitation');
      await control(b,'Stil volgen');
      required(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&stage.dataset.cur==='0'"),'first shared slot');
      required(await a.until("return stage.dataset.chunks && document.querySelector('#stageSight')?.dataset.state==='shared'",10000),'linked screens');
      const plan = await a.ev('return stage.dataset.chunks');
      required(await b.until('return stage.dataset.chunks==='+JSON.stringify(plan)),'same breaks');
      // Holding the shared page is an existing workaround. It also withholds
      // song changes. Record the two extra controls, never call it song-only.
      await control(a,'Privé kijken');
      await readTogether();
      required((await turn(a,1)).slot===2,'next occurrence');
      await sleep(480);
      check((await at(b)).slot===1,'holding the shared position withholds the song change at '+width);
      await control(a,'Verder leiden');
      required(await b.until("return stageQ.textContent.startsWith('2/2')&&stage.textContent.includes('118 bpm')&&stage.dataset.cur==='0'"),'exact repeat with its own tempo');

      start('ordinary shared turn',width);
      // A reader deliberately skips ahead while the leader is on page one.
      // A shared turn that stays behind that screen must leave it alone and
      // keep Volgt; the leader reaching it brings the two together again.
      const last = await reach(b,94);
      required(last.away && (await at(a)).lines.includes(1),'read ahead independently');
      const moved = await turn(a,1);
      required(moved.slot===2 && await b.until('return stage.dataset.cur==='+JSON.stringify(moved.cur)) && await settled(b),'receive shared turn');
      const after = await at(b);
      if(!equal(last,after))trial.jumps.push({from:loc(last),to:loc(after),reason:'ordinary leader turn during local read-ahead'});
      trial.passages.push({leader:loc(moved),before:loc(last),after:loc(after)});
      check(!after.auto && after.slot===2 && after.cur===moved.cur,'ordinary turn shares a position, not just the selected song at '+width);
      check(equal(last,after) && after.away && await status(b,'Volgt'),'a shared turn behind the reader keeps their place and Volgt at '+width,{before:loc(last),after:loc(after)});
      // The leader plays on to the reader's screen: no jump on the way, then
      // the two read the same lines without a tap.
      let lead = moved, still = true;
      for(let i=0;i<12 && !lead.lines.includes(94);i++) {
        lead = await turn(a,1);
        required(await b.until('return stage.dataset.cur==='+JSON.stringify(lead.cur)) && await settled(b),'receive shared turn '+i);
        const now = await at(b);
        if(!equal(last,now)){still=false;trial.jumps.push({from:loc(last),to:loc(now),reason:'leader turn on the way to the reader'})}
      }
      let met = await at(b);
      // A tablet's last screen can start before the phone's last page: the
      // shared chunk then still sits behind the reader, who keeps reading.
      check(lead.lines.includes(94) && still && met.lines.includes(94) && (width===1440 || !met.away),'the leader playing on to the reader never moves them, and joins them on their screen at '+width,{leader:loc(lead),reader:loc(met)});
      if(met.away) {
        await b.click('#stageNow');
        required(await b.until('return stageNow.hidden') && await settled(b),'Naar nu');
        met = await at(b);
      }

      // Browser connectivity events exercise the pause and rejoin contract,
      // not physical packet loss or the availability of an offline cache.
      const network = online => b.ev(`Object.defineProperty(navigator,'onLine',{configurable:true,value:${online}});dispatchEvent(new Event(navigator.onLine?'online':'offline'))`);
      const breaks = await b.ev('return stage.dataset.chunks');
      await network(false);
      required(await status(b,'Offline'),'offline follower');
      const paused = await at(b);
      if(!equal(met,paused))trial.jumps.push({from:loc(met),to:loc(paused),reason:'offline pause reflow'});
      check(equal(met,paused) && await b.ev('return stage.dataset.chunks')===breaks,'a dropped connection keeps the page breaks and the page at '+width,{before:loc(met),after:loc(paused)});
      await control(a,'Tussendoor');
      required(await a.until("return !!document.querySelector('#tussendoor [data-id]')"),'library');
      await a.type('#tussendoor input','Steigerproef');
      required(await a.until("return tussendoor.querySelectorAll('[data-id]').length===1 && tussendoor.querySelector('strong').textContent==='Steigerproef'"),'outside set');
      await a.click('#tussendoor [data-ready]');
      await control(a,'Nu spelen');
      required(await a.until("return !stageQ.textContent&&stage.textContent.includes('Steigerproef')"),'unplanned song');
      await network(true);
      check(await b.until('return !samenResume.hidden') && equal(paused,await at(b)),'reconnect preserves the paused score at '+width);
      await control(b,'Weer volgen');
      required(await b.until("return !stageQ.textContent&&stage.textContent.includes('Steigerproef')&&stage.dataset.cur==='0'"),'explicit rejoin outside set');
      start('point during discussion',width);
      // A song called while the phone was away keeps the leader's breaks.
      // Count the actual intervention needed to fit that late screen.
      required(await a.until("return !!document.querySelector('#stageSight')",10000),'late reader registered');
      if(await b.ev("return !!stage.querySelector('.ak-chunk.over')")) {
        const old = await b.ev('return stage.dataset.chunks');
        await control(a,'Stukken opnieuw indelen');
        required(await b.until(`return stage.dataset.chunks!==${JSON.stringify(old)}&&!stage.querySelector('.ak-chunk.over')`),'regroup for the late phone');
      }
      const target = await reach(a,47);
      required(await b.until('return stage.dataset.cur==='+JSON.stringify(target.cur)) && await settled(b),'settled before discussion');
      const away = await reach(b,(await at(b)).order[0].includes(47)?94:1);
      required(!away.lines.includes(47),'different passage before pointing');
      await pointAtChorus(a,b,trial);
      for (const n of [47,48,47,48,53,60,47]) {
        const s = await reach(a,n);
        required(await b.until('return stage.dataset.cur==='+JSON.stringify(s.cur)) && await settled(b),'shared rehearsal turn');
        const t = await reach(b,n);
        trial.passages.push({line:n,leader:loc(s),reader:loc(t)});
      }
      check(trial.passages.length===7 && trial.passages.at(-1).line===47,'repeat two lines and return to the second chorus outside the set at '+width);
      await control(a,'Stoppen');
      required(await b.until("return !stage.dataset.chunks"),'session ended');
    }
  } finally {
    if(shots) writeFileSync(shots+'/stagepassage.json',JSON.stringify(log,null,2));
    console.log('stage trials',JSON.stringify(log.map(({passages,...rest})=>({...rest,reached:passages.length}))));
  }
}

async function pointAtChorus(a,b,trial) {
  await a.send('Page.bringToFront');
  const spot = await a.until(`for (const el of stage.querySelectorAll('.ak-screen:not([hidden]) .ak-ly[data-unit]')) {
    if(!el.textContent.trim().endsWith('47')) continue;
    const r = el.getBoundingClientRect(), x=r.left+8,y=r.top+r.height/2;
    if(document.elementFromPoint(x,y)?.closest('.ak-page'))return {x,y,unit:+el.dataset.unit};
  }`);
  required(spot,'visible second chorus for discussion');
  const {x,y,unit} = spot;
  const pen = (type,x,y,hover=false) => a.send('Input.dispatchMouseEvent',{type,x,y,pointerType:'pen',clickCount:1,
    button:hover?'none':'left',buttons:hover||type==='mouseReleased'?0:1,force:hover||type==='mouseReleased'?0:0.5});
  await pen('mouseMoved',x,y,true);
  await a.click('#penPal .sw');
  await pen('mousePressed',x,y);
  for(let i=1;i<=8;i++)await pen('mouseMoved',x+i*6,y+(i%2?3:-3));
  await pen('mouseReleased',x+48,y);
  await a.click('#penPal [data-a=look]');
  trial.sharedControls.push('pen colour','stroke','Kijk hier');
  const marked = await b.until(`return !!stage.querySelector('.ak-screen:not([hidden]) [data-unit="${unit}"][data-ink-look]')`);
  check(marked && (await at(b)).lines.includes(47),'deliberate cue reaches the chosen line of the second chorus at '+trial.leaderWidth);
  await pen('mouseMoved',x,y,true);
  await a.click('#penPal [data-a=undo]');
}
