import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Alternate presentations of an already authorised result set. No geocoder,
// map tile requests, device location, member IDs or extra backend queries.
import { esc, settings, setSetting, type Settings, type ViewMemo } from './core.ts';
import { provinces, lakes } from './netherlands.ts';
import { pins, point, type Area } from './regionpoints.ts';

export type Mode = 'lijst' | 'bord' | 'kaart';
const labels = uiTable(() => ({lijst:uiText('talk.fmtList'),bord:'Bord',kaart:'Kaart'}));
export interface Located { region?: string; region_name?: string }
const styles = `
.rmgrid[hidden]{display:none}.rmtools{margin-block:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.rmtools .seg button{min-height:40px;padding-inline:14px}
.rmtools button[aria-pressed=true],.rmpick button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.rmgrid{margin-bottom:14px;display:grid;grid-template-columns:minmax(0,1.35fr) minmax(195px,1fr);align-items:start;gap:12px}
.rmwindow{border:1px solid var(--line);border-radius:16px;overflow:auto;background:light-dark(#e2f1f3,#162630);position:relative;max-height:min(480px,58dvh);overscroll-behavior:contain}
.rmland{position:relative;max-width:min(410px,49dvh);aspect-ratio:480/560;margin:auto}
.rmland svg{display:block;width:100%;height:100%;fill:light-dark(#fdfbf4,#313e37);stroke:light-dark(#bdc9c1,#536159);stroke-width:1.3;stroke-linejoin:round}
.rmland .water{fill:light-dark(#e2f1f3,#162630);stroke:none}
.rmland text{fill:light-dark(#526d70,#9bb4b7);stroke:none;font-size:15px;letter-spacing:1px;font-style:italic}
.rmpin{position:absolute;transform:translate(-50%,-50%);border-radius:50%;padding:0;min-width:40px;min-height:40px;display:grid;place-items:center;background:transparent!important;border:none}
.rmpin span{min-width:30px;min-height:30px;padding:4px;display:grid;place-items:center;border:2px solid white;box-shadow:0 2px 6px #0004;border-radius:50%;font-weight:750;font-size:14px;color:#fff;background:#b73416}
.rmpin.multi span{outline:3px solid #d6533255}.rmpin:is(:hover,:focus-visible,[aria-pressed=true]) span{outline:3px solid #faad22;background:#50230d}
.rmlegend{display:grid;gap:8px;align-content:start;min-width:0}
.rmpick{display:grid;gap:6px;max-height:300px;overflow:auto}
.rmpick button{display:flex;min-width:0;min-height:40px;white-space:normal;gap:10px;justify-content:space-between;text-align:left}
.rmlegend .small{margin:0}.rmlegend .row{justify-content:space-between}
.rmzoom{position:sticky;bottom:8px;width:fit-content;margin:-48px 8px 8px auto;display:flex;gap:4px}
.rmzoom button{background:var(--card);height:40px;width:40px;justify-content:center;padding:0}
@media(max-width:620px){
 .rmgrid{grid-template-columns:minmax(0,1fr);gap:8px}
 .rmwindow{max-height:54dvh}
 .rmpick{display:flex;gap:6px;flex-wrap:wrap;max-height:148px}
 .rmpick button{font-size:13px}
}
`;

type MemoKey = { [K in keyof Settings]: Settings[K] extends ViewMemo ? K : never }[keyof Settings];
/** Options of a view switch: board adds Bord; memo keeps the choice in that
 *  account setting (it comes back from the rail, a tab, a notice, a reload or
 *  another device, J42); start is the view when nothing was chosen yet. */
export interface ViewOpts { board?: boolean; memo?: MemoKey; start?: Mode }

