// akkoord-mascot.js — the Akkoord pick as a web component.
// <akkoord-mascot state="idle" follow></akkoord-mascot>
// states: idle | strum (loading) | nod (approved: "Akkoord!") | shake (error/conflict) | sing (stage mode) | wink (hover)
// el.play('nod')            -> plays a one-shot state, then returns to the attribute state
// el.play('strum', 0)       -> stays until el.play('idle')
// Respects prefers-reduced-motion. No dependencies.
const SVG=`<svg part="svg" viewBox="0 0 256 256" role="img" aria-label="Akkoord"><defs><clipPath id="pk"><path d="M128 234 C110 234 42 154 28 106 C14 56 58 22 128 22 C198 22 242 56 228 106 C214 154 146 234 128 234 Z"/></clipPath></defs><g id="body"><g transform="translate(24 48) scale(.81)"><g clip-path="url(#pk)"><polygon points="36.9,138.3 54.6,123.7 60.2,174.4" fill="#9e2d21" stroke="#9e2d21" stroke-width="0.7" stroke-linejoin="round"/><polygon points="187.5,87.8 176.9,155.3 134.0,100.3" fill="#f0943d" stroke="#f0943d" stroke-width="0.7" stroke-linejoin="round"/><polygon points="176.9,155.3 219.1,138.3 195.8,174.4" fill="#eb8335" stroke="#eb8335" stroke-width="0.7" stroke-linejoin="round"/><polygon points="219.1,138.3 176.9,155.3 187.5,87.8" fill="#f0913a" stroke="#f0913a" stroke-width="0.7" stroke-linejoin="round"/><polygon points="176.9,155.3 97.1,136.6 134.0,100.3" fill="#d8602a" stroke="#d8602a" stroke-width="0.7" stroke-linejoin="round"/><polygon points="97.1,136.6 176.9,155.3 115.5,176.4" fill="#dc652b" stroke="#dc652b" stroke-width="0.7" stroke-linejoin="round"/><polygon points="54.6,123.7 97.1,136.6 60.2,174.4" fill="#c84d28" stroke="#c84d28" stroke-width="0.7" stroke-linejoin="round"/><polygon points="97.1,136.6 115.5,176.4 60.2,174.4" fill="#b94026" stroke="#b94026" stroke-width="0.7" stroke-linejoin="round"/><polygon points="115.5,176.4 86.7,207.3 60.2,174.4" fill="#a43122" stroke="#a43122" stroke-width="0.7" stroke-linejoin="round"/><polygon points="149.2,196.4 176.9,155.3 195.8,174.4" fill="#ce5429" stroke="#ce5429" stroke-width="0.7" stroke-linejoin="round"/><polygon points="176.9,155.3 149.2,196.4 115.5,176.4" fill="#b63e25" stroke="#b63e25" stroke-width="0.7" stroke-linejoin="round"/><polygon points="97.1,136.6 98.8,64.9 134.0,100.3" fill="#e3702d" stroke="#e3702d" stroke-width="0.7" stroke-linejoin="round"/><polygon points="98.8,64.9 97.1,136.6 54.6,123.7" fill="#dc652b" stroke="#dc652b" stroke-width="0.7" stroke-linejoin="round"/><polygon points="153.1,52.0 187.5,87.8 134.0,100.3" fill="#ef8d39" stroke="#ef8d39" stroke-width="0.7" stroke-linejoin="round"/><polygon points="98.8,64.9 153.1,52.0 134.0,100.3" fill="#f3a44a" stroke="#f3a44a" stroke-width="0.7" stroke-linejoin="round"/><polygon points="153.1,52.0 98.8,64.9 128.0,15.6" fill="#f29e45" stroke="#f29e45" stroke-width="0.7" stroke-linejoin="round"/><polygon points="36.9,138.3 22.0,104.7 54.6,123.7" fill="#ac3724" stroke="#ac3724" stroke-width="0.7" stroke-linejoin="round"/><polygon points="234.0,104.7 187.5,87.8 235.8,75.1" fill="#f3a64c" stroke="#f3a64c" stroke-width="0.7" stroke-linejoin="round"/><polygon points="234.0,104.7 219.1,138.3 187.5,87.8" fill="#f7bf6a" stroke="#f7bf6a" stroke-width="0.7" stroke-linejoin="round"/><polygon points="169.3,207.3 149.2,196.4 195.8,174.4" fill="#d65d2a" stroke="#d65d2a" stroke-width="0.7" stroke-linejoin="round"/><polygon points="111.1,231.1 86.7,207.3 115.5,176.4" fill="#b13a24" stroke="#b13a24" stroke-width="0.7" stroke-linejoin="round"/><polygon points="149.2,196.4 111.1,231.1 115.5,176.4" fill="#b33c25" stroke="#b33c25" stroke-width="0.7" stroke-linejoin="round"/><polygon points="98.8,64.9 87.1,19.8 128.0,15.6" fill="#f0913b" stroke="#f0913b" stroke-width="0.7" stroke-linejoin="round"/><polygon points="168.9,19.8 153.1,52.0 128.0,15.6" fill="#f6ba62" stroke="#f6ba62" stroke-width="0.7" stroke-linejoin="round"/><polygon points="169.3,207.3 144.9,231.1 149.2,196.4" fill="#b63e25" stroke="#b63e25" stroke-width="0.7" stroke-linejoin="round"/><polygon points="111.1,231.1 144.9,231.1 128.0,240.4" fill="#82231d" stroke="#82231d" stroke-width="0.7" stroke-linejoin="round"/><polygon points="144.9,231.1 111.1,231.1 149.2,196.4" fill="#ba4126" stroke="#ba4126" stroke-width="0.7" stroke-linejoin="round"/><polygon points="56.6,55.0 87.1,19.8 98.8,64.9" fill="#ed8937" stroke="#ed8937" stroke-width="0.7" stroke-linejoin="round"/><polygon points="31.5,50.4 56.6,55.0 20.2,75.1" fill="#d45b2a" stroke="#d45b2a" stroke-width="0.7" stroke-linejoin="round"/><polygon points="56.6,55.0 98.8,64.9 54.6,123.7" fill="#e97e33" stroke="#e97e33" stroke-width="0.7" stroke-linejoin="round"/><polygon points="56.6,55.0 22.0,104.7 20.2,75.1" fill="#c64a28" stroke="#c64a28" stroke-width="0.7" stroke-linejoin="round"/><polygon points="22.0,104.7 56.6,55.0 54.6,123.7" fill="#e16a2b" stroke="#e16a2b" stroke-width="0.7" stroke-linejoin="round"/><polygon points="153.1,52.0 207.1,47.7 187.5,87.8" fill="#f6b960" stroke="#f6b960" stroke-width="0.7" stroke-linejoin="round"/><polygon points="207.1,47.7 224.5,50.4 235.8,75.1" fill="#f9d58b" stroke="#f9d58b" stroke-width="0.7" stroke-linejoin="round"/><polygon points="187.5,87.8 207.1,47.7 235.8,75.1" fill="#f7bd67" stroke="#f7bd67" stroke-width="0.7" stroke-linejoin="round"/><polygon points="54.4,31.7 56.6,55.0 31.5,50.4" fill="#e87d32" stroke="#e87d32" stroke-width="0.7" stroke-linejoin="round"/><polygon points="56.6,55.0 54.4,31.7 87.1,19.8" fill="#ea8134" stroke="#ea8134" stroke-width="0.7" stroke-linejoin="round"/><polygon points="168.9,19.8 201.6,31.7 153.1,52.0" fill="#f6b65c" stroke="#f6b65c" stroke-width="0.7" stroke-linejoin="round"/><polygon points="201.6,31.7 207.1,47.7 153.1,52.0" fill="#f9d58b" stroke="#f9d58b" stroke-width="0.7" stroke-linejoin="round"/><polygon points="207.1,47.7 201.6,31.7 224.5,50.4" fill="#f9cd7f" stroke="#f9cd7f" stroke-width="0.7" stroke-linejoin="round"/></g><g id="cheeks" opacity="0"><ellipse cx="78" cy="140" rx="10" ry="6" fill="#e8563a" opacity=".45"/><ellipse cx="178" cy="140" rx="10" ry="6" fill="#e8563a" opacity=".45"/></g><g id="look"><g id="eyes"><g class="eye"><circle cx="98" cy="112" r="15" fill="#0b1117"/><circle cx="103" cy="106" r="4" fill="#fbeccb"/></g><g class="eye"><circle cx="158" cy="112" r="15" fill="#0b1117"/><circle cx="163" cy="106" r="4" fill="#fbeccb"/></g></g><g id="happy"><path d="M84 116 q14 -16 28 0" stroke="#0b1117" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M144 116 q14 -16 28 0" stroke="#0b1117" stroke-width="6" stroke-linecap="round" fill="none"/></g><g id="wink"><g class="eye"><circle cx="98" cy="112" r="15" fill="#0b1117"/><circle cx="103" cy="106" r="4" fill="#fbeccb"/></g><path d="M144 114 q14 -12 28 0" stroke="#0b1117" stroke-width="6" stroke-linecap="round" fill="none"/></g></g><path id="smile" d="M110 134 h36 a18 18 0 0 1 -36 0 z" fill="#0b1117"/><path id="frown" d="M112 150 q16 -14 32 0" stroke="#0b1117" stroke-width="6" stroke-linecap="round" fill="none"/><g id="o"><ellipse cx="128" cy="146" rx="12" ry="15" fill="#0b1117"/><ellipse cx="128" cy="153" rx="7" ry="5" fill="#c2453a"/></g></g><g id="note"><g transform="translate(134 70) rotate(22) scale(1.15)"><polygon points="15.6,-1.9 7.3,9.8 -3,-3" fill="#8cc26a" stroke="#8cc26a" stroke-width=".6"/><polygon points="7.3,9.8 -8.2,11.7 -3,-3" fill="#6aa84f" stroke="#6aa84f" stroke-width=".6"/><polygon points="-8.2,11.7 -15.6,1.9 -3,-3" fill="#4f8a3c" stroke="#4f8a3c" stroke-width=".6"/><polygon points="-15.6,1.9 -7.3,-9.8 -3,-3" fill="#3d7330" stroke="#3d7330" stroke-width=".6"/><polygon points="-7.3,-9.8 8.2,-11.7 -3,-3" fill="#4f8a3c" stroke="#4f8a3c" stroke-width=".6"/><polygon points="8.2,-11.7 15.6,-1.9 -3,-3" fill="#6aa84f" stroke="#6aa84f" stroke-width=".6"/><polygon points="11,-4 16,-4 16,-60 11,-60" fill="#3d7330"/><polygon points="16,-60 16,-46 35,-32 33,-48" fill="#6aa84f"/><polygon points="16,-46 35,-32 31,-23 16,-36" fill="#4f8a3c"/></g></g></g></svg>`;
const NOTE='<svg viewBox="-20 -70 60 80" width="100%"><polygon points="11,-4 16,-4 16,-60 11,-60" fill="#3d7330"/><polygon points="16,-60 16,-46 35,-32 33,-48" fill="#6aa84f"/><ellipse cx="0" cy="0" rx="16" ry="12" fill="#4f8a3c" transform="rotate(-20)"/></svg>';
const CSS=`
:host{display:inline-block;position:relative;width:64px;aspect-ratio:1;contain:layout}
svg{width:100%;height:100%;display:block;overflow:visible}
#body,#note,.eye,#smile,#o,#look{transform-box:fill-box}
#body{transform-origin:50% 90%;animation:float 3.2s ease-in-out infinite}
#note{transform-origin:15% 100%;animation:sway 2.6s ease-in-out infinite}
#look{transition:transform .15s}
.eye{transform-origin:50% 50%}
#happy,#wink,#frown,#o,#cheeks{opacity:0;transition:opacity .12s}
#smile{transform-origin:50% 20%;transition:opacity .12s,transform .2s}
:host(.blink) #eyes .eye{animation:blink .18s ease-in-out}
@keyframes float{50%{transform:translateY(-3%)}}
@keyframes sway{50%{transform:rotate(-8deg)}}
@keyframes blink{50%{transform:scaleY(.1)}}
/* strum: loading */
:host([data-s=strum]) #body{animation:strum .32s ease-in-out infinite}
:host([data-s=strum]) #note{animation:sway .32s ease-in-out infinite}
@keyframes strum{0%,100%{transform:rotate(-10deg)}50%{transform:rotate(10deg) translateY(2%)}}
/* nod: akkoord! */
:host([data-s=nod]) #body{animation:nod .5s ease-in-out 2}
:host([data-s=nod]) #note{animation:hop .5s ease-in-out 2}
:host([data-s=nod]) #eyes{opacity:0}:host([data-s=nod]) #happy,:host([data-s=nod]) #cheeks{opacity:1}
:host([data-s=nod]) #smile{transform:scale(1.25)}
@keyframes nod{40%{transform:translateY(4%) scaleY(.94)}70%{transform:translateY(-4%)}}
@keyframes hop{40%{transform:rotate(10deg)}70%{transform:rotate(-14deg) translateY(-6%)}}
/* shake: error / conflict */
:host([data-s=shake]) #body{animation:shake .45s ease-in-out 2}
:host([data-s=shake]) #note{animation:droop 1s ease forwards}
:host([data-s=shake]) #smile{opacity:0}:host([data-s=shake]) #frown{opacity:1}
@keyframes shake{20%{transform:rotate(-9deg)}40%{transform:rotate(8deg)}60%{transform:rotate(-6deg)}80%{transform:rotate(4deg)}}
@keyframes droop{to{transform:rotate(40deg) translateY(4%)}}
/* sing: stage mode */
:host([data-s=sing]) #smile{opacity:0}:host([data-s=sing]) #o{opacity:1;animation:sing .45s ease-in-out infinite;transform-origin:50% 30%}
:host([data-s=sing]) #body{animation:float 1s ease-in-out infinite}
:host([data-s=sing]) #note{animation:sway .5s ease-in-out infinite}
@keyframes sing{50%{transform:scaleY(.65)}}
/* wink: hover */
:host([data-s=wink]) #eyes{opacity:0}:host([data-s=wink]) #wink,:host([data-s=wink]) #cheeks{opacity:1}
:host([data-s=wink]) #note{animation:hop .6s ease-in-out 1}
.fly{position:absolute;left:48%;top:30%;width:28%;pointer-events:none;animation:fly 1.6s ease-out forwards}
@keyframes fly{0%{opacity:0;transform:translate(0,0) scale(.5)}15%{opacity:1}100%{opacity:0;transform:translate(var(--dx),-260%) scale(1.1) rotate(var(--r))}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
const DUR={nod:1100,shake:1600,wink:700,sing:3200,strum:2400};
class AkkoordMascot extends HTMLElement{
  static observedAttributes=['state'];
  constructor(){super();const r=this.attachShadow({mode:'open'});r.innerHTML=`<style>${CSS}</style>${SVG}`;
    this.look=r.getElementById('look');this.reduce=matchMedia('(prefers-reduced-motion:reduce)').matches}
  connectedCallback(){this.dataset.s=this.getAttribute('state')||'idle';this._blink();
    if(this.hasAttribute('follow')){this._pm=e=>this._follow(e);addEventListener('pointermove',this._pm)}
    this.addEventListener('pointerenter',()=>{if((this.dataset.s||'idle')==='idle')this.play('wink')})}
  disconnectedCallback(){clearTimeout(this._bt);clearTimeout(this._t);clearInterval(this._si);if(this._pm)removeEventListener('pointermove',this._pm)}
  attributeChangedCallback(){if(!this._t)this.dataset.s=this.getAttribute('state')||'idle'}
  get base(){return this.getAttribute('state')||'idle'}
  play(s,ms){clearTimeout(this._t);this._t=null;clearInterval(this._si);
    delete this.dataset.s;void this.offsetWidth;this.dataset.s=s;
    if(s==='nod')this.burst(5);if(s==='sing'){this.burst(2);this._si=setInterval(()=>this.burst(1),500)}
    const d=ms===undefined?DUR[s]:ms;
    if(d)this._t=setTimeout(()=>{this._t=null;clearInterval(this._si);this.dataset.s=this.base},d);
    if(!d&&s!=='sing')clearInterval(this._si)}
  burst(n){if(this.reduce)return;for(let i=0;i<n;i++)setTimeout(()=>{const f=document.createElement('div');f.className='fly';f.innerHTML=NOTE;
    f.style.setProperty('--dx',(Math.random()*240-120)+'%');f.style.setProperty('--r',(Math.random()*60-30)+'deg');
    this.shadowRoot.appendChild(f);setTimeout(()=>f.remove(),1700)},i*170)}
  _blink(){this._bt=setTimeout(()=>{if(!this.reduce){this.classList.add('blink');setTimeout(()=>this.classList.remove('blink'),200)}this._blink()},2500+Math.random()*3500)}
  _follow(e){const r=this.getBoundingClientRect(),dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2),d=Math.hypot(dx,dy)||1,m=Math.min(2.5,d/60);
    this.look.style.transform=`translate(${dx/d*m}%,${dy/d*m}%)`}
}
if(!customElements.get('akkoord-mascot'))customElements.define('akkoord-mascot',AkkoordMascot);
export default AkkoordMascot;
