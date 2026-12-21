// A room slot supplies a day, never a room address or a loan entitlement.
import { page, check, finish, sleep } from './cdp.mjs';
const [base,one,two]=process.argv.slice(2);
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});if(!r.ok)throw Error('fixture ${path} '+r.status);return r.json()`);
const seen=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})`);
const move=a=>'#bGear [data-move="'+a+'"]';
async function shots(p,name,sel){
 for(const [w,h] of [[1440,900],[390,844]]){
  await p.size(w,h);
  await p.ev(`document.querySelector('${sel}').scrollIntoView({block:'nearest'})`);
  await sleep(220);
  check(await p.ev(`const root=document.querySelector('#bGear'),r=document.querySelector('${sel}').getBoundingClientRect();
   return r.width>0&&r.top>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1&&r.left>=0&&root.scrollWidth<=root.clientWidth+1`),name+' fits '+w);
  if(process.env.E2E_SHOTS)await p.shot(process.env.E2E_SHOTS+'/gear-'+name+'-'+w+'.png');
 }
}
try{
 const a=await page(base),b=await page(base);
 await a.join(one,'Anna');await b.join(two,'Pim');
 await a.go('/band');
 await a.click('#bTabs [data-tab=spullen]');
 check(await seen(a,'#gearNew:not([hidden])'),'Band opens the inventory');
 check(await seen(a,'#bNeeds .ndProfile'),'the band profile for room needs sits above the inventory');
 check(await a.ev(`return document.querySelector('#bNeeds').compareDocumentPosition(document.querySelector('#bGear'))===Node.DOCUMENT_POSITION_FOLLOWING`),'profile first, then the items');
 await a.type('#gearNew [name=name]','Basversterker');
 await a.click('#gearNew button');
 check(await seen(a,'#bGear .gearCard') && !(await a.ev("return !!document.querySelector('#bGear .gearAsk')")),'personal item is available to other members');
 await call(a,'POST','/api/gear',{action:'add',name:'Zangmicrofoon',band:true});
 const board=await call(b,'GET','/api/gear');
 const room=await call(b,'POST','/api/rooms',{name:'De kelder',rent:0});
 await call(b,'POST','/api/rooms/'+room.id+'/bookings',{day:board.today,start:'18:00',until:'22:00',note:'privéafspraak'});
 const rehearsal=await call(b,'POST','/api/planner/events',{day:board.today,kind:'repetitie',part:'avond',start:'18:00'});
 await b.go(`/afspraak/${rehearsal.id}#oefenruimte`);
 const shortcut='#afRooms [data-bk] a[href*="/band/spullen"]';
 check(await seen(b,shortcut),'room booking links to equipment');
 await b.click(shortcut);
 const amp='#spul-'+board.items.find(g=>g.name==='Basversterker').id;
 check(await seen(b,amp+' .gearAsk'),'request from the room');
 await b.click(amp+' .gearAsk summary');
 check(await b.ev(`return document.querySelector('${amp} [name=from]').value==='${board.today}' && new URLSearchParams(location.search).get('dag')==='${board.today}' && !document.querySelector('#bGear').textContent.includes('privéafspraak')`),'only the day travels');
 await shots(b,'request',amp+' .gearAsk button');
 await b.click(amp+' .gearAsk button');
 check(await seen(b,move('cancel')),'request can be withdrawn');
 await b.click(amp+' .gearAsk summary');
 check(await b.ev(`return document.querySelector('${amp} .gearAsk button').disabled&&document.querySelector('${amp} form [role=status]').textContent.includes('aangevraagd')`),'duplicate request is flagged inline');
 const later=new Date(board.today+'T12:00Z');later.setUTCDate(later.getUTCDate()+1);
 await b.type(amp+' [name=from]',later.toISOString().slice(0,10));
 check(await b.ev(`return !document.querySelector('${amp} .gearAsk button').disabled`),'a free day re-enables the request');
 await a.go('/vandaag');
 const task='#jdTodo a[href*="/band/spullen#spul-"]';
 check(await seen(a,task),'owner sees the request in Vandaag');
 await a.click(task);
 check(await seen(a,move('reserve')),'request opens its item');
 await shots(a,'approval',move('reserve'));
 await a.click(move('reserve'));
 check(await seen(a,move('handover')),'reservation still needs a handover');
 await a.click(move('handover'));
 check(await seen(a,'#bGear [data-armed]'),'handover needs confirmation');
 await a.click(move('handover'));
 check(await seen(a,move('return')),'item physically out');
 await b.go('/band/spullen');
 check(await seen(b,'#bGear [data-state=out]'),'direct link reloads the board with current custody');
 check(!await b.ev(`return !!document.querySelector('${move('return')}')`),'borrower cannot close the loan');
 await a.go('/band/spullen');
 check(await seen(a,move('return')),'other member can receive on the direct URL');
 await a.click(move('return'));await a.click(move('return'));
 check(await seen(a,amp+' .gearPast'),'receipt available');
 await a.click(amp+' .gearPast summary');
 check((await a.text(amp+' .gearPast')).includes('Terug door Anna'),'received by a different member');
 finish();
}catch(e){finish(e)}
