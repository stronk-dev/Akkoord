// Label checks for bars and sheets (S37): a label is never cut off by its
// box, and a one-line control never breaks its label over two lines. Each
// export is the body of a function for p.ev() that returns the offenders
// (empty when all is well), with enough sizes to see why.

/** Clipped: every visible element inside `sel` whose content is wider than
 * its box (text cut off, with or without an ellipsis), or a button whose
 * lines run past its top or bottom. An element marked
 * data-trunc holds the person's own words (a song title, a device name),
 * which may end in an ellipsis because its control names them in full. */
export const clipped = sel => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[];
  for(const e of [root,...root.querySelectorAll('*')]){
    if(!e.getClientRects().length||e.closest('[hidden]')||e.closest('svg'))continue;
    const s=getComputedStyle(e);if(s.display==='inline'||s.display==='contents'||s.visibility==='hidden')continue;
    if(!e.textContent.trim()||e.clientWidth<=1||e.closest('[data-trunc]'))continue;
    if(e.scrollWidth>e.clientWidth+1)out.push((e.id||e.className||e.tagName)+':'+e.clientWidth+'<'+e.scrollWidth);
    else if(e.tagName==='BUTTON'&&e.scrollHeight>e.clientHeight+1){
      // Measure the content itself: an invisible ::after hit area (a 44 px
      // target around a smaller button) also raises scrollHeight.
      const r=document.createRange();r.selectNodeContents(e);const t=r.getBoundingClientRect(),b=e.getBoundingClientRect();
      if(t.bottom>b.bottom+1||t.top<b.top-1)out.push((e.id||e.className)+':h'+e.clientHeight+'<'+e.scrollHeight);
    }
  }
  return out`;

/** Wrapped: every visible button inside `sel` whose own text runs over more
 * than one line (each text node is measured on its own, so a title above a
 * small hint is fine). A button marked data-lines="2" was made for a label
 * of two lines (a text-only button in the two-row desk bar, S41). */
export const wrapped = sel => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[];
  for(const b of root.querySelectorAll('button')){
    if(!b.getClientRects().length||b.closest('[hidden]'))continue;
    const w=document.createTreeWalker(b,NodeFilter.SHOW_TEXT),max=+(b.dataset.lines||1);let n;
    while((n=w.nextNode())){
      if(!n.textContent.trim())continue;
      const r=document.createRange();r.selectNodeContents(n);
      const tops=new Set([...r.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top)));
      if(tops.size>max){out.push((b.id||b.className||b.dataset.a||'')+':'+n.textContent.trim()+':'+tops.size+' lines in '+Math.round(b.getBoundingClientRect().width));break}
    }
  }
  return out`;

/** The bar's controls with their width and the width their content asks
 * (diagnostics for a failing clipped() check). */
export const widths = sel => `const root=document.querySelector(${JSON.stringify(sel)});
  const ctl=[...root.querySelectorAll(':scope>*:not(#stageTools),#stageTools>*,#stageTools section>*')].filter(e=>e.getClientRects().length&&e.tagName!=='SECTION'&&e.tagName!=='H3');
  return 'strip '+root.clientWidth+'/'+root.scrollWidth+' '+ctl.map(e=>(e.id||e.className||e.tagName).slice(0,12)+'='+e.offsetWidth+(e.scrollWidth>e.clientWidth+1?'<'+e.scrollWidth:'')).join(' ')`;

/** Shortened, never cut (S44): every visible data-trunc element inside `sel`
 * (the person's own words, which clipped() skips). Its text must sit whole,
 * top to bottom, inside its own box and every box around it up to and
 * including its button; when it runs out sideways it must end in an ellipsis
 * on one line, with the full text in its control's tooltip or accessible
 * name. */
export const trunc = sel => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[];
  for(const e of root.querySelectorAll('[data-trunc]')){
    if(!e.getClientRects().length||e.closest('[hidden]'))continue;
    const s=getComputedStyle(e),txt=e.textContent.trim();if(!txt||s.visibility==='hidden'||s.display==='none')continue;
    const name=e.id||e.className||e.tagName,g=document.createRange();g.selectNodeContents(e);
    const t=g.getBoundingClientRect(),lines=new Set([...g.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top))).size;
    const ctl=e.closest('button,a,[role=button]');
    for(let a=e;a;a=a.parentElement){
      const r=a.getBoundingClientRect(),top=r.top+a.clientTop,bottom=top+a.clientHeight;
      const clips=a===e||a===ctl||getComputedStyle(a).overflowY!=='visible';
      if(clips&&(t.bottom>bottom+1||t.top<top-1)){out.push(name+':'+txt+': cut at '+(a.id||a.className||a.tagName)+' (text '+Math.round(t.top-top)+'..'+Math.round(t.bottom-top)+' of '+Math.round(bottom-top)+')');break}
      if(a===ctl)break;
    }
    if(e.scrollWidth>e.clientWidth+1){
      const full=ctl?[ctl.dataset.tip,ctl.title,ctl.getAttribute('aria-label')].filter(Boolean).join(' '):'';
      if(lines>1||s.textOverflow!=='ellipsis')out.push(name+':'+txt+': runs out sideways without an ellipsis on one line ('+lines+' lines)');
      if(!full.includes(txt))out.push(name+':'+txt+': shortened but not in full in the tooltip or name');
    }
  }
  return out`;

/** Whole words (S56): every visible word inside `sel` sits on one line. A
 * column too narrow for its text may wrap between words, never inside one
 * ("ingevoer|d"). Returns the broken words with their box's width. */
export const brokenWords = sel => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[],w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;
  while((n=w.nextNode())){
    const el=n.parentElement;if(!el||!el.getClientRects().length||el.closest('[hidden],svg,[data-trunc]'))continue;
    for(const m of n.textContent.matchAll(/\\S+/g)){
      const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);
      const tops=new Set([...r.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top)));
      if(tops.size>1)out.push(m[0]+' in '+(el.id||el.className||el.tagName)+' ('+Math.round(el.getBoundingClientRect().width)+'px)');
    }
  }
  return out`;

/** Joined (S64): two words from neighbouring boxes never run into each other.
 * In every visible flex or grid row inside `sel` (a history row's date and its
 * author), each pair of children with text that sits on the same line keeps
 * at least `min` px between the end of the one's text and the start of the
 * next's, so "(huidig)" never reads as one word with "Noor · Tekst". */
export const joined = (sel, min = 4) => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[],text=e=>{const r=document.createRange();r.selectNodeContents(e);return [...r.getClientRects()].filter(x=>x.width>0)};
  for(const e of [root,...root.querySelectorAll('*')]){
    if(!e.getClientRects().length||e.closest('[hidden]')||e.closest('svg'))continue;
    const d=getComputedStyle(e).display;if(!/flex|grid/.test(d))continue;
    const kids=[...e.children].filter(k=>k.getClientRects().length&&k.textContent.trim());
    for(let i=1;i<kids.length;i++){
      const a=text(kids[i-1]),b=text(kids[i]);if(!a.length||!b.length)continue;
      const l=a[a.length-1],f=b[0];
      if(f.top>=l.bottom-1||l.top>=f.bottom-1)continue; // not on the same line
      const gap=f.left>=l.left?f.left-l.right:l.left-f.right;
      if(gap<${min})out.push(kids[i-1].textContent.trim()+' | '+kids[i].textContent.trim()+': '+Math.round(gap)+' px');
    }
  }
  return out`;
