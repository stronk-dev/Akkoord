// Opnames after K27 (J69): the evening's whole recording is found again to
// cut it (Opdelen) or fix a cut, yesterday's and one from two months ago;
// a piece without a song stays as a named jam; the growth line has a visible
// axis and legend (no hover needed); and the page reads in the dark theme.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, db] = process.argv.slice(2);
const past = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const sql = q => execFileSync('sqlite3', [db, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const api = (p, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{
  method:'${body ? 'POST' : 'GET'}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});
  if(!r.ok)throw Error(r.status+' '+await r.text());return r.json()`);
const theme = (p, t) => p.ev(`document.documentElement.dataset.theme=${JSON.stringify(t)}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/recfind-${name}.png`) };

// The lowest contrast among the matched elements: text against its own
// background (the first opaque one up the tree), SVG marks by fill or stroke.
const LOW = sel => `
  const rgb=c=>{const m=(c||'').match(/[\\d.]+/g);return m?m.map(Number):null};
  const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
  const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const bgOf=el=>{for(let e=el;e;e=e.parentElement){if(e instanceof SVGElement&&e.tagName!=='svg')continue;const c=rgb(getComputedStyle(e).backgroundColor);if(c&&(c[3]===undefined||c[3]>.9))return c}return rgb(getComputedStyle(document.body).backgroundColor)};
  const out=[];
  for(const el of document.querySelectorAll(${JSON.stringify(sel)})){
    const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
    const cs=getComputedStyle(el);
    const bg=bgOf(el);
    const svg=el instanceof SVGElement&&el.tagName!=='text';
    const cols=(svg?[cs.fill,cs.stroke]:[cs.color]).map(rgb).filter(c=>c&&(c[3]===undefined||c[3]>.5));
    if(!cols.length)continue;
    out.push({t:(el.textContent||el.tagName).trim().slice(0,30),cls:String(el.className?.baseVal??el.className).slice(0,30),c:+Math.max(...cols.map(c=>ratio(c,bg))).toFixed(2)});
  }
  out.sort((a,b)=>a.c-b.c);return out.slice(0,6);`;

try {
  const a = await page(base);
  await a.join(one, 'Anna');
  const me = await api(a, '/api/me');
  const ws = +sql(`SELECT workspace_id FROM members WHERE id=${me.id}`);
  const songs = {};
  for (const t of ['Zomerregen', 'Lantaarn', 'Nachtbus']) songs[t] = (await api(a, '/api/songs', { body: `Title: ${t}\n\n[Refrein]\nAm G\n` })).id;
  const peaks = JSON.stringify(Array.from({ length: 400 }, (_, i) => i % 2 ? Math.round(30 + 60 * Math.abs(Math.sin(i / 9))) : -Math.round(30 + 60 * Math.abs(Math.sin(i / 9)))));
  const rec = (cols, vals) => +sql(`INSERT INTO recordings(workspace_id,uploaded_by,size,received,ext,mime,peaks_json,${cols}) VALUES (${ws},${me.id},64,64,'mp3','audio/mpeg','${peaks}',${vals}) RETURNING id`);
  // Yesterday's rehearsal, recorded whole and not cut yet (private to Anna, as an upload is).
  const y = past(1), yev = (await api(a, '/api/planner/events', { day: y, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'De Loods' })).id;
  const yrec = rec('name,day,part,event_id,state,visibility,kind,duration,chapters_json', `'Repetitie De Loods','${y}','avond',${yev},'draft','private','session',5400,'[]'`);
  // A rehearsal two months ago, cut into pieces: Zomerregen as a take, and a jam with no song.
  const o = past(62), oev = (await api(a, '/api/planner/events', { day: o, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00', place: 'De Schuur' })).id;
  const orec = rec('name,day,part,event_id,state,visibility,kind,duration,chapters_json',
    `'Repetitie De Schuur','${o}','avond',${oev},'published','private','session',3600,'[{"id":"a","title":"","song":${songs.Zomerregen},"start":60,"end":300},{"id":"b","title":"Jam in E","start":400,"end":700}]'`);
  rec('name,day,part,event_id,state,visibility,kind,duration,chapters_json,source_id,source_chapter,source_rev,song_id',
    `'Zomerregen','${o}','avond',${oev},'published','band','session',240,'[{"id":"a","title":"","song":${songs.Zomerregen},"start":0,"end":240}]',${orec},'a',1,${songs.Zomerregen}`);
  const jam = rec('name,day,part,event_id,state,visibility,kind,duration,chapters_json,source_id,source_chapter,source_rev',
    `'Jam in E','${o}','avond',${oev},'published','band','session',300,'[{"id":"b","title":"Jam in E","start":0,"end":300}]',${orec},'b',1`);
  // More takes for the growth lines: home takes, a gig and the original.
  for (const [song, d, origin, kind] of [['Zomerregen', 20, 'thuis', 'home'], ['Zomerregen', 120, 'referentie', 'original'], ['Lantaarn', 5, 'thuis', 'home'], ['Lantaarn', 40, 'optreden', 'home'], ['Nachtbus', 200, 'idee', 'home']])
    rec('name,day,state,visibility,kind,origin,duration,song_id,chapters_json', `'${song} ${origin}','${past(d)}','published','band','${kind}','${origin}',180,${songs[song]},'[]'`);
  console.log('fixture', { yrec, orec, jam });

  const visible = sel => `const e=document.querySelector(${JSON.stringify(sel)});if(!e||e.closest('details:not([open])'))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth`;
  const low = async sel => (await a.ev(LOW(sel)))[0]?.c ?? 99;
  const TEXT = '#vRec .rlib :is(.rs-sec h3,.rs-lnote,.rs-li b,.rs-ln,.rs-lm,.rs-wst,.rs-st,.rs-tt b,.rs-sub,.rs-h,.gl-legend span,.rbadge,.rs-la .btn,.rs-la button)';
  const MARKS = '#vRec .rlib .rs-gl .gl-dot :is(circle,rect,path):not([fill=transparent])';
  for (const t of ['light', 'dark']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    const tag = `${t} ${w}`;
    await a.size(w, h);
    await a.go('/opnames');
    await theme(a, t);
    await a.until(`return document.querySelector('#vRec.active .rs-row')`, 10000);
    await sleep(300);
    // Ask 3: yesterday's whole recording is on top of Opnames, Opdelen in sight without scrolling.
    check(await a.until(`${visible(`.rs-whole [data-wedit="${yrec}"]`)}&&document.querySelector('[data-wedit="${yrec}"]').textContent.includes('Opdelen')&&
      /Nog op te delen/.test(document.querySelector('.rs-whole [data-whole="${yrec}"]').textContent)`, 5000), `${tag}: Opnames shows yesterday's whole recording with Opdelen, in sight`);
    // Ask 2: every song line has its month axis, and one legend is in sight, no hover needed.
    check(await a.ev(`const rows=[...document.querySelectorAll('#vRec .rs-row')];return rows.length===3&&rows.every(r=>[...r.querySelectorAll('.gl-ax')].some(x=>x.getBoundingClientRect().height>0&&x.textContent.trim()))`), `${tag}: each song's growth line has a month axis`);
    check(await a.ev(`const l=document.querySelector('#vRec .rs-songsh .gl-legend');return !!l&&!l.closest('details')&&l.getBoundingClientRect().height>0&&/groter = beter beoordeeld/.test(l.textContent)&&/optreden/.test(l.textContent)&&/idee of thuis/.test(l.textContent)`), `${tag}: the legend is in sight, naming the shapes shown`);
    // Ask 1: text at AA (4.5), marks at 3 (WCAG 1.4.11), in both themes.
    const lt = await low(TEXT), lm = await low(MARKS);
    check(lt >= 4.5, `${tag}: Opnames text contrast ≥ 4.5`, await a.ev(LOW(TEXT)));
    check(lm >= 3, `${tag}: growth marks contrast ≥ 3`, await a.ev(LOW(MARKS)));
    check(await a.ev(`const s=document.querySelector('.rs-st');return !!s&&getComputedStyle(s).backgroundColor==='rgba(0, 0, 0, 0)'`), `${tag}: the song state is words with a dot, not a filled blob`);
    check(lt >= 4.5 && await low('#vRec .rlib .gl-ax') >= 4.5, `${tag}: the axis labels read at AA`, await a.ev(LOW('#vRec .rlib .gl-ax')));
    // S54: Per liedje lists songs; the jam waits under its own tab.
    check(await a.ev(`return !document.querySelector('#rList [data-loose]')`), `${tag}: Per liedje shows no jams`);
    await a.click('[data-oscope="loose"]');
    await a.until(`return document.querySelector('.rs-loose [data-loose="${jam}"]')`, 8000);
    // The jam: a named piece under Jams en losse stukken, with its evening; no to-do wording.
    check(await a.ev(`const r=document.querySelector('.rs-loose [data-loose="${jam}"]');return !!r&&r.querySelector('.rs-ln')?.textContent==='Jam in E'&&!!r.querySelector('a[href*="/afspraak/${oev}"]')&&!/Nog zonder liedje/.test(document.getElementById('vRec').textContent)`), `${tag}: the jam is kept by its name under Jams en losse stukken, with its evening`);
    await a.click('[data-oscope="songs"]');
    await a.until(`return document.querySelector('#vRec.active .rs-row')`, 8000);
    await shot(a, `opnames-${t}-${w}`);
    // The song's own panel: the big growth line with its axis and legend.
    await a.go(`/opnames/liedje/${songs.Zomerregen}`);
    await theme(a, t);
    await a.until(`return document.querySelector('.gl-big svg')`, 10000);
    await sleep(300);
    check(await a.ev(`const w=document.querySelector('.gl-wrap');return !!w&&[...w.querySelectorAll('.gl-ax')].some(x=>x.getBoundingClientRect().height>0)&&!!w.querySelector('.gl-legend')&&!w.querySelector('details')`), `${tag}: the song's growth line has its axis and legend in sight`);
    const PANE = '#vRec :is(.gl-h,.gl-h b,.gl-legend span,.gl-ax,.gl-hint)';
    check(await low(PANE) >= 4.5, `${tag}: the song panel's growth line reads at AA`, await a.ev(LOW(PANE)));
    check(await low('#vRec .gl-big .gl-dot :is(circle,rect,path):not([fill=transparent])') >= 3, `${tag}: the song panel's marks ≥ 3`, await a.ev(LOW('#vRec .gl-big .gl-dot :is(circle,rect,path):not([fill=transparent])')));
    await shot(a, `liedje-${t}-${w}`);
    // The evening's Erna: the whole recording first, Opdelen one tap away.
    await a.go(`/afspraak/${yev}?fase=erna`);
    await theme(a, t);
    check(await a.until(`const b=document.querySelector('#vAfspraak .aftakes .rwhole [data-wedit="${yrec}"]');return !!b&&b.textContent.includes('Opdelen')&&document.querySelector('#vAfspraak .aftakes .rday')===b.closest('.rday')`, 10000), `${tag}: Erna lists the whole recording first, with Opdelen`);
    const ERNA = '#vAfspraak .aftakes :is(.rwhole b,.rwhole .small,.rwhole .btn)';
    check(await low(ERNA) >= 4.5, `${tag}: Erna's whole recording reads at AA`, await a.ev(LOW(ERNA)));
    await a.ev(`document.querySelector('#vAfspraak .aftakes').scrollIntoView({block:'start',behavior:'instant'})`);
    await shot(a, `erna-${t}-${w}`);
  }
  // The journeys, by tap. At 390 Opnames sits under Meer: Meer → Opnames → Opdelen (3); at 1440 Opnames → Opdelen (2).
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await a.size(w, h);
    await a.go('/vandaag');
    await theme(a, 'light');
    await a.until(`return document.querySelector('#vToday.active')`, 10000);
    let taps = 0;
    const railOk = await a.ev(`const x=document.querySelector('nav.rail [data-nav=opnames]');return !!x&&x.offsetWidth>0&&getComputedStyle(x).visibility!=='hidden'`);
    if (railOk) { await a.click('nav.rail [data-nav=opnames]'); taps++ }
    else {
      await a.click('#railMore'); taps++;
      await a.until(`return [...document.querySelectorAll('.pop [role=menuitem],.pop button')].find(b=>/Opnames/.test(b.textContent))`, 4000);
      await a.ev(`[...document.querySelectorAll('.pop [role=menuitem],.pop button')].find(b=>/Opnames/.test(b.textContent)).click()`); taps++;
    }
    await a.until(`return document.querySelector('#vRec.active [data-wedit="${yrec}"]')`, 10000);
    await a.click(`[data-wedit="${yrec}"]`); taps++;
    check(await a.until(`return location.pathname.endsWith('/opnames/${yrec}/bewerken')&&!document.getElementById('recEd')?.hidden`, 10000) && taps <= 3, `${w}: yesterday's rehearsal: Opdelen opens the editor in ${taps} taps (≤ 3)`, taps);
    // Weeks later: the month in the search finds the session from two months ago; Bewerken opens it.
    const month = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][+o.slice(5, 7) - 1];
    await a.go('/opnames');
    await a.until(`return document.querySelector('#vRec.active #rlQ')`, 10000);
    await a.type('#rlQ', month);
    check(await a.until(`const b=document.querySelector('.rs-whole [data-wedit="${orec}"]');return !!b&&b.textContent.includes('Bewerken')&&!document.querySelector('.rs-whole [data-wedit="${yrec}"]')`, 5000), `${w}: "${month}" in the search finds that session, with Bewerken`);
    await a.click(`[data-wedit="${orec}"]`);
    check(await a.until(`return location.pathname.endsWith('/opnames/${orec}/bewerken')&&!document.getElementById('recEd')?.hidden`, 10000), `${w}: Bewerken opens the old session in the editor (Opnames → search → Bewerken: 3)`);
    // A precise title in the overview can open a whole recording without
    // starting playback. Enter during composition must leave the field alone.
    await a.go('/opnames');
    await a.until(`return document.querySelector('#vRec.active #rlQ')`,10000);
    const enter = (ime=false) => a.ev(`return document.querySelector('#rlQ').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:${ime}}))`);
    await a.type('#rlQ', 'Repetitie');
    await enter();
    check(await a.until(`return location.pathname.endsWith('/opnames') && !document.querySelector('#rList[aria-busy]') && document.querySelector('[data-oscope=whole] span')?.textContent==='2' && document.querySelectorAll('.rs-wrow').length===1`), `${w}: Enter cannot select the one visible preview when two sessions match`);
    await a.type('#rlQ', 'Schuur');
    check(await enter(true), `${w}: Enter while composing stays with the input method`);
    await enter();
    check(await a.until(`return location.pathname.endsWith('/opnames/${orec}') && !document.querySelector('#recEd:not([hidden])')`), `${w}: Enter opens the only matching whole recording for review`);
    // The jam, found again by its name.
    await a.go('/opnames');
    await a.until(`return document.querySelector('#vRec.active #rlQ')`, 10000);
    await a.type('#rlQ', 'jam');
    check(await a.until(`return !!document.querySelector('.rs-loose [data-loose="${jam}"] [data-lplay]')&&!document.querySelector('.rs-loose [data-loose]:not([data-loose="${jam}"])')`, 5000), `${w}: searching "jam" finds the kept jam`);
    await enter();
    check(await a.until(`return location.pathname.endsWith('/opnames/${jam}')`), `${w}: Enter opens the only matching loose take`);
  }
  // The recording and the grouped night are two read paths. Neither starts the player.
  const unplanned = rec('name,day,part,state,visibility,kind,duration,chapters_json',
    `'Vrije repetitie','${past(8)}','avond','published','band','session',2800,'[]'`);
  const b = await page(base);
  await b.join(two, 'Tess');
  for (const [w, h] of [[390,844],[1440,900]]) {
    for (const [p, id, key, edit, ev] of [[a, yrec, `n${y}_avond_${yev}`, true, yev], [b, unplanned, `n${past(8)}_avond_0`, false, 0]]) {
      await p.size(w, h);
      // I09: an evening with an appointment has one page, so its row links De avond (the appointment
      // on Erna); Sessie, the library's night page, stays only for a loose evening.
      const night = ev ? ['avond', `/afspraak/${ev}`, `a[href^="/afspraak/${ev}?fase=erna"]`, `#vAfspraak.active`]
        // W60: the old sessie address follows its night, so a loose evening lands on its own page, /afspraak/los/{id}.
        : ['session', `/opnames/sessie/${key}`, `a[data-session]`, `#vAfspraak.active .los`, '/afspraak/los/\\d+$'];
      for (const [action, path, sel, landed, to] of [['wopen', `/opnames/${id}`, `a[data-wopen]`, `#rnHead .rl-night`], night]) {
        // S54: Per liedje keeps only my own evening still to cut; every whole recording is under Hele opnames.
        await p.go('/opnames?scope=whole');
        const row = `[data-whole="${id}"]`, link = `${row} ${sel}`;
        check(await p.until(`const a=document.querySelector('${link}');return a&&a.pathname.endsWith('${path}')&&a.offsetWidth&&
          !!document.querySelector('${row} [data-wedit]')===${edit}&&!!document.querySelector('${row} [data-lplay]')`), `${w}: ${action} is a link, edit rights ${edit}`);
        if (action !== 'wopen') {
          // M74: the evening's button is De avond with its icon on every row, with or without an appointment.
          check(await p.ev(`const a=document.querySelector('${link}');return !!a.querySelector('svg')&&a.textContent.trim()==='De avond'&&a.getAttribute('aria-label')==='De avond'`),
            `${w}: the ${ev ? 'appointment' : 'loose'} evening's button reads De avond with its icon`, await p.ev(`return document.querySelector('${link}')?.outerHTML.slice(0,300)`));
          for (const dark of [false, true]) {
            await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
            await sleep(250); await shot(p, `whole-${ev ? 'afspraak' : 'los'}-${w}${dark ? '-dark' : ''}`);
          }
          await p.send('Emulation.setEmulatedMedia', { features: [] });
        }
        await p.click(link);
        check(await p.until(`return (${to ? `new RegExp(${JSON.stringify(to)}).test(location.pathname)` : `location.pathname.endsWith('${path}')`})&&document.querySelector('${landed}')&&
          (document.getElementById('recEd')?.hidden??true)&&[...document.querySelectorAll('audio,video')].every(m=>m.paused)`), `${w}: ${action} opens without editing or playing`);
      }
    }
  }
  // Every scope spans six pages. Keep the existing recordings to exercise
  // mixed access, chapters and several takes of the same song.
  const tone = await a.ev(`const rate=8000,n=rate*6,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);
    let r=await (await fetch('/api/recordings',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({name:'Jam aan zee',day:'${past(1)}',kind:'home',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  if (!tone.id) throw Error('Could not upload the playable jam');
  sql(`BEGIN;
    CREATE TEMP TABLE series AS WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<105) SELECT i FROM n;
    INSERT INTO songs(workspace_id,title) SELECT ${ws},printf('Sein %03d',i) FROM series;
    INSERT INTO revisions(song_id,author_id,body) SELECT id,${me.id},'Title: '||title||char(10)||'[Intro]'||char(10)||'Am G' FROM songs WHERE workspace_id=${ws} AND title LIKE 'Sein %';
    UPDATE songs SET head_revision_id=(SELECT max(id) FROM revisions WHERE song_id=songs.id) WHERE workspace_id=${ws} AND title LIKE 'Sein %';
    INSERT INTO recordings(workspace_id,uploaded_by,size,received,ext,mime,name,day,state,visibility,kind,duration,chapters_json,song_id)
      SELECT ${ws},${me.id},64,64,'mp3','audio/mpeg',title,'${past(260)}','published','private','home',90,'[]',id FROM songs WHERE workspace_id=${ws} AND title LIKE 'Sein %';
    INSERT INTO recordings(workspace_id,uploaded_by,size,received,ext,mime,name,day,state,visibility,kind,duration,chapters_json)
      SELECT ${ws},${me.id},64,64,'mp3','audio/mpeg',printf('Avond %03d',i),'${past(240)}','draft','private','session',1800,'[]' FROM series
      UNION ALL SELECT ${ws},${me.id},64,64,'mp3','audio/mpeg',printf('Idee %03d',i),'${past(45)}','published','private','home',90,'[]' FROM series;
    COMMIT;`);
  for (const [scope, query, field] of [['songs','Sein','song'],['whole','Avond','id'],['loose','Idee','id']]) {
    const ids = new Set();
    for (let i=0;i<105;i+=20) {
      const res = await api(a, `/api/recordings?overview=${scope}&q=${query}&offset=${i}&limit=20`);
      if (res.counts[scope]!==105 || res.records.length!==Math.min(20,105-i)) throw Error('Unexpected page '+scope+' '+i+' '+JSON.stringify(res.counts)+' rows '+res.records.length);
      for (const r of res.records) ids.add(r[field]);
    }
    check(ids.size===105, scope+' pages cover each match exactly once including ties',ids.size);
  }
  for (const [w,h] of [[390,844],[1440,900]]) {
    await a.size(w,h);
    await a.go('/opnames?scope=loose&page=6');
    check(await a.until(`const r=document.querySelector('[data-loose="${jam}"]');return r?.querySelector('[data-lrename]')&&r.querySelector('[data-lplay]')&&r.querySelector('.rs-ln')?.textContent==='Jam in E'`),`${w}: deep link to page six keeps the jam's play and rename actions`);
    await a.go('/opnames');
    const ready = await a.until(`return document.querySelectorAll('#rList .rs-row').length===20&&document.querySelector('.rs-row svg.gl-svg')`,10000);
    const metrics = await a.ev(`return {ms:Math.round(performance.now()),lines:document.querySelectorAll('.rs-row svg.gl-svg').length,
      entries:document.querySelectorAll('#rList [data-whole],#rList [data-loose]').length,
      full:performance.getEntriesByType('resource').filter(e=>e.name.endsWith('/api/recordings')).length}`);
    console.log('first page',w,metrics);
    check(ready&&metrics.lines>0&&metrics.lines<20&&metrics.entries<=4&&!metrics.full,`${w}: bounded first render in ${metrics.ms} ms with ${metrics.lines} charts and no full recording list`,metrics);
    check(await a.ev(visible('.rs-row .rs-tt b')),`${w}: first song is visible without scrolling past shortcuts`);
    await shot(a,`large-${w}-${metrics.ms}ms-${metrics.lines}lines`);
    check(await a.ev(visible(`[data-wedit="${yrec}"]`)),`${w}: the latest uncut session stays in view`);
    await a.click(`[data-wedit="${yrec}"]`);
    check(await a.until(`return location.pathname.endsWith('/opnames/${yrec}/bewerken')&&!document.getElementById('recEd').hidden`),`${w}: cut the latest session in one tap from Opnames`);
    await a.go('/opnames');
    // The scope bar draws once the library has loaded, after the app reports ready.
    await a.until(`return !!document.querySelector('[data-oscope="loose"]')`, 10000);
    await a.click('[data-oscope="loose"]');
    await a.until(`return document.querySelector('[data-lplay="${tone.id}"]')`);
    await a.click(`[data-lplay="${tone.id}"]`);
    check(await a.until(`const el=document.querySelector('#recAudio');return el&&!el.paused&&el.currentTime>0&&el.currentSrc.includes('/recordings/${tone.id}/')`),`${w}: play the loose jam in one tap from Jams en losse stukken`);
    await a.click('[data-oscope="songs"]');
    await a.ev("document.querySelector('#recAudio').pause()");
    for (const [scope,query,row] of [['whole','Avond','[data-whole]'],['loose','Idee','[data-loose]'],['songs','Sein','.rs-row']]) {
      await a.click(`[data-oscope="${scope}"]`);
      await a.type('#rlQ',query);
      const ready=await a.until(`return document.querySelector('[data-oscope="${scope}"][aria-pressed=true] span')?.textContent==='105'&&document.querySelectorAll('#rList ${row}').length===20`);
      check(ready,`${w}: ${scope} keeps its search and has 20 of 105 rows`);
      await a.click('[data-opage="20"]');
      check(await a.until(`return document.querySelector('.rs-pages')?.textContent.includes('21–40 van 105') && document.querySelector('#rlQ').value==='${query}'`),`${w}: next page of ${scope}`);
      if (scope === 'whole') {
        await a.click('nav.rail [data-nav=liedjes]');
        await a.until("return !!document.querySelector('#vSongs.active')");
        if (w === 390) {
          await a.click('#railMore');
          await a.until("return !![...document.querySelectorAll('.pop [role=menuitem]')].find(b=>b.textContent.trim().startsWith('Opnames'))");
          await a.ev("[...document.querySelectorAll('.pop [role=menuitem]')].find(b=>b.textContent.trim().startsWith('Opnames')).click()");
        } else await a.click('nav.rail [data-nav=opnames]');
        check(await a.until(`return location.search === '?scope=whole' &&
          document.querySelector('#vRec.active [data-oscope=whole][aria-pressed=true]')?.offsetWidth > 0 &&
          document.querySelector('#rlQ')?.value === '' && document.querySelector('#rList [data-whole]')?.offsetWidth>0`),
          `${w}: Opnames recalls Hele opnames without replaying the old page or search`);
      }
    }
    const before = await a.ev(`const el=document.querySelector('#rList');el.scrollTop=420;return el.scrollTop`);
    await a.click('#rList .rs-card:nth-child(8) .rs-row');
    await a.until("return location.pathname.includes('/opnames/liedje/')&&document.querySelector('.rsp-back')");
    await a.ev("history.back()");
    check(await a.until(`return location.pathname.endsWith('/opnames')&&document.querySelector('#rlQ')?.value==='Sein'&&document.querySelector('.rs-pages')?.textContent.includes('21–40')&&${before}>0&&Math.abs(document.querySelector('#rList').scrollTop-${before})<3`),`${w}: Back restores page, search and scroll`);
    await a.type('#rlQ', 'zomerregen '+o.slice(0,4)+' '+['jan','feb','mrt','apr','mei','jun','jul','aug','sep','okt','nov','dec'][+o.slice(5,7)-1]);
    await a.ev(`document.querySelector('#rlQ').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
    check(await a.until(`return location.pathname.endsWith('/opnames/liedje/${songs.Zomerregen}')&&location.search.includes('take=')&&document.querySelector('.gl-tip [data-gplay]')`),`${w}: search and Enter select the older take directly`);
  }
  finish();
} catch (e) { finish(e) }
