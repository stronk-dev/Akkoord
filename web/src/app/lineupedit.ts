import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Band and date share one editor. The wire format remains a list of parts,
// so moving someone for one evening never rewrites their profile.
import { t as labelText } from './i18n.ts';
import { api, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { roleIcon } from './roleicon.ts';
import { lineupScore, groupByMember, slotLabel, voiceKind, optionalVoice, vocal, type ScorePlan, addRole, cleanSlots, normRole, playersFor, sameLineup, type RolePlayer, type RoleWord, type Slot } from './lineuppure.ts';
import { afspraakPath } from './afspraakpure.ts';
import { instStyle, instSelect, instValue, wireInst } from './instpick.ts';
import { SUGGESTED_ROLES, isoLocal } from './quorum.ts';

export type LineupPlayer = RolePlayer;
export interface LineupEdit {
  /** The dialog's title: "Wie speelt wat" or "Bezetting voor za 14 mrt". */
  title: string;
  note: string;
  slots: Slot[];
  players: LineupPlayer[];
  /** The band's roles (GET /api/planner → role_vocab); without it, built from the players. */
  vocab?: RoleWord[];
  /** The platform's instruments, offered while typing "Andere rol…". */
  instruments?: string[];
  /** A date: its own copy (Restore band roles shows). */
  own?: boolean;
  focus?: number;
  answer?: (id:number) => string | undefined;
  /** For a date: the standing line-up, to say what changed. */
  base?: Slot[];
  /** PUT target and the reply's key. */
  path: string;
}

/** The vocabulary when the caller has none: the players' roles, then the common parts. */
function vocabOf(players: LineupPlayer[]): RoleWord[] {
  const out: RoleWord[] = [];
  for (const p of players) for (const r of p.roles ?? []) {
    const role = normRole(r);
    let w = out.find(x => x.role === role);
    if (!w) out.push(w = { role, usual: [], plays: [], source: 'leden' });
    if (!w.plays.includes(p.id)) w.plays.push(p.id);
    if ((p.usual ?? []).some(u => normRole(u) === role) && !w.usual.includes(p.id)) w.usual.push(p.id);
  }
  for (const r of SUGGESTED_ROLES) if (!out.some(x => x.role === r)) out.push({ role: r, usual: [], plays: [], source: 'gangbaar' });
  return out;
}

let styled = false;
const style = () => { if (styled) return; styled = true; document.head.append(Object.assign(document.createElement('style'), { textContent: CSS })) };

export function editLineup(o: LineupEdit): Promise<{ lineup: Slot[]; own?: boolean; set?: boolean } | null> {
  style();
  const back = document.activeElement as HTMLElement | null;
  const date = !!o.base;
  const players = o.players.filter(p => date || p.tier !== 'invaller');
  const rows = o.slots.filter(s => !s.member || players.some(p => p.id===s.member)).map(s=>({...s}));
  const off = new Set<number>();
  const replacements = new Map<Slot,number>(); // -1 omitted, 0 open, otherwise a member
  const proposed = new Map<Slot,number>();
  const label = (id:number) => players.find(p=>p.id===id)?.name ?? uiText('firstday.open');
  let voice='';
  const appendRole=(role:string, own_part=false)=>{
    const blank=rows.findIndex(s=>s.member===picker&&!s.role);
    if(blank>=0)rows.splice(blank,1);
    rows.push({role,member:picker,own_part});
  };
  let picker:number | undefined, selected: Slot | undefined;
  instStyle();
  const vocab: RoleWord[] = (o.vocab?.length ? o.vocab : vocabOf(o.players)).map(w => ({ ...w }));
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dlg lued';
    d.setAttribute('aria-labelledby', 'luedH');
    let done = false;
    const end = (v: { lineup: Slot[]; own?: boolean; set?: boolean } | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    wireInst(d);
    const candidates = (s:Slot) => playersFor(s.role,vocab,players.filter(p=>p.id!==s.member && !off.has(p.id) && o.answer?.(p.id)!=='niet'));
    const suggest = (s:Slot) => {
      if(optionalVoice(s)) return -1;
      const {plays} = candidates(s);
      return plays.find(p => p.tier!=='invaller' && o.answer?.(p.id)==='kan' && (vocal(s.role)||!rows.some(r=>r.member===p.id&&r.role&&!vocal(r.role))))?.id
        ?? plays.find(p=>p.tier==='invaller')?.id ?? 0;
    };
    const takeover = (s:Slot) => {
      const value = replacements.get(s) ?? (optionalVoice(s) ? -1 : 0);
      if (s.member) proposed.set(s,suggest(s));
      const {plays,others} = candidates(s);
      const opts = (list:RolePlayer[]) => list.map(p=>`<option value="${p.id}" ${value===p.id?'selected':''}>${esc(p.name)}${p.tier==='invaller'?` · ${uiText('agenda.substitute')}`:''}${o.answer?.(p.id)==='kan'?` ${uiText('uiAgenda.kan')}`:''}</option>`).join('');
      return `<label class="lureplace"><span>${esc(slotLabel(s))}${optionalVoice(s)?` ${uiText('firstsub.optional')}`:''}</span>
        <select data-for="${rows.indexOf(s)}"><option value="0">${uiText('firstday.open')}</option><option value="-1" ${value===-1?'selected':''}>${uiText('uiAgenda.nietDezeAvond')}</option>
          ${plays.length?`<optgroup label="${uiAttribute('uiAgenda.speelt')} ${esc(s.role)}">${opts(plays)}</optgroup>`:''}
          ${others.length?`<optgroup label="${uiAttribute('uiAgenda.andereSpelers')}">${opts(others)}</optgroup>`:''}</select></label>`;
    };
    // A role apart from attendance (J12): who plays this part tonight, while
    // its usual player still comes (Ivo on bass, Sam sings).
    const handTo = (s:Slot) => {
      const value = replacements.get(s) ?? s.member!;
      const {plays,others} = candidates(s);
      const opts = (list:RolePlayer[]) => list.map(p=>`<option value="${p.id}" ${value===p.id?'selected':''}>${esc(p.name)}${p.tier==='invaller'?` · ${uiText('agenda.substitute')}`:''}${o.answer?.(p.id)==='kan'?` ${uiText('uiAgenda.kan')}`:''}</option>`).join('');
      return `<label class="lureplace luhand"><span>${esc(uiText('lineup.handTo',{role:slotLabel(s)}))}</span>
        <select data-hand="${rows.indexOf(s)}"><option value="${s.member}" ${value===s.member?'selected':''}>${esc(label(s.member!))}</option><option value="0" ${value===0?'selected':''}>${uiText('firstday.open')}</option><option value="-1" ${value===-1?'selected':''}>${uiText('uiAgenda.nietDezeAvond')}</option>
          ${plays.length?`<optgroup label="${uiAttribute('uiAgenda.speelt')} ${esc(s.role)}">${opts(plays)}</optgroup>`:''}
          ${others.length?`<optgroup label="${uiAttribute('uiAgenda.andereSpelers')}">${opts(others)}</optgroup>`:''}</select></label>`;
    };
    const handed = (s:Slot) => { const by = replacements.get(s); return by===undefined||by===s.member ? '' : ` → ${esc(by>0?label(by):by===0?uiText('firstday.open'):uiText('uiAgenda.nietDezeAvond'))}` };
    const choices = (id:number) => {
      if(voice)return `<div class="lupick"><b>${esc(voice)}</b>${voiceKind()}<button type="button" class="sm" data-back>${uiText('firstsub.cancel')}</button></div>`;
      const chosen = (r:string) => !!id && rows.some(s=>s.member===id && normRole(s.role)===normRole(r));
      const list = [...new Set([...vocab.map(v=>v.role),'zang','tweede stem'])];
      const pick = (role:string, title:string) => `<button type="button" class="sm" data-pick="${esc(role)}" aria-pressed="${chosen(role)}" ${chosen(role)?'disabled':''}>${esc(title)}</button>`;
      return `<div class="lupick"><div class="row">${list.filter(r=>!vocal(r)).map(r=>pick(r,r)).join('')}</div>
        <div class="row">${list.filter(vocal).map(r=>pick(r,r)).join('')}</div>
        <div class="row">${instSelect({name:'extra',as:'part',empty:uiText('uiAgenda.anderInstrument'),label:uiText('firstsub.other'),without:['zang','tweede stem']})}
        <button type="button" class="sm" data-extra>${uiText('firstbook.add')}</button><button type="button" class="sm" data-close>${labelText('runband.finish')}</button></div></div>`;
    };
    const personRow = (id:number) => {
      const slots = groupByMember(rows).find(g=>g.member===id)?.slots ?? [];
      const away = off.has(id);
      const controls = slots.filter(s=>s.role).map(s=>`<button type="button" class="sm" data-chip="${rows.indexOf(s)}" aria-expanded="${selected===s}" title="${s===slots[0]?'Hoofdrol':'Rol aanpassen'}">${roleIcon(s.role)} ${esc(slotLabel(s))}${date?handed(s):''}</button>`).join('');
      const replace = away ? slots.filter(s=>s.role).map(takeover).join('') : '';
      const advice = slots.filter(s=>(proposed.get(s)??0)>0 && replacements.get(s)!==proposed.get(s));
      return `<li data-person="${id}"><div class="luhead">
        ${date?`<label class="lucheck"><input type="checkbox" class="luedm" data-play="${id}" aria-label="${esc(uiText('copy.inLineup', {name: label(id)}))}" ${away?'':'checked'}><b>${esc(label(id))}</b></label>`:`<b>${esc(label(id))}</b>`}
        ${away?'':`${controls}<button type="button" class="sm luedr" data-add="${id}" aria-label="${uiAttribute('uiAgenda.rolToevoegenVoor')} ${esc(label(id))}">${uiText('lineupEdit.addRole')}</button>`}</div>
        ${!away && selected?.member===id ? `${date?handTo(selected):''}<div class="row">${vocal(selected.role)?voiceKind(selected.own_part):''}<button type="button" class="sm" data-main>${uiText('uiAgenda.hoofdrolMaken')}</button><button type="button" class="sm" data-drop>${esc(uiText('lineupEdit.removeSlot',{role:slotLabel(selected)}))}</button></div>`:''}
        ${replace}${away && advice.length?`<button type="button" class="sm" data-propose="${id}">${uiText('uiAgenda.voorstelOvernemen')} ${advice.map(s=>esc(uiText('lineupEdit.nameAsRole',{name:label(proposed.get(s)!),role:s.role}))).join(', ')}</button>`:''}
        ${picker===id?choices(id):''}</li>`;
    };
    const draw = () => {
      proposed.clear();
      const names = players.filter(p=>!date||rows.some(s=>s.member===p.id));
      const extra = players.filter(p=>date&&!names.includes(p));
      d.innerHTML = `<form><header><h2 id="luedH">${esc(o.title)}</h2><p class="small">${esc(o.note)}</p></header>
        <ul class="luedl">${names.map(p=>personRow(p.id)).join('')}
        ${rows.filter(s=>!s.member&&s.role).map(s=>`<li class="luhead">${date?takeover(s):`<b>${uiText('uiAgenda.open')} ${esc(slotLabel(s))}</b>`}<button type="button" class="sm" data-remove="${rows.indexOf(s)}">${uiText('uiAgenda.weglaten')}</button></li>`).join('')}</ul>
        <div class="row">${extra.length?`<select aria-label="${uiAttribute('uiAgenda.spelerToevoegen')}" data-new><option value="">+ speler</option>${extra.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`:''}
        <button type="button" class="sm" data-add="0">+ open rol</button>${o.own?`<button class="sm" type="button" data-reset>${uiText('uiAgenda.terugNaarDeVasteBezetting')}</button>`:''}</div>
        ${picker===0?choices(0):''}
        <footer><button type="button" data-cancel>${uiText('firstsub.cancel')}</button><button type="submit" class="pri" data-save>${uiText('firstday.save')}</button></footer></form>`;
    };
    const save = async (slots: Slot[] | null) => {
      const btn = d.querySelector<HTMLButtonElement>('.pri');
      if (btn) btn.disabled = true;
      const r = await api<{ lineup: Slot[]; lineup_own?: boolean; lineup_set?: boolean }>('PUT', o.path, { slots, base:o.slots });
      if (btn) btn.disabled = false;
      if (!r.ok) { toast(r.status === 409 ? uiText('uiAgenda.deBezettingIsIntussenGewijzigd') : r.status === 403 ? uiText('uiAgenda.alleenWieDezeAfspraakMag') : uiText('uiAgenda.opslaanLukteNietHeeftElke'), 5000, 'shake'); return }
      toast(uiText(slots?'lineup.saved':'lineup.restored'), 3000, 'nod');
      end({ lineup: r.j.lineup, own: r.j.lineup_own, set: r.j.lineup_set });
    };
    d.onchange = e => {
      const t=e.target as HTMLInputElement;
      if(t.name==='voiceKind'){
        if(voice)appendRole(voice,t.value==='own');
        else if(selected)selected.own_part=t.value==='own';
        voice='';draw();return;
      }
      if (t.dataset.play) {
        voice='';
        const id=+t.dataset.play;
        if(t.checked) off.delete(id); else off.add(id);
        picker=undefined; selected=undefined;
        for(const [s,by] of replacements) if(off.has(by)) replacements.delete(s);
        draw();
        d.querySelector<HTMLElement>(`[data-play="${id}"]`)?.focus({preventScroll:true});
      } else if(t.dataset.hand) {
        const s=rows[+t.dataset.hand];
        if(+t.value===s.member)replacements.delete(s); else replacements.set(s,+t.value);
        draw();
        d.querySelector<HTMLElement>(`[data-hand="${t.dataset.hand}"]`)?.focus({preventScroll:true});
      } else if(t.dataset.for) {
        replacements.set(rows[+t.dataset.for],+t.value);
        draw();
      } else if(t.hasAttribute('data-new') && t.value) {
        picker=+t.value; rows.push({member:picker,role:''}); draw();
      }
    };
    d.onclick = e => {
      const b=(e.target as HTMLElement).closest('button');
      if(!b || b.type==='submit')return;
      const a=b.dataset;
      if('cancel' in a) return end(null);
      if('reset' in a) return void save(null);
      if('back' in a || a.add || a.chip)voice='';
      if(a.add) { picker=picker===+a.add?undefined:+a.add; selected=undefined }
      if(a.chip) { selected=selected===rows[+a.chip]?undefined:rows[+a.chip]; picker=undefined }
      if('close' in a) picker=undefined;
      if(a.pick || 'extra' in a){
        const typed= a.pick || instValue(d.querySelector('select[data-inst]'),'part');
        if(!typed) {toast(uiText('uiAgenda.kiesEenInstrumentOfKies'));return}
        const {role}=addRole(typed,vocab);
        if(picker && rows.some(s=>s.member===picker && normRole(s.role)===normRole(role)))return;
        if(vocal(role))voice=role; else appendRole(role);
      }
      if(a.propose) for(const [s,id] of proposed) if(s.member===+a.propose && id>0)replacements.set(s,id);
      if(a.remove)rows.splice(+a.remove,1);
      if(selected && 'main' in a) {
        for(const s of rows) if(s.member===selected.member)s.lead=s===selected;
        selected=undefined;
      }
      if(selected && 'drop' in a) {rows.splice(rows.indexOf(selected),1);selected=undefined}
      draw();
      if(picker!==undefined) d.querySelector('.lupick')?.scrollIntoView({block:'nearest'});
    };
    d.onsubmit = e => {
      e.preventDefault();
      const kept=rows.flatMap(s=>{
        if(s.member&&!off.has(s.member)&&!(date&&s.role&&replacements.has(s)))return [s];
        const by=replacements.get(s) ?? (optionalVoice(s)&&s.member?-1:0);
        if(by<0 || !s.role)return [];
        return [{...s,member:by,lead:false}];
      });
      // Who handed every part away still comes that evening, without a part.
      for(const id of new Set(rows.map(s=>s.member).filter((m):m is number=>!!m&&!off.has(m))))
        if(!kept.some(s=>s.member===id))kept.push({role:'',member:id});
      const slots=cleanSlots(kept);
      if(!slots.length){toast(uiText('uiAgenda.eenBezettingHeeftMinstensEen'));return}
      void save(o.base && sameLineup(slots,o.base)?null:slots);
    };
    d.onclose=()=>end(null);
    draw();document.body.append(d);d.showModal();
    if(o.focus)d.querySelector<HTMLElement>(`[data-add="${o.focus}"]`)?.focus();
  });
}

const CSS=`
dialog.dlg.lued{width:min(680px,calc(var(--safe-w) - 16px))}
.lued form{padding:14px 14px 0}
.lued h2,.lued p{margin:0 0 6px}
.luedl{list-style:none;padding:0;margin:6px 0}
.luedl li{padding:6px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
.luhead,.lucheck,.lureplace,.lued footer{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.lucheck,.luhead>b{margin-right:auto;min-height:44px;align-content:center}
.lucheck input{width:21px;height:21px;accent-color:var(--acc)}
.lureplace{justify-content:space-between;margin:3px 0}
.lureplace select{width:54%;min-width:0}
.lued button,.lued select{min-height:44px;max-width:100%;overflow-wrap:anywhere;white-space:normal}
.lupick{padding:8px;background:var(--card);border-radius:8px}
.lupick .row{margin:5px 0}
.lued footer{position:sticky;bottom:0;background:var(--bg);border-top:1px solid var(--line);justify-content:flex-end;padding:10px 0;z-index:1}
.lnpeople,.lndates{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:8px;margin-bottom:12px}
.lnpeople .lnlabel,.lndates .lnbar{display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:48px;white-space:normal;text-align:left;border:1px solid var(--line);border-radius:10px;padding:8px;overflow-wrap:anywhere}
.lnlabel>span{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:5px}
.lnlabel small{display:flex;align-items:center;gap:4px;padding:5px;background:var(--bg);border-radius:8px}
.lndates .lnbar{color:var(--mut)}
.lndates .lnopen{color:var(--accent-text)}
.lndates .lnok{color:var(--sup)}
#bLineup [data-lineup-band]{min-height:44px}
`;

interface PlanLite extends ScorePlan { members: (LineupPlayer & { roles: string[]; all_roles?: string[] })[]; lineup: Slot[]; lineup_set: boolean; role_vocab?: RoleWord[]; role_instruments?: string[] }
/** The dialog's players from the planner's members: all their roles, and the usual ones (Vast). */
export const lineupPlayers = (ms: { id: number; name: string; tier?: string; roles: string[]; all_roles?: string[] }[]): LineupPlayer[] =>
  ms.map(m => ({ id: m.id, name: m.name, tier: m.tier, roles: m.all_roles ?? m.roles, usual: m.roles }));
function peopleHtml(p: PlanLite, today:string, lid:boolean){
  const people=groupByMember(p.lineup).map(({member,slots})=>{
    const who=p.members.find(m=>m.id===member), tag=who||lid?'button':'span';
    return `<${tag} class="lnlabel" ${who?`data-ln-member="${member}"`:lid?'data-ln-edit':''}><b>${esc(who?.name??uiText('firstday.open'))}</b><span>${slots.map(s=>`<small>${s.role?roleIcon(s.role):''}${esc(slotLabel(s))}</small>`).join('')}</span></${tag}>`;
  }).join('');
  const dates=lineupScore(p,today).bars.map(({event,resolved,complete})=>{
    const expected=new Set([...p.lineup,...event.lineup??[]].map(s=>s.member));
    const absent=p.availability.filter(a=>a.day===event.day&&a.part===event.part&&a.answer==='niet'&&expected.has(a.member))
      .map(a=>p.members.find(m=>m.id===a.member)?.name).filter(Boolean).map(name=>uiText('lineup.unavailable',{name:name!}));
    const gaps=resolved.filter(s=>s.state==='open');
    const waiting=new Set(resolved.filter(s=>s.state==='wacht'||s.state==='misschien').map(s=>s.member));
    const verdict=complete?uiText('agenda.complete'):gaps.length?uiText('agenda.missing',{parts:gaps.map(s=>s.role||p.members.find(m=>m.id===s.member)?.name||uiText('copy.plays')).join(', ')}):`${uiText('uiAgenda.wachtOp')} `+waiting.size;
    return `<a class="lnbar ${complete?'lnok':gaps.length?'lnopen':''}" href="${afspraakPath(event.id)}"><span>${new Date(event.day+'T12:00').toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short'})}</span><span><b>${esc(verdict)}</b>${absent.length?`<br><small>${esc(absent.join(' · '))}</small>`:''}</span></a>`;
  }).join('');
  return `<div class="lnpeople">${people}</div><div class="lndates">${dates}</div>`;
}

/** Band → Leden: the standing line-up and each upcoming date's exceptions. */
export async function bandLineupPane(box: HTMLElement | null, lid: boolean, showMember: (id: number) => void, refresh:()=>void) {
  if (!box) return;
  style();
  const end = new Date(), day = isoLocal(end);
  end.setDate(end.getDate() + 60);
  const r = await api<PlanLite>('GET', `/api/planner?from=${day}&to=${isoLocal(end)}`, undefined, true);
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = `<p class="small">${uiText('uiAgenda.deBezettingIsNuNiet')}</p>`; return }
  const p = r.j, players = lineupPlayers(p.members);
  box.innerHTML = `${peopleHtml(p, day, lid)}
    ${lid ? `<button class="sm" data-lineup-band>${icon('pencil')} ${uiText('firstday.lineEdit')}</button>` : ''}`;
  box.querySelectorAll<HTMLElement>('[data-ln-member]').forEach(b => b.onclick = () => showMember(+b.dataset.lnMember!));
  box.querySelectorAll<HTMLElement>('[data-lineup-band],[data-ln-edit]').forEach(b => b.onclick = async () => {
    const res = await editLineup({
      title: uiText('firstday.fixedLine'), path: '/api/planner/lineup', slots: p.lineup, focus:+(b.dataset.focus??0), players, vocab: p.role_vocab, instruments: p.role_instruments,
      note: uiText('uiAgenda.deEersteRolIsDe'),
    });
    delete b.dataset.focus;
    if (res) refresh();
  });
}
