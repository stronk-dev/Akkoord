// Bezetting aanpassen (K47 step 2, UX §4as): one dialog for the band's
// standing line-up (Band → Leden, the planner's Rollen en rooster) and for
// one date's own line-up (the role slots on the day sheet and the afspraak
// page). Per part: its role and who plays it, or open; parts can be added,
// left out and moved. A date's dialog can go back to the standing line-up.
//
// A role is chosen, not typed (J49): from what the members play (usual
// players first), the songs' Bezetting, roles added before and the common
// parts. "Andere rol…" adds a normalised role to the same list. A role saved
// before the list existed shows as it was typed until someone picks another.
// Picking a player offers who plays that role first, with their other roles.
import { api, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { roleIcon, staffKind } from './roleicon.ts';
import { lineupScore, partName, type ScorePlan, addRole, cleanSlots, normRole, playersFor, sameLineup, usualFor, wordOf, type RolePlayer, type RoleWord, type Slot } from './lineuppure.ts';
import { afspraakPath } from './afspraakpure.ts';
import { head, stem, restWhole, lines, staffSvg, installStaffCss, INK, MUT } from './staff.ts';
import { SUGGESTED_ROLES, isoLocal } from './quorum.ts';

export type LineupPlayer = RolePlayer;
export interface LineupEdit {
  /** The dialog's title: "Vaste bezetting" or "Bezetting voor za 14 mrt". */
  title: string;
  note: string;
  slots: Slot[];
  players: LineupPlayer[];
  /** The band's roles (GET /api/planner → role_vocab); without it, built from the players. */
  vocab?: RoleWord[];
  /** The platform's instruments, offered while typing "Andere rol…". */
  instruments?: string[];
  /** A date: its own copy (Terug naar de vaste bezetting shows). */
  own?: boolean;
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

const OTHER = ' andere'; // a role is trimmed, so no role starts with a space
const GROUPS: [RoleWord['source'][], string][] = [[['leden'], 'Wat jullie spelen'], [['liedjes'], 'Uit de bezetting van liedjes'], [['bezetting', 'nieuw'], 'Eerder toegevoegd'], [['gangbaar'], 'Gangbaar']];

/** Open the editor; resolves with the saved line-up (null: cancelled). */
let styled = false;
const style = () => { if (styled) return; styled = true; document.head.append(Object.assign(document.createElement('style'), { textContent: CSS })) };

type Row = Slot & { other?: boolean; typed?: string };
export function editLineup(o: LineupEdit): Promise<{ lineup: Slot[]; own?: boolean; set?: boolean } | null> {
  style();
  const back = document.activeElement as HTMLElement | null;
  const rows: Row[] = o.slots.map(s => ({ ...s }));
  const vocab: RoleWord[] = (o.vocab?.length ? o.vocab : vocabOf(o.players)).map(w => ({ ...w }));
  const rolesOf = (p: LineupPlayer) => [...new Set((p.roles ?? []).map(normRole))];
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dlg lued';
    d.setAttribute('aria-labelledby', 'luedH');
    let done = false;
    const end = (v: { lineup: Slot[]; own?: boolean; set?: boolean } | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    /** The part's role list: the band's roles by where they come from, a role typed before as it was, and Andere rol…. */
    const roleSelect = (s: Row, i: number) => {
      const w = wordOf(s.role, vocab), cur = w?.role ?? s.role;
      // Just the word: a closed list on a phone shows it whole; who plays it is the next list.
      const opt = (x: RoleWord) => `<option value="${esc(x.role)}"${x.role === cur ? ' selected' : ''}>${esc(x.role)}</option>`;
      return `<select class="luedr" name="role" aria-label="Partij ${i + 1}">
        ${s.role ? '' : `<option value="" selected>${s.member ? 'Geen partij (speelt mee)' : 'Kies een partij…'}</option>`}
        ${GROUPS.map(([src, label]) => { const ws = vocab.filter(x => src.includes(x.source)); return ws.length ? `<optgroup label="${label}">${ws.map(opt).join('')}</optgroup>` : '' }).join('')}
        ${s.role && !w ? `<optgroup label="Zoals eerder getypt"><option value="${esc(s.role)}" selected>${esc(s.role)}</option></optgroup>` : ''}
        <option value="${OTHER}"${s.other ? ' selected' : ''}>Andere rol…</option></select>`;
    };
    /** Who plays it: the people who play this role first (usual first), each with their other roles; then the rest. */
    const memberSelect = (s: Row) => {
      const { plays, others } = playersFor(s.role, vocab, o.players);
      const here = normRole(s.role);
      const label = (p: LineupPlayer, mine: boolean) => {
        const rs = rolesOf(p).filter(r => !mine || r !== here && wordOf(r, vocab)?.role !== (wordOf(s.role, vocab)?.role ?? here));
        const inv = p.tier === 'invaller' ? ' · invaller' : '';
        if (mine) return `${p.name}${usualFor(s.role, vocab, p) ? '' : ' (soms)'}${rs.length ? ` · ook ${rs.join(', ')}` : ''}${inv}`;
        return `${p.name} · ${rs.length ? rs.join(', ') : 'nog geen rollen'}${inv}`;
      };
      const opt = (p: LineupPlayer, mine: boolean) => `<option value="${p.id}"${p.id === s.member ? ' selected' : ''}>${esc(label(p, mine))}</option>`;
      const lid = others.filter(p => p.tier !== 'invaller'), inv = others.filter(p => p.tier === 'invaller');
      return `<select class="luedm" name="member" aria-label="Wie speelt ${esc(s.role || 'deze partij')}"><option value="">Open</option>
        ${plays.length ? `<optgroup label="Speelt ${esc(s.role)}">${plays.map(p => opt(p, true)).join('')}</optgroup>` : ''}
        ${lid.length ? `<optgroup label="${plays.length ? 'Andere leden' : 'Leden'}">${lid.map(p => opt(p, false)).join('')}</optgroup>` : ''}
        ${inv.length ? `<optgroup label="${plays.length ? 'Andere invallers' : 'Invallers'}">${inv.map(p => opt(p, false)).join('')}</optgroup>` : ''}</select>`;
    };
    /** One line under a part: a member on two parts (zang and gitaar), or on a role that is not theirs. */
    const hint = (s: Row, i: number) => {
      if (!s.member) return '';
      const p = o.players.find(x => x.id === s.member);
      if (!p) return '';
      const also = rows.filter((x, j) => j !== i && x.member === s.member && x.role).map(x => x.role);
      if (also.length) return `<p class="small luedh">${icon('people')} ${esc(p.name)} speelt hier ook ${esc(also.join(' en '))}.</p>`;
      if (s.role && !playersFor(s.role, vocab, [p]).plays.length) return `<p class="small luedh">${esc(p.name)} heeft ${esc(s.role)} niet als rol${rolesOf(p).length ? ` (speelt ${esc(rolesOf(p).join(', '))})` : ''}.</p>`;
      return '';
    };
    const draw = () => {
      d.innerHTML = `<form method="dialog"><h2 id="luedH">${icon('people')}<span>${esc(o.title)}</span></h2>
        <p class="small">${esc(o.note)}</p>
        <datalist id="luedInst">${(o.instruments ?? []).filter(x => !wordOf(x, vocab)).map(r => `<option value="${esc(r)}">`).join('')}</datalist>
        <ol class="luedl">${rows.map((s, i) => `<li data-i="${i}">
          <span class="luedrw"><span class="luedic" aria-hidden="true">${s.role ? roleIcon(s.role) : icon('note')}</span>${roleSelect(s, i)}</span>
          ${memberSelect(s)}
          <span class="luedb"><button type="button" class="sm" data-up="${i}" aria-label="Omhoog"${i ? '' : ' disabled'}>${icon('up')}</button><button type="button" class="sm" data-del="${i}" aria-label="Partij ${esc(s.role || String(i + 1))} weglaten" data-tip="Weglaten">${icon('x')}</button></span>
          ${s.other ? `<span class="luedo"><input class="luedot" list="luedInst" maxlength="40" value="${esc(s.typed ?? '')}" placeholder="bv. slide gitaar, trompet" aria-label="Andere rol voor partij ${i + 1}" autocomplete="off"><button type="button" class="sm" data-addrole="${i}">${icon('plus')} Toevoegen</button></span>` : ''}
          ${hint(s, i)}
        </li>`).join('')}</ol>
        <button type="button" class="sm" data-add>${icon('plus')} Partij toevoegen</button>
        ${o.own ? `<p class="small luedown">Deze datum heeft een eigen bezetting. <button type="button" class="sm" data-reset>Terug naar de vaste bezetting</button></p>` : ''}
        <div class="dlga"><button type="button" data-cancel>Annuleren</button><button class="pri" value="ok">Opslaan</button></div></form>`;
    };
    const read = () => {
      d.querySelectorAll<HTMLLIElement>('.luedl li').forEach(li => {
        const i = +li.dataset.i!, role = li.querySelector<HTMLSelectElement>('.luedr')!.value;
        const typed = li.querySelector<HTMLInputElement>('.luedot')?.value;
        rows[i] = { role: role === OTHER ? rows[i].role : role, member: +li.querySelector<HTMLSelectElement>('.luedm')!.value || undefined, other: role === OTHER, typed };
      });
    };
    const refocus = (i: number, sel: string) => d.querySelector<HTMLElement>(`.luedl li[data-i="${i}"] ${sel}`)?.focus();
    /** Andere rol…: the typed role joins the band's roles (normalised: "Zanger" is zang). */
    const commit = (i: number): boolean => {
      read();
      const r = rows[i], typed = (r.typed ?? '').trim();
      if (!typed) { toast('Typ de naam van de rol, bv. slide gitaar.', 3500, 'shake'); refocus(i, '.luedot'); return false }
      const { role, added } = addRole(typed, vocab);
      rows[i] = { role, member: r.member };
      draw(); refocus(i, '.luedm');
      toast(added ? `${role} staat nu bij de rollen van de band.` : `De band kent die rol al als ${role}.`, 3000, 'nod');
      return true;
    };
    const save = async (slots: Slot[] | null) => {
      const btn = d.querySelector<HTMLButtonElement>('.pri');
      if (btn) btn.disabled = true;
      const r = await api<{ lineup: Slot[]; lineup_own?: boolean; lineup_set?: boolean }>('PUT', o.path, { slots });
      if (btn) btn.disabled = false;
      if (!r.ok) { toast(r.status === 403 ? 'Alleen wie deze afspraak mag beheren past de bezetting aan.' : 'Opslaan lukte niet. Heeft elke partij een rol of een speler?', 5000, 'shake'); return }
      toast(slots ? 'Bezetting opgeslagen.' : 'Weer de vaste bezetting.', 3000, 'nod');
      end({ lineup: r.j.lineup, own: r.j.lineup_own, set: r.j.lineup_set });
    };
    d.addEventListener('change', e => {
      const t = e.target as HTMLElement, li = t.closest<HTMLLIElement>('.luedl li');
      if (!li || !t.matches('.luedr, .luedm')) return;
      const i = +li.dataset.i!;
      read(); draw();
      refocus(i, rows[i].other && t.matches('.luedr') ? '.luedot' : t.matches('.luedr') ? '.luedr' : '.luedm');
    });
    d.addEventListener('keydown', e => {
      const t = e.target as HTMLElement;
      if (e.key !== 'Enter' || !t.matches('.luedot')) return;
      e.preventDefault(); commit(+t.closest<HTMLLIElement>('.luedl li')!.dataset.i!);
    });
    d.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-cancel]')) { end(null); return }
      if (t.closest('[data-reset]')) { void save(null); return }
      const ar = t.closest<HTMLElement>('[data-addrole]');
      if (ar) { commit(+ar.dataset.addrole!); return }
      const add = t.closest('[data-add]'), del = t.closest<HTMLElement>('[data-del]'), up = t.closest<HTMLElement>('[data-up]');
      if (!add && !del && !up) return;
      read();
      if (add) rows.push({ role: '' });
      if (del) rows.splice(+del.dataset.del!, 1);
      if (up) { const i = +up.dataset.up!; [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]] }
      draw();
      if (add) d.querySelector<HTMLElement>('.luedl li:last-child .luedr')?.focus();
    });
    d.addEventListener('submit', e => {
      e.preventDefault(); read();
      // A role typed under Andere rol… but not yet added is added now.
      for (let i = 0; i < rows.length; i++) if (rows[i].other && (rows[i].typed ?? '').trim()) {
        const r = rows[i], { role } = addRole(r.typed!, vocab);
        rows[i] = { role, member: r.member };
      }
      const slots = cleanSlots(rows.map(r => ({ role: r.role, member: r.member })));
      if (!slots.length) { toast('Een bezetting heeft minstens één partij.', 4000, 'shake'); return }
      // A date saved exactly as the standing line-up follows it again.
      void save(o.base && sameLineup(slots, o.base) ? null : slots);
    });
    d.onclose = () => end(null);
    draw();
    document.body.append(d);
    d.showModal();
    d.querySelector<HTMLElement>('.luedr, [data-add]')?.focus();
  });
}

