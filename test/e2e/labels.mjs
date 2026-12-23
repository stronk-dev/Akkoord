// Label checks for bars and sheets (S37): a label is never cut off by its
// box, and a one-line control never breaks its label over two lines. Each
// export is the body of a function for p.ev() that returns the offenders
// (empty when all is well), with enough sizes to see why.

/** Clipped: every visible element inside `sel` whose content is wider than
 * its box (text cut off, with or without an ellipsis). */
export const clipped = sel => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[];
  for(const e of [root,...root.querySelectorAll('*')]){
    if(!e.getClientRects().length||e.closest('[hidden]')||e.closest('svg'))continue;
    const s=getComputedStyle(e);if(s.display==='inline'||s.display==='contents'||s.visibility==='hidden')continue;
    if(!e.textContent.trim())continue;
    if(e.scrollWidth>e.clientWidth+1)out.push({id:e.id||e.className||e.tagName,text:e.textContent.trim().slice(0,40),box:e.clientWidth,content:e.scrollWidth});
  }
  return out`;

/** Wrapped: every visible button inside `sel` whose own text runs over more
 * than one line (each text node is measured on its own, so a title above a
 * small hint is fine). */
export const wrapped = sel => `const root=document.querySelector(${JSON.stringify(sel)});if(!root)return ['no '+${JSON.stringify(sel)}];
  const out=[];
  for(const b of root.querySelectorAll('button')){
    if(!b.getClientRects().length||b.closest('[hidden]'))continue;
    const w=document.createTreeWalker(b,NodeFilter.SHOW_TEXT);let n;
    while((n=w.nextNode())){
      if(!n.textContent.trim())continue;
      const r=document.createRange();r.selectNodeContents(n);
      const tops=new Set([...r.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top)));
      if(tops.size>1){out.push({id:b.id||b.className||b.dataset.a||'',text:n.textContent.trim(),lines:tops.size,width:Math.round(b.getBoundingClientRect().width)});break}
    }
  }
  return out`;
