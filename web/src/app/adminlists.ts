import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Query strings are the only list state. Links, history, reload and the mobile
// selector all resolve the same route. Only send fields supported by this list.
import { esc, nav } from './core.ts';

import { adminRoute, type Tab } from './adminroute.ts';
export { tabs, views, type Tab } from './adminroute.ts';
export const route = () => adminRoute(location.search);

type Query = Record<string,string|number|undefined>;
export function path(tab: Tab, values: Query = {}) {
  const search = new URLSearchParams({tab});
  for (const [k,v] of Object.entries(values)) if (v !== undefined && v !== '') search.set(k, String(v));
  return '/beheer?' + search;
}
export function link(title: string, tab: Tab, values: Query = {}, cls = '') {
  return `<a class="${cls}" href="${esc(path(tab,values))}">${esc(title)}</a>`;
}
export const positive = (v: string|null) => v && /^[1-9]\d{0,14}$/.test(v) ? Number(v) : undefined;
export interface Page<T> { items: T[]; total: number; page: number }
const limit = 50;
const time = uiTable(() => ({newest:uiText('uiOpnames.nieuwsteEerst'),oldest:'Oudste eerst'}));
type Labels = Record<string,string>;
interface Options {
  title: string; placeholder?: string; categories: Labels; sorts?: Labels;
  category?: string; plans?: {key:string;label:string}[]; band?: boolean; account?: boolean;
  form?: string; scope?: string;
}
function choices(items: Labels, selected: string) {
  return Object.entries(items).map(([v,name])=>`<option value="${esc(v)}"${selected===v?' selected':''}>${esc(name)}</option>`).join('');
}
export function list(options: Options) {
  // Three independent lists share Toelaten. The active list owns the
  // query fields. The others always show their unfiltered first page.
  const current = route(), tab = current.tab, view = options.scope || current.view;
  const params = view === current.view ? current.params : new URLSearchParams();
  const categories = options.categories, sorts = options.sorts ?? time;
  const choice = (key: string, labels: Labels, fallback = '') => {
    const value = params.get(key);
    return value !== null && Object.hasOwn(labels,value) ? value : fallback;
  };
  const page = positive(params.get('page')) ?? 1;
  const q = params.get('q')?.trim().slice(0,100) || '';
  const category = choice('category',categories, options.category || '');
  const sort = choice('sort', sorts, Object.keys(sorts)[0]);
  const plan = options.plans?.find(p=>p.key === params.get('plan'))?.key;
  const band = options.band ? positive(params.get('band')) : undefined;
  const account = options.account ? positive(params.get('account')) : undefined;
  const bandName = options.band && !band ? params.get('bandName')?.trim().slice(0,100) : undefined;
  const accountName = options.account && tab==='logboek' && !account ? params.get('accountName')?.trim().slice(0,100) : undefined;
  const fields: Query = {page,q,category,sort,plan,band,account,bandName,accountName};
  const query = new URLSearchParams();
  for (const [k,v] of Object.entries(fields)) if (v) query.set(k,String(v));
  const url = (values: Query) => path(tab,{view,...fields,page:1,...values});
  function local<T>(rows: T[], describe:(item:T)=>{terms:unknown[]; category:string; name?:string; at:number}) {
    const selected = rows.map(item=>({item,...describe(item)})).filter(row=>
      (!category || category==='all' || row.category===category) && (!q || row.terms.join(' ').toLocaleLowerCase('nl').includes(q.toLocaleLowerCase('nl'))));
    selected.sort((a,b)=>sort==='name' ? (a.name || '').localeCompare(b.name || '','nl') : sort==='oldest' ? a.at-b.at : b.at-a.at);
    const current = Math.min(page,Math.max(1,Math.ceil(selected.length/limit)));
    return {items:selected.slice((current-1)*limit,current*limit).map(x=>x.item),total:selected.length,page:current};
  }
  function controls(result: {total:number;page:number}) {
    const extra = (name:string, label:string, id?:number, value?:string) => `<label class="field"><span>${label}</span>
      <input type="search" maxlength="100" name="${name}" value="${id?'#'+id:esc(value || '')}" placeholder="${uiAttribute('uiBeheer.naamOfNummer')}"></label>`;
    const filters = Object.entries(categories).map(([v,label])=>`<button type="button" class="sm" data-category="${esc(v)}" aria-pressed="${v===category}">${esc(label)}</button>`).join('');
    return `<div class="admfilters"><h3>${esc(options.title)} <span class="admpill" role="status">${result.total}</span></h3>
      <form class="admfind" data-search id="${options.form ?? 'admFind'}">
        <label class="field"><span>${uiText('search.label')}</span><input type="search" name="q" maxlength="100" value="${esc(q)}" placeholder="${esc(options.placeholder || options.title)}"></label>
        ${options.plans ? `<label class="field"><span>${uiText('uiBeheer.plan')}</span><select name="plan">${choices({'':uiText('uiBeheer.allePlannen'),...Object.fromEntries(options.plans.map(p=>[p.key,p.label]))},plan || '')}</select></label>` : ''}
        ${options.band ? extra('bandName',uiText('rail.band'),band,bandName) : ''}
        ${options.account && tab==='logboek' ? extra('accountName',uiText('menu.account'),account,accountName) : ''}
        <label class="field"><span>${uiText('uiBeheer.sorteren')}</span><select name="sort">${choices(sorts,sort)}</select></label>
        <button class="sm pri" type="submit">${uiText('search.label')}</button>
      </form><div class="admrow admchips" role="group" aria-label="${uiAttribute('uiBeheer.filter')}">${filters}
      ${account && tab==='mensen' ? link('Account #'+account+' ×',tab,{view,...fields,account:undefined,page:1}) : ''}
      ${q || category !== (options.category||'') || band || bandName || account || accountName || plan || page>1 || sort!==Object.keys(sorts)[0] ? link(uiText('firstday.erase'),tab,{view}) : ''}</div></div>`;
  }
  function paging(result: {total:number;page:number}) {
    if (!result.total) return `<p class="small admempty" role="status">${uiText('uiBeheer.geenResultatenKiesEenAnder')}</p>`;
    const n = Math.ceil(result.total/limit), i = result.page;
    if (n<=1) return '';
    return `<nav class="admpager" aria-label="${uiAttribute('uiBeheer.bladeren')}">${i>1?`<a href="${esc(url({page:i-1}))}" rel="prev">${uiText('firstmovie.prev')}</a>`:''}
      <span>${uiText('places.page')} ${i} ${uiText('uiBeheer.van')} ${n}</span>${i<n?`<a href="${esc(url({page:i+1}))}" rel="next">${uiText('firstmovie.next')}</a>`:''}</nav>`;
  }
  function bind(body:HTMLElement) {
    const form=body.querySelector<HTMLFormElement>('form[data-search]')!;
    const go = (change:Query={})=>{
      const values:Query=Object.fromEntries(new FormData(form)) as Record<string,string>;
      for (const key of ['band','account']) {
        const name=key+'Name';
        if (!(name in values)) continue;
        const text=String(values[name]).trim();
        values[key]=text.startsWith('#') ? positive(text.slice(1)) : undefined;
        values[name]=values[key] ? undefined : text;
      }
      nav(url({...values,...change}));
    };
    form.onsubmit=e=>{e.preventDefault();go()};
    form.querySelectorAll('select').forEach(el=>el.onchange=()=>go());
    body.querySelectorAll<HTMLButtonElement>('[data-category]').forEach(el=>el.onclick=()=>go({category:el.dataset.category}));
  }
  return {query,controls,paging,bind,local,fields};
}
export const listStyle = `
.admfilters,.admempty,.admnote{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.admfind{display:flex;flex-wrap:wrap;gap:10px;align-items:end}
.admfind .field{flex:1 1 124px}.admfind .field:first-child{flex:2 1 208px}
.admfind input,.admfind select,.admfind button{min-height:42px}
.admchips{gap:6px}.admchips button.sm{border-radius:24px;padding-inline:14px;min-height:34px;font-size:13px}
.admchips button[aria-pressed=true],.admsubs a[aria-current=page]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.admpager,.admsubs{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.admpager{justify-content:center;gap:16px;font-variant-numeric:tabular-nums}
.admpager a,.admsubs a,.admjump{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:40px;padding:8px 12px;color:var(--ink);border:1px solid var(--line);font-size:14px;font-weight:600;border-radius:10px}
.admpager a:hover,.admsubs a:hover,.admjump:hover{border-color:var(--accent-text)}
.admsubs{border-bottom:1px solid var(--line);padding-bottom:12px}
.admchips a{padding:8px;font-size:14px}
@container admin (max-width:660px){
 .admfind{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
 .admfind .field:first-child,.admfind button:last-child:nth-child(even){grid-column:1/-1}
 .admsubs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
 .admsubs a{padding:8px 4px;min-height:42px}
 .admchips button.sm{min-height:40px}
}
`;
