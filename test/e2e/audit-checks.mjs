// What the audit crawler (audit-crawl.mjs) measures on a rendered page, and
// how it turns those measurements into findings. Pure helpers: the in-page
// probe as a source string, the pairwise configuration rows, the i18n
// catalogues and the severity guess. No browser here.
import { readFileSync } from 'node:fs';

// ---------------------------------------------------------------------------
// Configurations: width, theme, language, network, data, integrations.
// ---------------------------------------------------------------------------
export const LEVELS = {
  w: [390, 768, 1440, 1920],
  theme: ['light', 'dark'],
  lang: ['nl', 'en', 'de', 'fr'],
  net: ['online', 'offline'],
  data: ['full', 'empty'],
  prof: ['on', 'off', 'failing'],
};
export const HEIGHT = { 390: 844, 768: 1024, 1440: 900, 1920: 1080 };
export const BASE_WIDE = { w: 1440, theme: 'light', lang: 'nl', net: 'online', data: 'full', prof: 'on', base: true };
export const BASE_PHONE = { ...BASE_WIDE, w: 390 };
export const cfgKey = c => `${c.w}-${c.theme}-${c.lang}-${c.net}-${c.data}-${c.prof}${c.base ? '-base' : ''}`;

// An orthogonal array OA(16, 4^5, 2) over GF(4): rows (a, b), columns a, b,
// a+b, a+2b, a+3b. Every pair of levels of any two columns occurs exactly
// once. Two- and three-level factors fold onto a four-level column (x mod n),
// which keeps every pair covered at least once.
const ADD = (x, y) => x ^ y; // GF(4) addition
const MUL = [[0, 0, 0, 0], [0, 1, 2, 3], [0, 2, 3, 1], [0, 3, 1, 2]];
export function pairwiseRows() {
  const rows = [];
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
    const col = [a, b, ADD(a, b), ADD(a, MUL[2][b]), ADD(a, MUL[3][b])];
    // w and lang take the two free four-level columns; theme and net share one column's
    // two bits so that their own pair is covered too; data and prof take the last two.
    rows.push({
      w: LEVELS.w[col[0]], lang: LEVELS.lang[col[1]],
      theme: LEVELS.theme[col[2] & 1], net: LEVELS.net[col[2] >> 1],
      data: LEVELS.data[col[3] & 1], prof: LEVELS.prof[col[4] % 3],
    });
  }
  return rows;
}
/** Which pairs of factor levels the rows miss (empty when the rows are a covering array of strength 2). */
export function missingPairs(rows) {
  const keys = Object.keys(LEVELS), miss = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++)
    for (const x of LEVELS[keys[i]]) for (const y of LEVELS[keys[j]])
      if (!rows.some(r => r[keys[i]] === x && r[keys[j]] === y)) miss.push(`${keys[i]}=${x}·${keys[j]}=${y}`);
  return miss;
}

// ---------------------------------------------------------------------------
// Catalogues: raw keys, Dutch left in another language, English in Dutch.
// ---------------------------------------------------------------------------
export function catalogues(root = '.') {
  const read = l => JSON.parse(readFileSync(`${root}/web/i18n/${l}.json`, 'utf8'));
  const nl = read('nl'), other = { en: read('en'), de: read('de'), fr: read('fr') };
  const plain = s => typeof s === 'string' && !/[{}<]/.test(s) && s.trim().split(/\s+/).length >= 2 && s.trim().length >= 10;
  const keys = new Set(Object.keys(nl));
  // Sample content (the landing page's demo song, example names) can equal a band's own titles: not interface text.
  const sample = k => /sheetTitle|demo|sample|example|voorbeeld|placeholder/i.test(k);
  // Dutch text that should have been translated: the nl value, where lang's value differs or is missing.
  const dutchIn = {};
  for (const l of ['en', 'de', 'fr']) {
    const set = new Map();
    for (const [k, v] of Object.entries(nl)) if (plain(v) && !sample(k) && other[l][k] !== v) set.set(v.trim(), k);
    dutchIn[l] = set;
  }
  // English in the Dutch interface: en values that differ from the Dutch one.
  const englishInNl = new Map();
  const nlValues = new Set(Object.values(nl).map(v => String(v).trim()));
  for (const [k, v] of Object.entries(other.en)) if (plain(v) && !sample(k) && nl[k] !== v && !nlValues.has(v.trim())) englishInNl.set(v.trim(), k);
  return { keys, dutchIn, englishInNl };
}