const CSS = `
.lued{width:min(600px,96vw)}
.luedl{list-style:none;margin:8px 0;padding:0;display:grid;gap:8px}
.luedl li{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr) auto;gap:6px;align-items:center}
.luedl input,.luedl select{min-height:40px;width:100%}
.luedrw{display:flex;align-items:center;gap:6px;min-width:0}.luedic{display:inline-flex;flex:none;opacity:.8}
.luedb{display:inline-flex;gap:2px}.luedb button{min-width:40px;min-height:40px}
.luedo{grid-column:1 / -1;display:flex;gap:6px;align-items:center}.luedo input{flex:1}
.luedh{grid-column:1 / -1;margin:0}
.luedown{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.lnscore{display:grid;grid-template-columns:minmax(0,1.8fr) repeat(var(--dates),minmax(0,1fr));grid-template-rows:auto repeat(var(--parts),minmax(58px,auto)) auto;max-width:840px;margin:10px 0}
.lnscore .lnpart,.lnscore .lnbar{display:grid;grid-row:1/-1;grid-template-rows:subgrid;min-width:0;color:var(--ink);text-decoration:none;font-size:13px}
.lnscore .lnbar{border-radius:8px;position:relative;text-align:center}
.lnscore .lnbar:hover,.lnscore button:hover{background:var(--card);outline:1px solid var(--line)}
.lnscore .lnpart{position:relative;padding-right:13px}
.lnscore .lnpart:after{content:'';position:absolute;grid-row:2/-2;right:0;top:8px;bottom:8px;width:7px;border:solid var(--ink);border-width:2px 0 2px 3px;border-radius:4px 0 0 4px}
.lnscore .lnlabel{display:grid;align-content:center;justify-items:start;gap:2px;white-space:normal;overflow-wrap:anywhere;min-width:0;border:0;background:transparent;text-align:left;padding:4px;font-size:14px}
.lnscore .lnlabel .small{display:flex;align-items:center;gap:4px;min-width:0;max-width:100%;font-size:12px}
.lnscore .lnlabel .ic{flex:none}
.lnscore .lnwhen{display:grid;align-content:center;justify-items:center;padding:4px 0;gap:2px;min-height:44px}
.lnscore .lnwhen b{font-variant-numeric:tabular-nums}
.lnscore .lnwhen small{font-size:12px;color:var(--mut)}
.lnscore .lnbar>small{overflow-wrap:anywhere;font-size:12px;padding:4px 2px 8px;line-height:1.35}
.lnscore .lncell{display:grid;place-items:center;position:relative;min-width:0}
.lnscore .lncell:after{position:absolute;content:'';right:0;top:0;bottom:0;border-right:1px solid var(--mut);opacity:.55}
.lnscore .lncell svg{grid-area:1/1}
.lnscore .lnstaff{width:100%;height:44px}
.lnscore .lnsub{font-size:12px;color:var(--sup);font-weight:700;position:absolute;bottom:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:16px}
.lnscore .lnbrace{position:absolute;left:-9px;top:calc(50% - 20px)}
.lnscore .lnopen,.lngap{color:var(--accent-text)}
.lnscore.nodates{display:flex;gap:6px;flex-wrap:wrap}
.lnscore.nodates .lnlabel{border:1px solid var(--line);border-radius:10px;padding:8px 10px}
#bLineup [data-lineup-band]{min-height:44px}
@media (max-width:480px){.luedl li{grid-template-columns:minmax(0,1fr) auto;padding-bottom:8px;border-bottom:1px solid var(--line)}.luedl li .luedm{grid-column:1;grid-row:2}.luedb{grid-row:1 / span 2;grid-column:2;flex-direction:column}}
`;

