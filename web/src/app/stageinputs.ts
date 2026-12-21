// Presets for each instrument come from the same server function as the
// public stage plot. Converting a hand-drawn plan keeps handwritten channels.
export interface Ref { m:number; role:string; n:number }
export interface Input {
  ch:number; src?:string; who?:string; mic?:string; stand?:string; note?:string;
  src_ref?:Ref; edited?:boolean; out?:boolean;
}

export function stageInputs(defaults:Input[], manual:Input[]):Input[] {
  const taken=new Set(manual.map(l=>l.ch));
  let ch=1;
  return defaults.map(line=>{
    while (taken.has(ch)) ch++;
    return {...line,ch:ch++};
  }).concat(manual).sort((a,b)=>a.ch-b.ch);
}

export function channelsFor(lines:Input[], anchor:number, roles:string[]):string {
  return lines.filter(l=>l.src_ref && l.src_ref.m===anchor && roles.includes(l.src_ref.role) && !l.out && l.ch)
    .map(l=>l.ch).join(', ');
}