// ---------------------------------------------------------------------------
// The in-page probe. One evaluation returns everything a state needs.
// ---------------------------------------------------------------------------
export const PROBE = String.raw`
const OUT={};
const shown=e=>{if(!e||!e.isConnected)return false;const r=e.getClientRects();if(!r.length)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&+s.opacity!==0&&!e.closest('[hidden],[inert]')};
const view=document.querySelector('.view.active');
OUT.view=view?.id||'';
OUT.path=location.pathname+location.search;
OUT.lang=document.documentElement.lang;
OUT.ready=document.body?.dataset.ready||'';
OUT.title=document.title;
const scope=document.querySelector('dialog[open]')||view||document.body;
const desc=e=>{if(!e)return '';let s=e.tagName.toLowerCase();if(e.id)s+='#'+e.id;else if(e.classList.length)s+='.'+[...e.classList].slice(0,2).join('.');
  const t=(e.getAttribute('aria-label')||e.innerText||e.value||'').replace(/\s+/g,' ').trim().slice(0,40);return t?s+' "'+t+'"':s};
// Horizontal overflow: the document, and elements that stick out of the viewport.
const sw=document.scrollingElement.scrollWidth;
OUT.docOverflow=sw>innerWidth+1?sw-innerWidth:0;
OUT.overflow=[];
{let seen=0;for(const e of (view||document.body).querySelectorAll('*')){if(OUT.overflow.length>=6||++seen>5000)break;
  if(!shown(e))continue;const r=e.getBoundingClientRect();if(r.width<4||r.height<4)continue;
  if(r.right>innerWidth+2&&r.left<innerWidth){let clip=false;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a);if(/(auto|scroll|hidden|clip)/.test(s.overflowX)){const q=a.getBoundingClientRect();if(q.right<=innerWidth+2){clip=true;break}}}
    if(!clip&&!e.closest('.pop,[role=menu],dialog:not([open])'))OUT.overflow.push(desc(e)+' right='+Math.round(r.right))}}}
// Visible text nodes: words for the catalogue checks, ISO dates, contrast.
const texts=new Set(),iso=[],els=new Set();
const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n,count=0;
while((n=w.nextNode())&&count<2500){const s=n.textContent.replace(/\s+/g,' ').trim();if(!s)continue;const e=n.parentElement;
  if(!e||e.closest('script,style,noscript,template,code,pre,textarea,#toast')||!shown(e))continue;count++;
  if(s.length<=300)texts.add(s);
  if(/\b\d{4}-\d{2}-\d{2}\b/.test(s)&&!e.closest('input,[contenteditable]'))iso.push(s.slice(0,80));
  if(els.size<500)els.add(e)}
for(const e of document.querySelectorAll('[aria-label],[title],input[placeholder]')){if(texts.size>1500)break;if(!shown(e))continue;
  for(const a of ['aria-label','title','placeholder']){const v=e.getAttribute(a);if(v&&v.length<=200)texts.add(v.trim())}}
OUT.texts=[...texts].slice(0,1500);OUT.iso=[...new Set(iso)].slice(0,8);
// Contrast (WCAG AA): text colour over the first opaque background up the tree.
const cv=document.createElement('canvas');cv.width=cv.height=1;const cx=cv.getContext('2d',{willReadFrequently:true});const cache=new Map();
const rgba=c=>{if(cache.has(c))return cache.get(c);cx.clearRect(0,0,1,1);cx.fillStyle='#000';cx.fillStyle=c;cx.fillRect(0,0,1,1);const d=cx.getImageData(0,0,1,1).data;
  const v=[d[0],d[1],d[2],c==='transparent'?0:d[3]/255];cache.set(c,v);return v};
const lum=([r,g,b])=>{const f=x=>{x/=255;return x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4};return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b)};
const over=(t,b)=>[0,1,2].map(i=>t[i]*t[3]+b[i]*(1-t[3])).concat(1);
const dark=matchMedia('(prefers-color-scheme: dark)').matches&&getComputedStyle(document.documentElement).colorScheme.includes('dark');
const canvasBg=dark?[18,18,18,1]:[255,255,255,1];
// A hatch (a repeating gradient that tiles the box) counts with every colour
// stop over its own background colour, and the worst stop decides. A plain
// gradient (a fade, a drawn rule), a sized single tile or an image stays
// unknown: where it lies under the words is not known here.
const split=(v,sep)=>{const out=[];let d=0,cur='';for(const ch of v){if(ch==='(')d++;if(ch===')')d--;if(d===0&&ch===sep){out.push(cur.trim());cur='';continue}cur+=ch}if(cur.trim())out.push(cur.trim());return out};
const gstops=(img,q)=>{if(/url\(/.test(img)||/no-repeat/.test(q.backgroundRepeat))return null;const out=[];
  for(const layer of split(img,',')){const m=layer.match(/^repeating-[a-z-]*gradient\((.*)\)$/s);if(!m)return null;
    for(const arg of split(m[1],','))for(const tok of split(arg,' '))if(CSS.supports('color',tok))out.push(rgba(tok))}
  return out.length?out:null};
OUT.contrast=[];OUT.contrastChecked=0;
for(const e of els){if(e.closest('[disabled],[aria-disabled=true],.sr-only,[aria-hidden=true]'))continue;
  const s=getComputedStyle(e);let fg0=rgba(s.color);let op=1;let layers=[];let unknown=false;
  for(let a=e;a;a=a.parentElement){const q=getComputedStyle(a);op*=+q.opacity;
    const b=rgba(q.backgroundColor);const img=q.backgroundImage&&q.backgroundImage!=='none'?gstops(q.backgroundImage,q):[];
    if(img===null){unknown=true;break}
    if(img.length)layers.push({b,stops:img});else if(b[3]>0)layers.push({b});
    if(b[3]>=0.99)break}
  if(unknown)continue;
  let bgset=[canvasBg];for(const l of layers.reverse()){bgset=bgset.map(x=>over(l.b,x));if(l.stops)bgset=bgset.flatMap(x=>l.stops.map(t=>over(t,x)))}
  let ratio=Infinity;
  for(const bg of bgset){const fg=over([fg0[0],fg0[1],fg0[2],fg0[3]*op],bg);const L1=lum(fg),L2=lum(bg);ratio=Math.min(ratio,(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05))}
  const size=parseFloat(s.fontSize),bold=+s.fontWeight>=700,large=size>=24||(bold&&size>=18.66);
  OUT.contrastChecked++;
  if(ratio<(large?3:4.5)&&OUT.contrast.length<8)OUT.contrast.push({text:(e.innerText||'').replace(/\s+/g,' ').trim().slice(0,40),ratio:Math.round(ratio*100)/100,fg:s.color,el:desc(e).slice(0,50)})}
// Empty lists without a message.
OUT.empty=[];
for(const e of (view||document.body).querySelectorAll('ul,ol,tbody,[role=list],[role=listbox]')){if(OUT.empty.length>=5)break;
  if(e.children.length||e.closest('[hidden],dialog:not([open]),.pop,template'))continue;const host=e.parentElement;if(!host||!shown(host))continue;
  const rest=[...host.childNodes].filter(x=>x!==e).map(x=>x.textContent||'').join(' ').trim();
  if(rest.length<3||/^[^.!?]{0,40}$/.test(rest)&&host.querySelector('h1,h2,h3,h4,summary'))OUT.empty.push(desc(e)+' in '+desc(host))}
// Tap targets below 44x44 (inline links in running text are exempt). A control
// owns a 44x44 square when every point of it (sampled every 4 px) hits the
// control, a child of it or its label: its own box, padding, a transparent
// ::before/::after or a wrapping label all count, a neighbour on top does not
// (the method of targets.mjs, with a few candidate squares instead of a full
// scan). Past the screen edge counts as the control's; a control behind an
// open modal dialog is inert and not measured. Scroll positions are put back
// afterwards.
const TAP='a[href],button,input:not([type=hidden]),select,summary,[role=button],[role=tab],[role=switch],[role=checkbox],[role=menuitem],[role=option]';
OUT.taps=0;OUT.tapSamples=[];
{const scrolled=new Map();const keep=e=>{for(let a=e.parentElement;a;a=a.parentElement)if(!scrolled.has(a)&&(a.scrollTop||a.scrollLeft||a.scrollHeight>a.clientHeight||a.scrollWidth>a.clientWidth))scrolled.set(a,[a.scrollTop,a.scrollLeft])};
const owns=(e,h)=>{if(!h)return false;if(h===e||e.contains(h))return true;const l=h.closest('label');return !!l&&(l.control===e||l.contains(e))};
const square=(e,x0,y0)=>{for(let y=0;y<=44;y+=4)for(let x=0;x<=44;x+=4){const px=x0+Math.min(x,43),py=y0+Math.min(y,43);if(px<0||py<0||px>=innerWidth||py>=innerHeight)continue;if(!owns(e,document.elementFromPoint(px,py)))return false}return true};
const own=e=>{keep(e);e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect();if(r.right<=0||r.left>=innerWidth||r.bottom<=0||r.top>=innerHeight)return true;
  const cx=r.left+r.width/2-22,cy=r.top+r.height/2-22;
  for(const [x,y] of [[cx,cy],[r.left,cy],[r.right-44,cy],[cx,r.top],[cx,r.bottom-44]])if(square(e,x,y))return true;return false};
const modal=document.querySelector(':modal');
for(const e of document.querySelectorAll(TAP)){if(!shown(e)||e.closest('dialog:not([open])'))continue;const r=e.getBoundingClientRect();if(r.width>=44&&r.height>=44)continue;if(r.width===0||r.height===0)continue;
  if(getComputedStyle(e).pointerEvents==='none'||e.disabled||(modal&&!modal.contains(e)))continue; // behind a modal dialog: inert
  if(e.matches('.verloop .vlb'))continue; // a block of the set's tempo curve: its width is the song's duration (WCAG 2.5.8, essential)
  if(e.tagName==='A'){const p=e.parentElement;if(p&&/^(P|LI|SPAN|DD|TD|SMALL|LABEL)$/.test(p.tagName)&&(p.textContent||'').trim().length>(e.textContent||'').trim().length+8)continue}
  if(/^(checkbox|radio)$/.test(e.type||'')){const l=e.closest('label');if(l){const q=l.getBoundingClientRect();if(q.width>=44&&q.height>=44)continue}}
  if(e.tagName==='INPUT'||e.tagName==='SELECT'){if(r.height>=44)continue}
  if(own(e))continue;
  OUT.taps++;if(OUT.tapSamples.length<6)OUT.tapSamples.push(desc(e)+' '+Math.round(r.width)+'x'+Math.round(r.height))}
for(const [a,[t,l]] of scrolled){a.scrollTop=t;a.scrollLeft=l}}
// Links: same-origin paths to visit, external hosts to list.
OUT.links=[];OUT.external=[];
for(const a of document.querySelectorAll('a[href]')){const h=a.getAttribute('href');if(!h||h.startsWith('#')||/^(mailto|tel|javascript|blob|data):/.test(h))continue;
  try{const u=new URL(h,location.href);if(u.origin===location.origin)OUT.links.push(u.pathname+u.search);else OUT.external.push(u.host)}catch{}}
OUT.links=[...new Set(OUT.links)].slice(0,200);OUT.external=[...new Set(OUT.external)];
// Markers that must never reach this role: the whole document, scripts and attributes included.
const html=document.documentElement.outerHTML.toLowerCase();
OUT.markers=(window.__auditMarkers||[]).filter(m=>html.includes(m.toLowerCase()));
OUT.bodyText=(document.body?.innerText||'').trim().length;
OUT.focusable=[...(view||document.body).querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[tabindex]:not([tabindex="-1"])')].filter(shown).length;
return OUT;
`;