interface PlanLite extends ScorePlan { members: (LineupPlayer & { roles: string[]; all_roles?: string[] })[]; lineup: Slot[]; lineup_set: boolean; role_vocab?: RoleWord[]; role_instruments?: string[] }
/** The dialog's players from the planner's members: all their roles, and the usual ones (Vast). */
export const lineupPlayers = (ms: { id: number; name: string; tier?: string; roles: string[]; all_roles?: string[] }[]): LineupPlayer[] =>
  ms.map(m => ({ id: m.id, name: m.name, tier: m.tier, roles: m.all_roles ?? m.roles, usual: m.roles }));
function scoreHtml(p: PlanLite, today: string, lid: boolean) {
  const { bars, gaps } = lineupScore(p, today);
  const name = (id?: number) => p.members.find(m => m.id === id)?.name;
  const labels = p.lineup.map(s => {
    const who = name(s.member), tag = who || lid ? 'button' : 'span';
    const action = who ? `data-ln-member="${s.member}"` : lid ? 'data-ln-edit' : '';
    return `<${tag} class="lnlabel" ${action}><span class="small">${s.role ? roleIcon(s.role) : ''}${esc(s.role || 'speelt mee')}</span><b>${esc(who ?? 'open')}</b></${tag}>`;
  }).join('');
  if (!labels) return '<p class="small">Nog geen partijen.</p>';
  if (!bars.length) return `<div class="lnscore nodates">${labels}</div>`;
  const part = (s: Slot) => partName(s, p.members);
  const gap = gaps[0];
  const lead = gap && lid ? `<p class="lngap">${icon('warn')} <b>${esc(part(gap.slot))}</b> staat ${gap.count} van de komende ${bars.length} keer open.</p>` : '';
  const measures = bars.map(({ event, cells, complete, missing }, j) => {
    const day = new Date(event.day + 'T12:00');
    const date = day.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
    const details = [date, event.start || event.part];
    const notes = cells.map((cell,i) => {
      const slot = p.lineup[i], kind = staffKind(slot.role), who = name(cell?.by);
      const alt = cell && (cell.state === 'invaller' || cell.state === 'over' || cell.state === 'speelt' && cell.by !== slot.member);
      const state = alt ? 'over' : cell?.state;
      const title = part(slot) + ': ' + (alt ? (who ? who + ' valt in' : 'invaller') :
        state === 'speelt' ? who + ' speelt' : state === 'wacht' ? 'nog geen antwoord' : state === 'misschien' ? 'misschien' : state === 'open' ? 'open' : 'niet gepland');
      details.push(title);
      const staff = kind === 'one' ? lines(0,100,22,4,1) : kind === 'grand' ? lines(0,100,4,3) + lines(0,100,28,3) : lines(0,100,12,5);
      const brace = kind === 'grand' && !j ? '<svg class="lnbrace" aria-hidden="true" width="10" height="40" viewBox="0 0 10 40"><path fill="currentColor" d="M10 1 Q2 4 5 11 Q8 17 1 20 Q8 23 5 29 Q2 36 10 39 Q4 36 8 29 Q10 23 4 20 Q10 17 8 11 Q4 4 10 1Z"/></svg>' : '';
      const col = alt ? 'var(--sup)' : state === 'speelt' ? 'var(--st-kl)' : state === 'wacht' ? MUT : INK;
      const y = kind === 'grand' ? 13 : 22;
      const symbol = !cell ? '' : state === 'open' ? restWhole(22,y,'var(--accent-text)',14) :
        head(22,y,{ fill: col, open: state === 'misschien', dash: state === 'wacht' ? '2 3' : undefined }) +
        (state === 'wacht' ? '' : stem(28,y-1,Math.min(16,y-3),col));
      return `<span class="lncell" data-staff="${kind}" data-state="${state ?? 'omitted'}" title="${esc(title)}">
        ${brace}<svg class="lnstaff" viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">${staff}</svg>
        ${staffSvg(44,44,title,symbol)}${alt ? `<span class="lnsub">${esc(who ?? 'invaller')}</span>` : ''}</span>`;
    }).join('');
    const verdict = complete ? 'Compleet' : missing.join(', ') || 'Geen partijen';
    return `<a class="lnbar" href="${afspraakPath(event.id)}" aria-label="${esc(details.join(', ') + '. ' + verdict)}">
      <span class="lnwhen"><small>${day.toLocaleDateString('nl-NL',{ weekday:'short' })}</small><b>${esc(date)}</b></span>
      ${notes}<small class="${complete ? 'lnok' : 'lnopen'}">${esc(verdict)}</small></a>`;
  }).join('');
  return `${lead}<div class="lnscore" role="group" aria-label="Vaste bezetting per datum" style="--dates:${bars.length};--parts:${p.lineup.length}">
    <div class="lnpart"><b class="small lnwhen">Partij</b>${labels}<span class="small">${bars.some(b => !b.complete) ? 'Mist nog' : ''}</span></div>${measures}</div>
    <p class="small">Groen speelt, blauw valt in. Een open noot betekent misschien. Stippels betekenen nog geen antwoord. Een rust is een open plek.</p>`;
}

