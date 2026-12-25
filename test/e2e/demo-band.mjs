// A disposable local band for README images and journey checks. The runner
// supplies a fresh database and starts the server with ffmpeg/ffprobe off.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { page } from './cdp.mjs';

// Originals written for testdata and public-domain songs. Give the band's
// arrangements stage-friendly metadata without changing the source fixtures.
const songs = [
  ['songs/zomerregen', '3:40'], ['align/lantaarn', '3:20'], ['scat/nachtbus', '4:15'],
  ['align/paper-boats', '3:12'], ['align/fietsen', '2:56'], ['align/northbound', '3:55'],
  ['align/scarborough', '3:40', 'Traditioneel'], ['songs/amazing-grace', '3:30', 'Traditioneel'],
  ['align/clementine', '2:40', 'Traditioneel'],
];
const people = [
  ['Sanne', ['gitaar', 'zang']], ['Jules', ['bas']], ['Noor', ['toetsen', 'zang']], ['Finn', ['drums']],
];

function call(p, path, body, method = body === undefined ? 'GET' : 'POST') {
  return p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}});
    if(!r.ok)throw Error('${method} ${path} '+r.status+' '+await r.text());
    return r.json().catch(()=>null)`);
}

// Run in the browser so the samples never have to cross CDP. Create short
// arpeggiated chords, with a different rhythm and key for each tagged excerpt.
export async function record(meta, chapters, publish) {
  async function send(path, body, method = 'POST') {
    const binary = body instanceof Uint8Array;
    const r = await fetch('/api/recordings' + path, { method,
      headers: { 'X-Akkoord': '1', 'Content-Type': binary ? 'audio/wav' : 'application/json' },
      body: binary ? body : JSON.stringify(body) });
    if (!r.ok) throw Error(method + ' recording ' + path + ' ' + r.status + ' ' + await r.text());
    return r.json().catch(() => null);
  }
  const rate = 12000, duration = chapters.at(-1).end, samples = duration * rate;
  const wav = new Uint8Array(44 + samples * 2), v = new DataView(wav.buffer);
  const tag = (i,s) => [...s].forEach((c,j) => wav[i+j] = c.charCodeAt(0));
  const uint = (i,n) => v.setUint32(i,n,true);
  tag(0,'RIFF'); uint(4,wav.length-8); tag(8,'WAVEfmt '); uint(16,16);
  v.setUint16(20,1,true); v.setUint16(22,1,true); uint(24,rate); uint(28,rate*2);
  v.setUint16(32,2,true); v.setUint16(34,16,true); tag(36,'data'); uint(40,samples*2);
  const peaks = [];
  let low = 0, high = 0;
  for (let i=0; i<samples; i++) {
    const t=i/rate, k=chapters.findIndex(c => t>=c.start && t<c.end);
    let sample=0;
    if (k>=0) {
      const dt=t-chapters[k].start, beat=dt*(3+k/4), stroke=beat%1;
      const root=[110,98,82.4,110][k] * [1,1.333,1.5,1.125][Math.floor(beat/8)%4];
      const f=2*Math.PI*root*dt, ratio=[2,2.4,3,4,3,2.4,3,2][Math.floor(beat)%8];
      const env=Math.min(1,stroke*16,(1-stroke)*12,(chapters[k].end-t)*4)*Math.exp(-1.6*stroke);
      sample=Math.round(5800*env*(Math.sin(f)+Math.sin(f*ratio)+.55*Math.sin(f*ratio*2)+.32*Math.sin(f*ratio*3)));
    }
    v.setInt16(44+i*2,sample,true);
    low=Math.min(low,sample); high=Math.max(high,sample);
    if ((i+1)%240===0) { peaks.push(Math.round(low/160), Math.round(high/160)); low=high=0 }
  }
  async function upload(info, bytes) {
    const { id } = await send('', { ...info, size:bytes.length, type:'audio/wav' });
    await send('/'+id+'/chunk?offset=0',bytes,'PUT');
    return send('/'+id+'/complete',{});
  }
  const { id, rev } = await upload(meta, wav);
  const skips = chapters.slice(1).map((c,i) => ({start:chapters[i].end,end:c.start}));
  const saved = await send('/'+id,{...meta,rev,state:'published',duration,peaks,skips,chapters,norm:false},'PUT');
  if (publish) {
    // Publish the earlier nights as individual takes using the browser path.
    // Keep the latest recording shared whole so we can review its chapters.
    const plan = await send('/'+id+'/publish',{rev:saved.rev});
    if (plan.render.length!==chapters.length) throw Error('demo expects browser publication');
    for (const chapter of plan.render) {
      const { start, end } = saved.chapters.find(c=>c.id===chapter);
      const take = new Uint8Array(44+(end-start)*rate*2);
      take.set(wav.subarray(0,44));
      take.set(wav.subarray(44+start*rate*2,44+end*rate*2),44);
      const header = new DataView(take.buffer);
      header.setUint32(4,take.length-8,true);
      header.setUint32(40,take.length-44,true);
      await upload({ take_of:id,chapter,rev:saved.rev },take);
    }
  } else {
    await send('/'+id+'/share',{band:true,rev:saved.rev});
  }
  return id;
}

// opts.keep: keep each member's page open and return them as pages (by name).
export async function seedDemo(A, base, invite, bin, db, opts = {}) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const sql = query => execFileSync('sqlite3',['-cmd','.timeout 3000',db,query],{encoding:'utf8'}).trim();
  assert.equal(sql('SELECT count(*) FROM members'), '0', 'demo requires a fresh test database');
  const api = (path, body, method) => call(A,path,body,method);
  await A.join(invite, people[0][0]);
  await A.go('/liedjes');
  const { workspace: band } = await api('/api/me');
  assert.equal(band.name,'De Demoband');
  const account = sql('SELECT account_id FROM members LIMIT 1');
  // Give this synthetic workspace the age required for a Prikbord post.
  sql('UPDATE workspaces SET created_at=created_at-21*86400 WHERE id='+band.id);
  execFileSync(bin,['admin','trust','-account',account,'-lift-probation','-data',db]);
  const now = new Date();
  const day = offset => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate()+offset);
    return [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n => String(n).padStart(2,'0')).join('-');
  };
  const ids = {};
  for (const [file, duration, artist = band.name] of songs) {
    const original = readFileSync(`testdata/${file}.txt`,'utf8').replaceAll('\r','');
    const status = file.startsWith('scat/') || file.endsWith('northbound') ? 'oefenen' : 'klaar';
    const body = original.replace(/^De Testband - /,'Title: ')
      .replace(/^(Artist|Artiest|Status|Credits|Link): .*\n/gm,'')
      .replace('\n',`\nArtist: ${artist}\nDuration: ${duration}\nStatus: ${status}\n`);
    const song = await api('/api/songs',{ body });
    await api('/api/songs/'+song.id,{status},'PATCH');
    ids[file.split('/')[1]] = song.id;
  }
  const song = ids.zomerregen;
  const order = ['zomerregen','lantaarn','nachtbus','paper-boats','scarborough','fietsen','northbound'];
  const items = order.map(k => ({ song:ids[k] }));
  items.splice(4,0,{ break:true, note:'Pauze · 10 min' });
  const { id:set } = await api('/api/setlists',{ name:'Live aan de kade', date:day(11), place:'De Werf', items });
  const events = [];
  async function event(offset, kind='repetitie', place='Studio aan de gracht') {
    const e = { day:day(offset), part:'avond', kind, start:kind==='repetitie'?'19:30':'20:30', place, state:'bevestigd', setlist:set };
    const { id } = await api('/api/planner/events',e);
    events.push(e);
    return id;
  }
  const run = await event(-16);
  const live = await event(-9,'optreden','De Binnentuin');
  const last = await event(-2);
  const rehearsal = await event(2);
  const jam = await event(6,'optreden','De Muziekkamer');
  await event(9);
  const gig = await event(11,'optreden','De Werf');
  const later = await event(16); // a rehearsal one member cannot make (an open part)
  await event(23,'optreden','De Korenmolen');
  await api('/api/scene/events/'+jam,{ visibility:'hub',kind:'jam',region:'utrecht',blurb:'Akoestische jam. Neem je instrument mee en speel een paar nummers mee.', instruments:{gitaar:3,bas:1,zang:2} },'PUT');
  await api('/api/scene/events/'+gig,{ visibility:'hub',kind:'gig',region:'utrecht',blurb:'Live aan de kade. Twee sets met eigen werk en een paar traditionele liedjes.' },'PUT');
  await api('/api/prikbord',{kind:'gezocht',commitments:['invaller'],instruments:['drums'],region:'utrecht',genres:['folk'],text:'Gezocht voor een akoestische set op het terras. Speel je ook met brushes?'});
  await api('/api/practice/work',{song,section:'Refrein',note:'Rustig opbouwen'});
  await api('/api/practice/work',{song:ids.lantaarn,section:'',note:''});
  await api('/api/played',{day:day(-16),kind:'repetitie',items:items.slice(0,4)});
  const chapters = [
    {start:0,end:19,song,title:'Zomerregen',marks:[{t:8,label:'Tweede stem'}]},
    {start:21,end:38,song:ids.lantaarn,title:'Lantaarn',marks:[{t:32,label:'Bas valt in'}]},
    {start:40,end:56,song:ids.nachtbus,title:'Nachtbus'},
    {start:58,end:80,song,title:'Akoestisch'},
  ];
  const addRecording = (meta,cuts,publish=false) => A.ev(`return (${record.toString()})(${JSON.stringify(meta)},${JSON.stringify(cuts)},${publish})`);
  for (const [offset,event,name] of [[-16,run,'Doorloop in de studio'],[-9,live,'Live in De Binnentuin']]) {
    await addRecording({name,event,day:day(offset),part:'avond',setlist:set},chapters.slice(0,2),true);
  }
  const recording = await addRecording({day:day(-2),event:last,part:'avond',name:'Repetitie aan de gracht',setlist:set},chapters);
  const night = `n${day(-2)}_avond_${last}`;
  const takes = (await api('/api/recordings/judge')).takes.filter(t => t.night===night);
  assert.equal(takes.length,4,'four band-visible performances');
  await api('/api/recordings/refs',{song,recording,chapter:takes[0].chapter},'PUT');
  const { id:conv } = await api('/api/recordings/'+recording+'/conv',{});
  const channel = (await api('/api/convs')).find(c=>c.title==='Algemeen').id;
  const say = (p,text) => call(p,`/api/convs/${channel}/messages`,{text});
  const pages = {};
  await say(A,'Ik heb de opnames van de repetitie gedeeld. Zullen we met Zomerregen openen?');
  for (const [i,[name,roles]] of people.entries()) {
    // At most two tabs at a time, even in a full gallery run.
    const p = i ? await page(base) : A;
    if (i) {
      const link = execFileSync(bin,['invite','-direct','-workspace-id',String(band.id),'-base-url',base,'-data',db],{encoding:'utf8'}).trim();
      await p.join(link,name);
    }
    await call(p,'/api/planner/roles',{roles},'PUT');
    for (const e of events) {
      const answer = i===3 && [day(-9),day(6),day(9)].includes(e.day) ? 'misschien' : i===2 && e.day===day(16) ? 'niet' : 'kan';
      await call(p,'/api/planner/availability',{day:e.day,part:e.part,answer},'PUT');
    }
    await call(p,'/api/recordings/judge',{key:takes[0].key,rating:1,rev:0,note:i===1?'Mooie opbouw in het refrein.':''},'PUT');
    if (i===1) {
      await say(p,'Ja! Die tweede stem in het refrein klinkt heel mooi met de bas erbij.');
      await call(p,`/api/convs/${conv}/messages`,{text:'Dit tempo houden.',at:11});
      await call(p,'/api/convs',{kind:'add',title:'Onder de brug',artist:'De Demoband',text:'Nieuw idee voor onze tweede set.'});
    }
    if (i===2) {
      await say(p,'Dan laat ik de eerste vier maten voor de gitaar. Bij Lantaarn pak ik de piano.');
      await call(p,`/api/convs/${conv}/messages`,{text:'Hier kan de piano zachter.',at:26});
    }
    if (i===3) await say(p,'Ik neem de brushes mee. Zullen we Nachtbus ook nog een keer zonder drums proberen?');
    if (opts.keep) pages[name] = p;
    else if (i) await p.closeTab();
  }
  await say(A,'Goed plan! Dan doen we die direct na Lantaarn.');
  assert.equal((await api('/api/members')).length,4);
  const { path:share } = await api(`/api/songs/${song}/share`,{});
  assert.match(share,/^\/s\//);
  // One set per gig (M18): every appointment links its own copy of "Live aan de kade". The
  // demo's set is the one of the next appointment (the rehearsal in two days), the gig has its own.
  const own = async id => (await api('/api/planner/events/'+id)).setlist;
  const next = await own(rehearsal), gigSet = await own(gig);
  assert.ok(next && gigSet && next !== gigSet && next !== set, 'each appointment has its own set');
  return { ids,song,set:next,firstSet:set,gigSet,month:day(6).slice(0,7),night,recording,channel,jam,share,last,rehearsal,gig,live,later,pages };
}