// The candidates for safe actions in the active view (or open dialog), marked
// with data-audit-act so the crawler can click them one by one.
export const ACTIONS = String.raw`
const shown=e=>{if(!e||!e.isConnected)return false;const r=e.getClientRects();if(!r.length)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&+s.opacity!==0&&!e.closest('[hidden],[inert]')};
const scope=document.querySelector('dialog[open]')||document.querySelector('.view.active')||document.body;
const BAD=new RegExp(PATTERN,'i');
const out=[];let i=0;
for(const e of scope.querySelectorAll('button,summary,[role=tab],[role=button],[role=menuitem],[aria-expanded],[aria-haspopup],a[href^="#"]')){
  if(!shown(e)||e.disabled||e.closest('nav.rail'))continue;
  const label=[e.getAttribute('aria-label'),e.innerText,e.title,e.id,...Object.entries(e.dataset||{}).map(([k,v])=>k+'='+v)].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
  const kind=e.matches('summary')?'details':e.matches('[role=tab]')?'tab':e.hasAttribute('aria-expanded')||e.hasAttribute('aria-haspopup')?'toggle':'button';
  if(BAD.test(label)||(e.type==='submit'&&e.form)){out.push({skip:true,label:label.slice(0,60),kind});continue}
  e.dataset.auditAct=String(++i);out.push({i,label:label.slice(0,60),kind})}
return out;
`;
// Labels and data attributes that mean a change, a message to someone or a
// way out: never clicked in the safe pass. Mutating requests are blocked as
// well, so a missed word only costs a blocked request.
export const DESTRUCTIVE = String.raw`verwijder|delete|remove|wis\b|wissen|leeg|leave|verlaat|vertrek|afscheid|stop|annuleer|cancel|archiveer|archive|betaal|pay|uitnodig|invite|afmeld|uitlog|log ?uit|logout|signout|reset|herstel|restore|blokkeer|block|meld|report|accepte|accept|weiger|decline|toelat|admit|bevestig|confirm|koppel|connect|disconnect|verbind|stuur|send|verstuur|deel\b|delen|share|publice|publish|uitbreng|release|opslaan|bewaar|save|toevoeg|voeg toe|add\b|maak|create|nieuw|new\b|opneem|opnemen|record|upload|import|live|start|speel|play|afspelen|pauze|pause|kan\b|kan niet|misschien|maybe|^ja\b|^nee\b|aanmeld|join|volg|follow|lid worden|overdragen|transfer|machine|token|wachtwoord|password|passkey|sleutel|download|export|print|afdruk|kopieer|copy|ics|agenda-link|feed|abonneer|subscribe|melding|notif|push|install|camera|micro|tuner|stemapparaat|metronoom|klik|vol scherm|fullscreen`;