/** Band → Leden: the standing line-up and each upcoming date's exceptions. */
export async function bandLineupPane(box: HTMLElement | null, lid: boolean, showMember: (id: number) => void) {
  if (!box) return;
  style(); installStaffCss();
  const end = new Date(), day = isoLocal(end);
  end.setDate(end.getDate() + 60);
  const r = await api<PlanLite>('GET', `/api/planner?from=${day}&to=${isoLocal(end)}`, undefined, true);
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = '<p class="small">De bezetting is nu niet te laden.</p>'; return }
  const p = r.j, players = lineupPlayers(p.members);
  box.innerHTML = `${scoreHtml(p, day, lid)}
    ${p.lineup_set ? '' : '<p class="small">Nog niet ingesteld: nu speelt elk lid op zijn vaste rollen (uit het profiel); wie zingt en gitaar speelt, staat op allebei.</p>'}
    ${lid ? `<button class="sm" data-lineup-band>${icon('pencil')} Bezetting aanpassen</button>` : ''}`;
  box.querySelectorAll<HTMLElement>('[data-ln-member]').forEach(b => b.onclick = () => showMember(+b.dataset.lnMember!));
  box.querySelectorAll<HTMLElement>('[data-lineup-band],[data-ln-edit]').forEach(b => b.onclick = async () => {
    const res = await editLineup({
      title: 'Vaste bezetting', path: '/api/planner/lineup', slots: p.lineup.length ? p.lineup : [{ role: '' }], players, vocab: p.role_vocab, instruments: p.role_instruments,
      note: 'Per partij wie die normaal speelt. Elke repetitie en elk optreden volgt deze bezetting, tot je een datum zelf aanpast. Zegt iemand "kan niet", dan staat zijn partij open.',
    });
    if (res) void bandLineupPane(box, lid, showMember);
  });
}
