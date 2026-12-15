// Bundle locally generated screenshots for review without a server or external requests.
// node test/e2e/mobile-gallery.mjs bin/mobile bin/mobile.html [group=extra-shots-dir ...]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [folder, out, ...extra] = process.argv.slice(2);
const states = JSON.parse(readFileSync(join(folder,'results.json'),'utf8'));
const pictures = [];
function add(group,name,path,meta={}) {
  const b = readFileSync(path);
  // Read actual dimensions from the JPEG's start-of-frame segment.
  let p = 2;
  while (p+9<b.length && ![0xc0,0xc1,0xc2].includes(b[p+1])) p += 2+b.readUInt16BE(p+2);
  if (p+9>=b.length) throw Error('Invalid screenshot '+path);
  const title = name.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('-',' ').toLowerCase();
  pictures.push({group,title,w:b.readUInt16BE(p+7),h:b.readUInt16BE(p+5),...meta,src:b.toString('base64')});
}
for(const {name,w,issues,unnamed} of states)
  add('App',name,join(folder,name+'-'+w+'.jpg'),{issues,unnamed});
for(const spec of extra) {
  const [group,dir]=spec.split('=');
  for(const file of readdirSync(dir).sort()) {
    const m=/^(.+?)-?\d{3,4}\.jpg$/.exec(file);
    if(m) add(group,m[1],join(dir,file));
  }
}
const data=JSON.stringify(pictures).replaceAll('<','\\u003c');
writeFileSync(out,`<!DOCTYPE html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Akkoord · Mobile review</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#141311;color:#f6eee5;font:15px/1.45 system-ui}
main,header{max-width:1480px;margin:auto;padding:20px}h1{font-size:clamp(24px,4vw,36px);margin:0}
p,small,output{color:#c6bdb0}p{max-width:80ch}nav{background:#24211f;position:sticky;top:0;padding:10px 20px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;z-index:1}
input,select,button{font:inherit;border:1px solid #635c56;color:inherit;background:#211e1b;min-height:44px;border-radius:10px;padding:8px 12px;max-width:100%}
button{cursor:pointer}button:focus-visible,button:hover{outline:2px solid #ff8c70}output{margin-left:auto}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(290px,100%),1fr));gap:20px}
figure{margin:0;min-width:0}figure>button{display:block;width:100%;padding:0;overflow:hidden}img{display:block;width:100%;height:auto}
figcaption{margin-bottom:8px;font-weight:650}small{display:block;font-weight:400}summary{cursor:pointer;padding-block:6px;color:#edbb76}
dialog{background:#211e1b;color:inherit;border:1px solid #64574c;border-radius:12px;padding:8px;max-width:98vw;max-height:98dvh}
dialog::backdrop{background:#000c}dialog div{position:sticky;top:0;background:#211e1b;display:flex;align-items:center;justify-content:space-between;gap:8px}
dialog img{width:auto;max-width:100%;max-height:calc(95dvh - 60px);object-fit:contain;margin:auto}
@media(max-width:600px){nav{position:static}input{width:100%}}
</style>
<header><h1>Akkoord · Mobile review</h1>
<p>Generated rehearsal data in Chromium. Some views simulate display cutouts or a keyboard. Choose a group and filter by width, or search for a control. Open a frame to compare with the arrow keys.</p>
<p>Size flags are measurements from the app sweep. They include inline text links and checkboxes inside larger labels. Additional detail views come from separate interaction tests.</p></header>
<nav><input type="search" placeholder="Search screens" aria-label="Search screens">
<select id="group" aria-label="Flow"><option value="">All flows</option></select>
<select id="width" aria-label="Screen width"><option value="">All widths</option></select>
<output aria-live="polite"></output></nav>
<main></main><dialog><div><button aria-label="Previous">←</button><span></span><button aria-label="Next">→</button><button>Close</button></div><img alt=""></dialog>
<script>
const frames=${data};
const $=s=>document.querySelector(s), group=$('#group'), width=$('#width'), search=$('input'), box=$('dialog');
let selected=[],index=0;
for(const key of [...new Set(frames.map(f=>f.group))])group.add(new Option(key,key));
for(const w of [...new Set(frames.map(f=>f.w))].sort((a,b)=>a-b))width.add(new Option(w+' px',w));
const label=f=>f.group+' · '+f.title;
const size=f=>f.w+' × '+f.h;
function focusFrame(i){
  index=(i+selected.length)%selected.length;
  const f=selected[index];
  box.querySelector('span').textContent=label(f)+' · '+size(f);
  box.querySelector('img').src='data:image/jpeg;base64,'+f.src;
  if(!box.open)box.showModal();
}
function render(){
  const main=$('main');main.replaceChildren();
  selected=frames.filter(f=>(!group.value||f.group===group.value)&&(!width.value||f.w===+width.value)&&label(f).toLowerCase().includes(search.value.trim().toLowerCase()));
  $('output').textContent=selected.length+' of '+frames.length+' frames';
  selected.forEach((f,i)=>{
    const el=document.createElement('figure');
    el.innerHTML='<figcaption><span></span><small></small></figcaption><button><img loading="lazy" alt=""></button>';
    el.querySelector('span').textContent=label(f);
    el.querySelector('small').textContent=size(f);
    el.querySelector('button').ariaLabel='Inspect '+label(f)+' '+size(f);
    el.querySelector('button').onclick=()=>focusFrame(i);
    const img=el.querySelector('img');img.style.aspectRatio=f.w+'/'+f.h;img.src='data:image/jpeg;base64,'+f.src;
    if(f.issues?.length||f.unnamed){
      const details=document.createElement('details');
      details.innerHTML='<summary>Check sizes and names</summary>';
      details.append(document.createTextNode([...(f.issues||[]),f.unnamed?f.unnamed+' unnamed':''].filter(Boolean).join(' / ')));
      el.append(details);
    }
    main.append(el);
  });
}
const buttons=box.querySelectorAll('button');
buttons[0].onclick=()=>focusFrame(index-1);buttons[1].onclick=()=>focusFrame(index+1);buttons[2].onclick=()=>box.close();
box.onkeydown=e=>{if(e.key==='ArrowRight')focusFrame(index+1);if(e.key==='ArrowLeft')focusFrame(index-1)};
for(const el of [search,width,group])el.oninput=render;render();
</script></html>`);
console.log(out,pictures.length+' frames');