// ---------------------------------------------------------------------------
// Severity guess (AUDIT-PLAN §5): blocker, high, medium, low, polish, info.
// ---------------------------------------------------------------------------
export const SEVERITY = {
  'lyric-leak': 'blocker', 'private-leak': 'blocker',
  'exception': 'high', 'http-5xx': 'high', 'access-unexpected': 'high', 'render-blank': 'high',
  'console-error': 'medium', 'slow-ready': 'medium', 'http-4xx': 'medium', 'request-failed': 'medium', 'dead-link': 'medium', 'overflow': 'medium',
  'contrast': 'medium', 'raw-key': 'medium', 'dutch-untranslated': 'medium', 'english-in-nl': 'medium', 'iso-date': 'medium',
  'keyboard-unreached': 'medium', 'no-focus-ring': 'medium', 'tap-target': 'medium', 'action-error': 'medium', 'offline-blank': 'medium',
  'empty-state': 'low', 'access-missing': 'low', 'lang-mismatch': 'low', 'action-overflow': 'low',
  'action-mutates': 'info', 'refused': 'info', 'external-host': 'info', 'destructive-run': 'info',
};
// Width matters for the guess: overflow or tap targets in a rare configuration are low.
export function severity(type, cfg) {
  const s = SEVERITY[type] || 'low';
  if ((type === 'overflow' || type === 'contrast') && cfg && ![390, 1440].includes(cfg.w)) return 'low';
  return s;
}
export const RANK = { blocker: 0, high: 1, medium: 2, low: 3, polish: 4, info: 5 };
