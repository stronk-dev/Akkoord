// A browser-ready original keeps its normal stream and adds a smaller copy.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check } from './cdp.mjs';

const night = 'n2026-12-12_avond_0';

export async function uploadClip(p) {
  const dir = mkdtempSync(join(tmpdir(), 'video-'));
  let data;
  try {
    const file = join(dir,'rehearsal.mp4');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc=size=960x540:rate=15:duration=2',
      '-c:v','libx264','-pix_fmt','yuv420p','-y',file]);
    data = readFileSync(file).toString('base64');
  } finally { rmSync(dir,{recursive:true,force:true}) }
  const id = await p.ev(`
    const bytes=Uint8Array.from(atob('${data}'),c=>c.charCodeAt(0));
    const headers={'X-Akkoord':'1','Content-Type':'application/json'};
    const item=await (await fetch('/api/media',{method:'POST',headers,body:JSON.stringify({
      night:'${night}',name:'Repetitie.mp4',size:bytes.length,type:'video/mp4'
    })})).json();
    const path='/api/media/'+item.id;
    if(!(await fetch(path+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:bytes})).ok)throw Error('upload');
    if(!(await fetch(path+'/complete',{method:'POST',headers})).ok)throw Error('complete');
    return item.id`);
  check(await p.until(`const item=await (await fetch('/api/media/${id}')).json();
    return item.stream==='orig' && item.src.z && item.src.s && item.src.o`,30000),
    'the video has both playback choices and an original');
  return id;
}

export async function watchVideo(p, id, width) {
  await p.size(width, width === 390 ? 844 : 900);
  const preference = async enabled => {
    await p.go('/ik/instellingen#luisteren');
    const sel = `[data-set=lowVideo][data-v=${enabled}]`;
    check(await p.until(`return document.querySelector('[data-field=lowVideo]')?.textContent.includes('Zuinig afspelen')`),width+' playback preference');
    await p.click(sel);
    check(await p.until(`return document.querySelector('${sel}')?.classList.contains('on')`), width+' setting saved '+enabled);
  };
  const open = async (speed, kind) => {
    await p.go(`/opnames/album/${night}`);
    const tile = `.malb .mth[data-id="${id}"]`;
    await p.until(`return !!document.querySelector('${tile}')`);
    await p.ev(`Object.defineProperty(navigator,'connection',{configurable:true,value:{effectiveType:'${speed}'}})`);
    await p.click(tile);
    check(await p.until(`const v=document.querySelector('dialog.mlb video');
      return v?.readyState>=1 && new URL(v.src).searchParams.get('v')==='${kind}' && v.videoHeight===${kind==='z'?480:540}`,12000),
      width+' '+speed+' video '+kind);
    check(await p.ev(`return new URL(document.querySelector('dialog.mlb [download]').href).searchParams.get('v')==='o'`),
      width+' download stays the original');
    await p.click('dialog.mlb [data-m=lbclose]');
  };
  await preference(true);
  await open('4g','z');
  await preference(false);
  await open('4g','s');
  await open('3g','z');
}
