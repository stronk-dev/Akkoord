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
import { roleIcon } from './roleicon.ts';
import { addRole, cleanSlots, normRole, playersFor, sameLineup, usualFor, wordOf, type RolePlayer, type RoleWord, type Slot } from './lineuppure.ts';
import { SUGGESTED_ROLES } from './quorum.ts';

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
  const nameOf = (id: number) => o.players.find(p => p.id === id)?.name ?? '';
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
      const opt = (x: RoleWord) => {
        const who = x.plays.map(nameOf).filter(Boolean);
        const tail = who.length ? ` · ${who.slice(0, 3).join(', ')}${who.length > 3 ? ` +${who.length - 3}` : ''}` : x.songs ? ` · ${x.songs} ${x.songs === 1 ? 'liedje' : 'liedjes'}` : '';
        return `<option value="${esc(x.role)}"${x.role === cur ? ' selected' : ''}>${esc(x.role + tail)}</option>`;
      };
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
.lnlineup{list-style:none;margin:6px 0 10px;padding:0;display:flex;flex-wrap:wrap;gap:6px}.lnlineup li{display:grid;padding:6px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);min-width:96px}
.lnlineup .lnr{display:flex;align-items:center;gap:4px}
@media (max-width:480px){.luedl li{grid-template-columns:minmax(0,1fr) auto;padding-bottom:8px;border-bottom:1px solid var(--line)}.luedl li .luedm{grid-column:1;grid-row:2}.luedb{grid-row:1 / span 2;grid-column:2;flex-direction:column}}
`;

interface PlanLite { members: (LineupPlayer & { roles: string[]; all_roles?: string[] })[]; lineup: Slot[]; lineup_set: boolean; role_vocab?: RoleWord[]; role_instruments?: string[] }
/** The dialog's players from the planner's members: all their roles, and the usual ones (Vast). */
export const lineupPlayers = (ms: { id: number; name: string; tier?: string; roles: string[]; all_roles?: string[] }[]): LineupPlayer[] =>
  ms.map(m => ({ id: m.id, name: m.name, tier: m.tier, roles: m.all_roles ?? m.roles, usual: m.roles }));
/** Band → Leden: the standing line-up in words, and Aanpassen for a lid. */
export async function bandLineupPane(box: HTMLElement | null, lid: boolean) {
  if (!box) return;
  style();
  const day = new Date().toISOString().slice(0, 10);
  const r = await api<PlanLite>('GET', `/api/planner?from=${day}&to=${day}`, undefined, true);
  if (!r.ok) { box.innerHTML = '<p class="small">De bezetting is nu niet te laden.</p>'; return }
  const p = r.j, players = lineupPlayers(p.members);
  const name = (id?: number) => players.find(m => m.id === id)?.name;
  box.innerHTML = `<p class="small">Per partij wie die normaal speelt. Elke repetitie en elk optreden volgt deze bezetting, tot iemand een datum zelf aanpast. Zegt iemand "kan niet", dan staat zijn partij open; <b>Compleet</b> is als elke partij iemand heeft die kan.</p>
    <ul class="lnlineup">${p.lineup.map(s => `<li><span class="small lnr">${s.role ? roleIcon(s.role) : ''}${esc(s.role || 'speelt mee')}</span> <b>${esc(name(s.member) ?? 'open')}</b></li>`).join('') || '<li class="small">Nog geen partijen.</li>'}</ul>
    ${p.lineup_set ? '' : '<p class="small">Nog niet ingesteld: nu speelt elk lid op zijn vaste rollen (uit het profiel); wie zingt en gitaar speelt, staat op allebei.</p>'}
    ${lid ? `<button class="sm" data-lineup-band>${icon('pencil')} Bezetting aanpassen</button>` : ''}`;
  box.querySelector<HTMLElement>('[data-lineup-band]')?.addEventListener('click', async () => {
    const res = await editLineup({
      title: 'Vaste bezetting', path: '/api/planner/lineup', slots: p.lineup.length ? p.lineup : [{ role: '' }], players, vocab: p.role_vocab, instruments: p.role_instruments,
      note: 'Per partij wie die normaal speelt. Elke repetitie en elk optreden volgt deze bezetting, tot je een datum zelf aanpast. Zegt iemand "kan niet", dan staat zijn partij open.',
    });
    if (res) void bandLineupPane(box, lid);
  });
}