export function viewSwitch(box:HTMLElement, entries:Located[], render:(mode:Mode, region:string)=>void, opts:ViewOpts|boolean = false) {
  if (!document.getElementById('regionMapCSS')) document.head.append(Object.assign(document.createElement('style'),{id:'regionMapCSS',textContent:styles}));
  const o: ViewOpts = typeof opts === 'boolean' ? { board: opts } : opts;
  const board = !!o.board;
  const query = new URLSearchParams(location.search);
  // The address wins (a shared link, browser back); else the account's last choice.
  const memo: ViewMemo = o.memo && !query.has('weergave') ? (settings[o.memo] as ViewMemo) ?? {} : {};
  const kept = { mode: typeof memo.mode === 'string' ? memo.mode : '', gebied: typeof memo.gebied === 'string' ? memo.gebied : '' };
  if (kept.mode) query.set('weergave', kept.mode);
  if (kept.mode === 'kaart' && kept.gebied && !query.has('gebied')) query.set('gebied', kept.gebied);
  const modes:Mode[]=board ? ['lijst','bord','kaart'] : ['lijst','kaart'];
  const grouped = new Map<string,Area>();
  let unmapped=0;
  for (const row of entries) {
    const id = row.region || '';
    if (!point(id)) { unmapped++; continue }
    const a=grouped.get(id) ?? {id,name:(row.region_name || id).replace(/ e\.o\.$/,''),count:0};
    a.count++; grouped.set(id,a);
  }
  const areas = [...grouped.values()].sort((a,b)=>a.name.localeCompare(b.name,'nl'));
  let mode = modes.find(m=>m===query.get('weergave')) || modes.find(m=>m===o.start) || 'lijst';
  let selected = query.get('gebied') || '';
  if (!grouped.has(selected)) selected='';
  if (kept.mode) {
    const url=new URL(location.href);
    if(mode!=='lijst') url.searchParams.set('weergave',mode);
    if(mode==='kaart' && selected) url.searchParams.set('gebied',selected);
    history.replaceState(history.state,'',url);
  }
  let zoom=1, cluster:Area[]=[];
  box.innerHTML=`<div class="rmtools"><div class="seg" role="group" aria-label="${uiAttribute('agenda.view')}">${modes.map(m=>`<button type="button" class="sm" data-mode="${m}">${labels[m]}</button>`).join('')}</div>
    <span class="small" role="status"></span></div><div class="rmgrid" hidden></div>`;
  const grid=box.querySelector<HTMLElement>('.rmgrid')!;
  const update = () => {
    const chosen=mode==='kaart' ? selected : '';
    box.querySelectorAll('button[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.getAttribute('data-mode')===mode)));
    const n=grouped.get(chosen)?.count ?? entries.length;
    box.querySelector('[role=status]')!.textContent=(grouped.get(chosen)?.name ? grouped.get(chosen)!.name+' · ' : '') + n + (n===1?' resultaat':' resultaten');
    grid.hidden=mode!=='kaart';
    if (mode==='kaart') drawMap();
    render(mode,chosen);
  };
  function remember() {
    const url=new URL(location.href);
    if(mode==='lijst') url.searchParams.delete('weergave'); else url.searchParams.set('weergave',mode);
    if(mode==='kaart' && selected) url.searchParams.set('gebied',selected); else url.searchParams.delete('gebied');
    history.replaceState(history.state,'',url);
    if (o.memo) setSetting(o.memo, { mode, gebied: mode==='kaart' ? selected : '' });
  }
  function drawMap() {
    grid.innerHTML=`<div class="rmwindow"><div class="rmland"><svg aria-hidden="true" viewBox="0 0 480 560">
      ${provinces.map(d=>`<path d="${d}" fill-rule="evenodd"/>`).join('')}<path class="water" d="${lakes}" fill-rule="evenodd"/>
      <text x="34" y="126" transform="rotate(-32 34 126)">${uiText('uiScene.noordzee')}</text></svg><div class="rmpins"></div></div>
      <div class="rmzoom"><button type="button" data-zoom="-1" aria-label="${uiAttribute('uiOpnames.uitzoomen')}">−</button><button type="button" data-zoom="1" aria-label="${uiAttribute('uiOpnames.inzoomen')}">+</button></div></div>
      <div class="rmlegend"><div class="row"><strong>${uiText('uiScene.perRegio')}</strong><button class="sm" data-clear>${uiText('firstguide.regAll')}</button></div>
      <p class="small">${uiText('uiScene.deCijfersTellenResultatenPer')}${unmapped ? ` ${uiText('uiScene.zonderKaartpositie')} `+unmapped+'.' : ''}</p>
      <div class="rmpick"></div><small class="small">${uiText('uiScene.kaartNaturalEarth')}</small></div>`;
    const land=grid.querySelector<HTMLElement>('.rmland')!;
    const win=land.parentElement!;
    const pick=grid.querySelector<HTMLElement>('.rmpick')!;
    const drawPins=()=>{
      land.style.maxWidth=zoom===1?'':'none';
      land.style.width=zoom*100+'%';
      const groups=pins(areas,44*480/Math.max(1,land.clientWidth));
      land.querySelector('.rmpins')!.innerHTML=groups.map((g,i)=>{
        const title=esc(g.areas.map(a=>a.name+' ('+a.count+')').join(', '));
        return `<button type="button" class="rmpin${g.areas.length>1?' multi':''}" style="left:${g.x/4.8}%;top:${g.y/5.6}%" data-pin="${i}" aria-label="${title}" title="${title}" aria-pressed="${g.areas.some(a=>a.id===selected)}"><span>${g.count}</span></button>`;
      }).join('');
      land.onclick=e=>{
        const pin=(e.target as Element).closest<HTMLElement>('[data-pin]');
        if(!pin)return;
        const g=groups[Number(pin.dataset.pin)];
        if(g.areas.length===1) select(g.areas[0].id);
        else {cluster=g.areas; drawPick(); pick.querySelector('button')?.focus()}
      };
      grid.querySelectorAll<HTMLButtonElement>('[data-zoom]').forEach(b=>{
        b.disabled=Number(b.dataset.zoom)>0?zoom>=3:zoom<=1;
        b.onclick=()=>{
          const x=(win.scrollLeft+win.clientWidth/2)/zoom,y=(win.scrollTop+win.clientHeight/2)/zoom;
          zoom+=Number(b.dataset.zoom);
          drawPins();win.scrollTo(x*zoom-win.clientWidth/2,y*zoom-win.clientHeight/2);
        };
      });
    };
    function drawPick(){
      pick.innerHTML=(cluster.length?cluster:areas).map(a=>`<button type="button" data-region="${a.id}" aria-pressed="${a.id===selected}">${esc(a.name)}<b>${a.count}</b></button>`).join('') || `<span class="small">${uiText('uiScene.geenResultatenMetEenRegio')}</span>`;
    }
    function select(id:string) {
      selected=id===selected?'':id;cluster=[];
      const top=win.scrollTop,left=win.scrollLeft;
      remember();update();
      const next=grid.querySelector<HTMLElement>('.rmwindow')!;
      next.scrollTo(left,top);
      const target=grid.querySelector<HTMLButtonElement>(selected?`[data-region="${selected}"]`:'[data-clear]');
      target?.focus({preventScroll:true});target?.scrollIntoView({block:'nearest'});
      if(selected && matchMedia('(max-width:620px)').matches) box.nextElementSibling?.scrollIntoView({block:'nearest'});
    }
    pick.onclick=e=>{const b=(e.target as Element).closest<HTMLElement>('[data-region]');if(b)select(b.dataset.region!)};
    grid.querySelector<HTMLButtonElement>('[data-clear]')!.onclick=()=>select('');
    drawPins();drawPick();
    // A compact rail changes the available width on rotation and resize.
    const resize = new ResizeObserver(() => {
      if (!land.isConnected || grid.hidden) { resize.disconnect(); return }
      if (land.clientWidth !== measured) { measured = land.clientWidth; drawPins() }
    });
    let measured = land.clientWidth;
    resize.observe(land);
  }
  box.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach(b=>b.onclick=()=>{
    if (mode===b.dataset.mode) return;
    mode=b.dataset.mode as Mode; cluster=[];selected='';remember();update();
  });
  update();
}
