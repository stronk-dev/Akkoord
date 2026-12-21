// An administrator reviews originals and playback copies independently.
// A change to a band never silently overwrites the server rule.
import { execFileSync } from 'node:child_process';
import { check, page, finish, sleep } from './cdp.mjs';
import { uploadClip } from './video-zuinig.mjs';

const [base,invite,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const row='#admMachineCards [data-machine="app"] [data-row="class:video"]';
const dlg='#admVideo[open]';
export async function videoPlacement(){
  const p=await page(base);
  await p.join(invite,'Robin');
  const id=await uploadClip(p);
  const ws=sql(`SELECT workspace_id FROM media WHERE id=${id}`);
  const endpoint='/api/admin/video-placement';
  check(await p.ev(`return (await fetch('${endpoint}')).status===404`),'a band member has no storage controls');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  await p.go('/beheer?tab=machines');
  const review=async()=>{
    await p.click(`${dlg} .pri`);
    check(await p.until(`return !!document.querySelector('dialog[open] [value=ok]')`),'the review precedes the change');
    await p.click('dialog[open] [value=ok]');
    check(await p.until(`return !document.querySelector('${dlg}')`),'the reviewed choice is saved');
  };
  for(const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    check(await p.until(`const r=document.querySelector('${row}');return r?.textContent.includes('Zoals opnames')&&r.textContent.includes('Via Akkoord')&&r.scrollWidth<=r.clientWidth+1`),w+' Bewaren shows video placement and playback');
    await p.click(`${row} [data-video-bands]`);
    check(await p.until(`return document.querySelector('${dlg} [name=inherit]')?.checked===true`),w+' band starts with server rule');
    await p.type(`${dlg} [name=band]`,ws);
    await p.click(`${dlg} [name=inherit]`);
    await p.type(`${dlg} [name=policy]`,'local');
    await p.type(`${dlg} [name=cache]`,'temporary');
    await p.click(`${dlg} [name=small]`);
    await sleep(140);
    check(await p.ev(`const d=document.querySelector('${dlg}');return d.scrollWidth<=d.clientWidth+1&&[...d.querySelectorAll('button,select,input')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)&&d.textContent.includes('30 dagen')`),w+' storage, playback copies and retention fit');
    if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/video-placement-${w}.png`);
    await review();
    check(await p.until(`const j=await (await fetch('${endpoint}')).json(),b=j.bands.find(b=>b.band===${ws});return b.override&&b.policy==='local'&&b.temporary&&!b.small&&j.default.policy==='follow'&&j.default.small`),w+' only the selected band changed');
    check(await p.until(`const j=await (await fetch('/api/media/${id}')).json();return !j.src.z&&!!j.src.s&&!!j.src.o`),w+' standard playback and original remain without the small copy');
    await p.click(`${row} [data-video-bands]`);
    await p.until(`return !!document.querySelector('${dlg} [name=band]')`);
    await p.type(`${dlg} [name=band]`,ws);
    await p.click(`${dlg} [name=inherit]`);
    await review();
    check(await p.until(`const j=await (await fetch('/api/media/${id}')).json();return !!j.src.z&&!!j.src.s&&!!j.src.o`,30000),w+' inheriting the server rule restores both playback choices');
  }

  // Only the in-memory connector is available to this server.
  await p.go('/beheer');
  await p.until(`return !!document.querySelector('#admSetup [data-journey=video] [data-setup-action]')`);
  await p.click('#admSetup [data-journey=video] [data-setup-action]');
  await p.until(`return !!document.querySelector('#fwToken')`);
  await p.ev(`document.querySelector('#fwForm').closest('details').open=true;document.querySelector('#fwToken').value='fixture'`);
  await p.click('[data-fw=connect]');
  check(await p.until(`return document.querySelector('#admFW')?.dataset.state==='Aan'`),'the verified fake tenant can be selected for video');
  for(const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    await p.go('/beheer?tab=machines');
    await p.until(`return !!document.querySelector('${row} [data-video-settings]')`);
    await p.click(`${row} [data-video-settings]`);
    await p.until(`return !!document.querySelector('${dlg} [name=policy] option[value=frameworks]')`);
    await p.type(`${dlg} [name=policy]`,'frameworks');
    await p.type(`${dlg} [name=delivery]`,'frameworks');
    await p.click(`${dlg} [name=copy]`);
    check(await p.ev(`const d=document.querySelector('${dlg}');return !d.querySelector('[name=copy]').checked&&d.querySelector('[data-risk]').textContent.includes('30 dagen')&&d.scrollWidth<=d.clientWidth+1`),w+' explicit sole storage approval warns about free retention');
    await review();
    check(await p.until(`const j=await (await fetch('/api/media/${id}')).json();return j.fw_expires>Date.now()/1000`,30000),w+' original has a verified receipt and a visible expiry date');
    check(sql(`SELECT target||':'||local_ok||':'||s3_ok FROM media_copies WHERE media_id=${id}`)==='frameworks:0:1',w+' verified, remote only');
    check(await p.ev(`const j=await (await fetch('/api/media/${id}')).json(); const r=await fetch(j.src.o,{headers:{Range:'bytes=0-9'}});return r.status===206&&(await r.arrayBuffer()).byteLength===10`),w+' original is still available through the authorized media endpoint');
    await p.go('/beheer');
    await p.until(`return !!document.querySelector('#admSetup [data-journey=video] [data-setup-action]')`);
    await p.click('#admSetup [data-journey=video] [data-setup-action]');
    await p.until(`return !!document.querySelector('#fwRemove summary')`);
    await p.click('#fwRemove summary');
    check(await p.ev(`return !document.querySelector('[data-fw=disconnect]')&&!!document.querySelector('[data-restore=default]')`),w+' restore before disconnect');
    await p.click('[data-restore=default]');
    await p.until(`return !!document.querySelector('${dlg} [name=policy]')`);
    await review();
    check(await p.until(`const j=await (await fetch('/api/admin/frameworks')).json();return !j.video_bytes&&!j.video_rule&&!j.usage?.length`,30000),w+' restored and all provider copies cleaned');
    check(await p.ev(`const j=await (await fetch('/api/media/${id}')).json();return !j.fw_expires&&(await fetch(j.src.o)).ok`),w+' restored original available and no longer expiring');
  }
}
