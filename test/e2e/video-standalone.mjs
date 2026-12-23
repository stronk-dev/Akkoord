// A clip starts where it belongs. The three entry points use the same
// uploaded item and never grant an audience by implication.
import { execFileSync } from 'node:child_process';
import { check, page } from './cdp.mjs';
import { sources } from './song-actions.mjs';

const [base, invite, second] = process.argv.slice(2);
const headers = {'X-Akkoord':'1','Content-Type':'application/json'};
const present = (p,selector) => p.until(`return !!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`,12000);
async function click(p,selector) {
  if (!await present(p,selector)) throw Error('Not visible '+selector+' at '+await p.ev('return location.pathname'));
  await p.click(selector);
}
export async function clip(p,scope,label,color,duration=1) {
  const selector=scope+' input[type=file]';
  if (!await present(p,selector)) throw Error('No video picker at '+scope);
  const data = execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c='+color+':size=320x180:rate=15:duration='+duration,
    '-f','lavfi','-i','sine=frequency=315:duration='+duration,'-c:a','aac','-c:v','libx264','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','-']).toString('base64');
  await p.ev(`const i=document.querySelector('${selector}'),d=new DataTransfer();
    d.items.add(new File([Uint8Array.from(atob('${data}'),c=>c.charCodeAt(0))],'${label}.mp4',{type:'video/mp4'}));
    i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  const id = await p.until(`const b=[...document.querySelectorAll('${scope} [data-video-id]')].find(x=>x.textContent.includes('${label}.mp4'));
    return b?.querySelector('video')?.offsetWidth && +b.dataset.videoId`,30000);
  if (!id) throw Error('No playback for '+label+': '+await p.ev(`return document.querySelector('${scope}')?.textContent?.slice(0,320)+' '+document.querySelector('#toast')?.textContent`));
  return id;
}
// Drive the same confirmation, audience and share controls from either library.
export async function releaseClip(p,row,id,person=false,outside=false) {
  const selector=row+' [data-archive-action=release]';
  await click(p,selector);
  if (!await present(p,'#relDlg[open] [name=title]')) throw Error('Video editor missing');
  check(await p.ev(`const d=document.querySelector('#relDlg');return !!d.querySelector('[name=when][value=premiere]')&&!d.querySelector('[name=when][value=premiere]').checked&&
    d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().right<=innerWidth+1&&
    !d.querySelector('[name=own]').checked&&d.querySelector('[name=aud][value=public]').disabled`),'release editor fits and keeps covers signed in');
  await click(p,'#relDlg [name=own]');
  if (outside) {
    await click(p,'#relDlg [name=aud][value=public]');
    check(await present(p,'#relDlg[open] #relRights') && await p.ev(`return relSave.disabled`),'video release needs consent');
    await click(p,'#relDlg [name=rights]');
  }
  await click(p,'#relSave');
  if (!await present(p,'#relDone[open] [data-done-share]')) throw Error('Video release did not reach its confirmation: '+await p.ev(`return document.querySelector('#relDlg [role=alert]')?.innerText`));
  await click(p,'#relDone [data-done-share]');
  if (!await present(p,'#relShare[open] .dlga button')) throw Error('Video release failed: '+await p.ev(`return document.getElementById('toast')?.textContent`));
  await click(p,'#relShare .dlga button');
  const x=await p.ev(`return (await (await fetch('/api/${person?'me':'band'}/releases')).json()).releases.find(x=>x.media_id===${id})`);
  if (!x || !x.video || !x.audio || x.recording) throw Error('Video release did not preserve its source');
  return x;
}

export async function standalone() {
  const a=await page(base), b=await page(base);
  await a.join(invite,'Mira');
  await b.join(second,'Ravi');
  const card=await a.ev(`const r=await fetch('/api/me/muzikantkaart',{method:'PUT',headers:${JSON.stringify(headers)},
    body:JSON.stringify({name:'Mira',on:true,instruments:['zang'],bands:[]})});
    return r.ok && (await (await fetch('/api/me/muzikantkaart')).json()).card.id`);
  check(card>0,'a visible musician card');
  for(const w of [390,1440]){
    const h=w===390?844:900;
    await a.size(w,h); await b.size(w,h);
    const song=await a.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:${JSON.stringify(headers)},
      body:JSON.stringify({body:'Title: Grijze wolken ${w}\\n\\n[Intro]\\nC G\\n'})})).json()).id`);
    // I09: the band's videos are a view of Opnames (Band → Video's folded).
    await a.go('/opnames');
    await click(a,'#rlVideo');
    const id=await clip(a,'#bVideos','Uitleg'+w,w===390?'blue':'red');
    const row=`#bVideos [data-video-id="${id}"]`, path=`/api/media/${id}/file?v=s`;
    check(await a.ev(`const b=document.querySelector('${row}');return b.scrollWidth<=b.clientWidth+1&&b.textContent.includes('alleen jij')`),w+' private tray and actions fit');
    check(await b.ev(`return (await fetch('${path}')).status===404`),w+' band cannot read tray');
    const menu=await a.ev(`const row=document.querySelector('${row}'), name=row.querySelector('b'), video=row.querySelector('video');
      const open=t=>t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:100,clientY:180}));
      const player=open(video), selection=getSelection();
      selection.selectAllChildren(name);
      const copy=open(name);
      selection.removeAllRanges();
      const managed=!open(name);
      return {player,copy,managed,actions:[...row.querySelectorAll('[data-video-action]')].map(b=>b.textContent.trim()),
        labels:[...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(b=>b.textContent.trim())}`);
    check(menu.player && menu.copy && menu.managed && menu.actions.length>=3 && menu.actions.join('|')===menu.labels.join('|'),
      w+' context actions mirror the visible controls and preserve the player and selected text',menu);
    await click(a,'.pop.ctx [data-a=video-share]');
    check(await b.until(`return (await fetch('${path}',{headers:{Range:'bytes=0-7'}})).status===206`),w+' sharing enables band playback');
    await a.go('/liedjes/'+song);
    await sources(a);
    await click(a,'#songVideos [data-video-action=link]');
    await click(a,`dialog.choose[open] [data-choice="${id}"]`);
    const linked=`#songVideos [data-video-id="${id}"] video`;
    check(await present(a,linked),w+' link an existing video to the song');
    const direct=await clip(a,'#songVideos','Demo'+w,w===390?'pink':'orange');
    check(await b.ev(`return !(await (await fetch('/api/videos?song=${song}')).json()).items.some(x=>x.id===${direct})`),w+' song upload stays private');
    await a.go('/band/videos');
    await click(a,row+' [data-video-action=move]');
    await click(a,'dialog.choose[open] [data-choice="1"]');
    await click(a,'dialog.choose[open] [data-choice="0"]');
    await click(a,'dialog.dlg[open] [value=ok]');
    await click(a,'dialog.choose[open] [data-choice="-2"]');
    await click(a,'dialog.dlg[open] [value=ok]');
    check(await a.until(`const j=await (await fetch('/api/media/${id}')).json();return j.night.day&&j.night.part==='avond'&&j.song===${song}&&!document.querySelector('${row}')`),w+' move to an evening with the song link intact');
    await a.go('/ik/muzikantkaart#eigenwerk');
    const own=await clip(a,'#mkVideos','Eigen'+w,w===390?'green':'yellow');
    const show=`#mkVideos [data-video-id="${own}"] [data-video-action=show]`;
    const visible=`/api/muzikanten/${card}/videos/${own}?v=s`;
    check(await b.ev(`return (await fetch('${visible}')).status===404`),w+' no video by default even on a visible card');
    const published=await releaseClip(a,`#mkVideos [data-video-id="${own}"]`,own,true);
    await b.go(published.page);
    const player=await b.until(`return !!document.querySelector('#relPage [data-release-video] video[controls]')?.offsetWidth`);
    const media=await b.ev(`const v=document.querySelector('#relPage [data-release-video] video');
      const slug=location.pathname.match(/^[/]b[/]([a-z0-9-]+)[/]/)?.[1];
      const expected=${JSON.stringify([published.video,published.low_video].filter(Boolean))}.map(path=>path.replace('/api/',slug?'/api/b/'+slug+'/':'/api/'));
      return {page:location.pathname,src:v?.getAttribute('src'),expected,right:v?.getBoundingClientRect().right,width:innerWidth}`);
    check(player&&media.right<=media.width+1&&media.expected.includes(media.src),w+' release uses the scoped video player',media);
    if(process.env.E2E_SHOTS)await b.shot(`${process.env.E2E_SHOTS}/card-release-video-${w}.png`);
    check(await b.ev(`return (await fetch('${visible}')).status===404 && (await fetch('${published.video}',{headers:{Range:'bytes=0-7'}})).status===206`),w+' publishing a release does not share the card original');
    await click(a,show);
    await click(a,'dialog.dlg[open] [value=ok]');
    check(await b.until(`return (await fetch('${visible}',{headers:{Range:'bytes=0-7'}})).status===206`),w+' card video now visible');
    await b.go('/scene/muzikanten/'+card);
    check(await b.until(`const d=document.querySelector('#mpVideos');return d?.textContent.includes('Eigen${w}.mp4') && d.scrollWidth<=d.clientWidth+1 && !!d.querySelector('video[controls]')?.offsetWidth`),w+' a signed-in musician sees the player');
    await a.go('/ik/opnames');
    await click(a,`#ownVideos [data-video-id="${own}"] [data-video-action=show]`);
    check(await b.until(`return (await fetch('${visible}')).status===404`),w+' withdrawing through Mijn opnames revokes the existing URL');
    check(await a.ev(`return (await fetch('/api/me/media/${own}/file?v=s')).ok`),w+' original stays with its owner');
  }
}
