// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.
// Added after the port: a grip may carry its instrument (`i`, instrument.ts) and then
// has that many strings. Codes without it are guitar and decode exactly as before.
import { INSTRUMENTS } from './instrument.ts';
const NS=i=>INSTRUMENTS.find(x=>x.id===i&&x.id!=='guitar')?.midi.length;

const enc=o=>'AK1:'+btoa(unescape(encodeURIComponent(JSON.stringify(o))));
function dec(t){t=t.trim().replace(/^AK1:/,'');return JSON.parse(decodeURIComponent(escape(atob(t))))}
function clean(s){const ch=(Array.isArray(s.chords)?s.chords:[]).slice(0,200).map(c=>{const n=NS(c.i),S=[...Array(n||6).keys()],o={n:String(c.n||'').replace(/[\u0000-\u001f]/g,'').slice(0,30),b:Math.max(1,Math.min(24,+c.b||1)),
  f:S.map(i=>{const v=+(c.f||[])[i];return Number.isFinite(v)?Math.max(-1,Math.min(24,Math.round(v))):-1}),
  g:S.map(i=>{const v=+(c.g||[])[i];return v>=0&&v<=5?Math.round(v):0})};if(n)o.i=c.i;return o});return{name:String(s.name||'Gedeelde set').replace(/[\u0000-\u001f]/g,'').slice(0,60),chords:ch}}
const pack=s=>[s.name,...s.chords.map(c=>[c.n,c.b,c.f.map(f=>f<0?'x':f.toString(36)).join(''),c.g.join(''),...(c.i?[c.i]:[])].join('\u0001'))].join('\u0002');
function unpack(t){const[name,...cs]=t.split('\u0002');return{name,chords:cs.map(x=>{const[n,b,f,g,i]=x.split('\u0001');const o={n,b:+b,f:[...(f||'')].map(ch=>ch==='x'?-1:parseInt(ch,36)),g:[...(g||'')].map(Number)};if(i)o.i=i;return o})}}
async function z(b,on){const cs=on?new CompressionStream('deflate-raw'):new DecompressionStream('deflate-raw');return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(cs)).arrayBuffer())}
const hex=b=>[...b].map(x=>x.toString(16).padStart(2,'0')).join('');
const unhex=h=>new Uint8Array(h.match(/../g).map(x=>parseInt(x,16)));
async function enc2(s){let b=new TextEncoder().encode(pack(clean(s))),p='ak2-';
  if(globalThis.CompressionStream){try{b=await z(b,1);p='ak2z-'}catch(e){}}return p+hex(b)}
async function dec2(t){t=t.trim();const i=t.indexOf('#');if(i>=0)t=t.slice(i+1);t=decodeURIComponent(t).trim();
  if(/^AK1:/.test(t))return dec(t);const m=/^ak2(z?)-((?:[0-9a-f]{2})+)$/i.exec(t);if(!m)throw new Error('code');
  let b=unhex(m[2]);if(m[1])b=await z(b,0);return unpack(new TextDecoder().decode(b))}

export { enc, dec, clean, pack, unpack, hex, unhex, enc2, dec2 };
