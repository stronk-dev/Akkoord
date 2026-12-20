// Bezetting aanpassen (K47 step 2, UX §4ao): one dialog for the band's
// standing line-up (Band → Leden, the planner's Rollen en rooster) and for
// one date's own line-up (the role slots on the day sheet and the afspraak
// page). Per part: its name and who plays it, or open; parts can be added,
// left out and moved. A date's dialog can go back to the standing line-up.
import { api, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { cleanSlots, sameLineup, type Slot } from './lineuppure.ts';
import { SUGGESTED_ROLES } from './quorum.ts';

export interface LineupPlayer { id: number; name: string; tier?: string; roles?: string[] }
export interface LineupEdit {
  /** The dialog's title: "Vaste bezetting" or "Bezetting voor za 14 mrt". */
  title: string;
  note: string;
  slots: Slot[];
  players: LineupPlayer[];
  /** A date: its own copy (Terug naar de vaste bezetting shows). */
  own?: boolean;
  /** For a date: the standing line-up, to say what changed. */
  base?: Slot[];
  /** PUT target and the reply's key. */
  path: string;
}

/** Open the editor; resolves with the saved line-up (null: cancelled). */
let styled = false;
const style = () => { if (styled) return; styled = true; document.head.append(Object.assign(document.createElement('style'), { textContent: CSS })) };

export function editLineup(o: LineupEdit): Promise<{ lineup: Slot[]; own?: boolean; set?: boolean } | null> {
  style();
  const back = document.activeElement as HTMLElement | null;
  const rows: Slot[] = o.slots.map(s => ({ ...s }));
  const roles = [...new Set([...SUGGESTED_ROLES, ...o.players.flatMap(p => p.roles ?? []), ...rows.map(s => s.role).filter(Boolean)])];
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dlg lued';
    d.setAttribute('aria-labelledby', 'luedH');
    let done = false;
    const end = (v: { lineup: Slot[]; own?: boolean; set?: boolean } | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    const opt = (p: LineupPlayer, sel?: number) => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc(p.name)}${p.tier === 'invaller' ? ' (invaller)' : ''}</option>`;
    const draw = () => {
      const leden = o.players.filter(p => p.tier !== 'invaller'), inval = o.players.filter(p => p.tier === 'invaller');
      d.innerHTML = `<form method="dialog"><h2 id="luedH">${icon('people')}<span>${esc(o.title)}</span></h2>
        <p class="small">${esc(o.note)}</p>
        <datalist id="luedRoles">${roles.map(r => `<option value="${esc(r)}">`).join('')}</datalist>
        <ol class="luedl">${rows.map((s, i) => `<li data-i="${i}">
          <input class="luedr" name="role" list="luedRoles" maxlength="40" value="${esc(s.role)}" placeholder="partij, bv. bas" aria-label="Partij ${i + 1}" autocomplete="off">
          <select class="luedm" name="member" aria-label="Wie speelt ${esc(s.role || 'deze partij')}"><option value="">Open</option>
            ${leden.length ? `<optgroup label="Leden">${leden.map(p => opt(p, s.member)).join('')}</optgroup>` : ''}
            ${inval.length ? `<optgroup label="Invallers">${inval.map(p => opt(p, s.member)).join('')}</optgroup>` : ''}</select>
          <span class="luedb"><button type="button" class="sm" data-up="${i}" aria-label="Omhoog"${i ? '' : ' disabled'}>${icon('up')}</button><button type="button" class="sm" data-del="${i}" aria-label="Partij ${esc(s.role || String(i + 1))} weglaten" data-tip="Weglaten">${icon('x')}</button></span>
        </li>`).join('')}</ol>
        <button type="button" class="sm" data-add>${icon('plus')} Partij toevoegen</button>
        ${o.own ? `<p class="small luedown">Deze datum heeft een eigen bezetting. <button type="button" class="sm" data-reset>Terug naar de vaste bezetting</button></p>` : ''}
        <div class="dlga"><button type="button" data-cancel>Annuleren</button><button class="pri" value="ok">Opslaan</button></div></form>`;
    };
    const read = () => {
      d.querySelectorAll<HTMLLIElement>('.luedl li').forEach(li => {
        const i = +li.dataset.i!;
        rows[i] = { role: li.querySelector<HTMLInputElement>('.luedr')!.value, member: +li.querySelector<HTMLSelectElement>('.luedm')!.value || undefined };
      });
    };
    const save = async (slots: Slot[] | null) => {
      const btn = d.querySelector<HTMLButtonElement>('.pri');
      if (btn) btn.disabled = true;
      const r = await api<{ lineup: Slot[]; lineup_own?: boolean; lineup_set?: boolean }>('PUT', o.path, { slots });
      if (btn) btn.disabled = false;
      if (!r.ok) { toast(r.status === 403 ? 'Alleen wie deze afspraak mag beheren past de bezetting aan.' : 'Opslaan lukte niet. Heeft elke partij een naam?', 5000, 'shake'); return }
      toast(slots ? 'Bezetting opgeslagen.' : 'Weer de vaste bezetting.', 3000, 'nod');
      end({ lineup: r.j.lineup, own: r.j.lineup_own, set: r.j.lineup_set });
    };
    d.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-cancel]')) { end(null); return }
      if (t.closest('[data-reset]')) { void save(null); return }
      const add = t.closest('[data-add]'), del = t.closest<HTMLElement>('[data-del]'), up = t.closest<HTMLElement>('[data-up]');
      if (!add && !del && !up) return;
      read();
      if (add) rows.push({ role: '' });
      if (del) rows.splice(+del.dataset.del!, 1);
      if (up) { const i = +up.dataset.up!; [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]] }
      draw();
      if (add) d.querySelector<HTMLInputElement>('.luedl li:last-child .luedr')?.focus();
    });
    d.addEventListener('submit', e => {
      e.preventDefault(); read();
      const slots = cleanSlots(rows);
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
.lued{width:min(560px,96vw)}
.luedl{list-style:none;margin:8px 0;padding:0;display:grid;gap:6px}
.luedl li{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr) auto;gap:6px;align-items:center}
.luedl input,.luedl select{min-height:40px;width:100%}
.luedb{display:inline-flex;gap:2px}.luedb button{min-width:40px;min-height:40px}
.luedown{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.lnlineup{list-style:none;margin:6px 0 10px;padding:0;display:flex;flex-wrap:wrap;gap:6px}.lnlineup li{display:grid;padding:6px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);min-width:96px}
@media (max-width:480px){.luedl li{grid-template-columns:minmax(0,1fr) auto}.luedl li .luedm{grid-column:1;grid-row:2}.luedb{grid-row:1 / span 2;grid-column:2;flex-direction:column}}
`;

interface PlanLite { members: (LineupPlayer & { roles: string[]; all_roles?: string[] })[]; lineup: Slot[]; lineup_set: boolean }
/** Band → Leden: the standing line-up in words, and Aanpassen for a lid. */
export async function bandLineupPane(box: HTMLElement | null, lid: boolean) {
  if (!box) return;
  style();
  const day = new Date().toISOString().slice(0, 10);
  const r = await api<PlanLite>('GET', `/api/planner?from=${day}&to=${day}`, undefined, true);
  if (!r.ok) { box.innerHTML = '<p class="small">De bezetting is nu niet te laden.</p>'; return }
  const p = r.j, players = p.members.map(m => ({ ...m, roles: m.all_roles ?? m.roles }));
  const name = (id?: number) => players.find(m => m.id === id)?.name;
  box.innerHTML = `<p class="small">Per partij wie die normaal speelt. Elke repetitie en elk optreden volgt deze bezetting, tot iemand een datum zelf aanpast. Zegt iemand "kan niet", dan staat zijn partij open; <b>Compleet</b> is als elke partij iemand heeft die kan.</p>
    <ul class="lnlineup">${p.lineup.map(s => `<li><span class="small">${esc(s.role || 'speelt mee')}</span> <b>${esc(name(s.member) ?? 'open')}</b></li>`).join('') || '<li class="small">Nog geen partijen.</li>'}</ul>
    ${p.lineup_set ? '' : '<p class="small">Nog niet ingesteld: nu speelt elk lid op zijn eerste vaste rol (uit het profiel).</p>'}
    ${lid ? `<button class="sm" data-lineup-band>${icon('pencil')} Bezetting aanpassen</button>` : ''}`;
  box.querySelector<HTMLElement>('[data-lineup-band]')?.addEventListener('click', async () => {
    const res = await editLineup({
      title: 'Vaste bezetting', path: '/api/planner/lineup', slots: p.lineup.length ? p.lineup : [{ role: '' }], players,
      note: 'Per partij wie die normaal speelt. Elke repetitie en elk optreden volgt deze bezetting, tot je een datum zelf aanpast. Zegt iemand "kan niet", dan staat zijn partij open.',
    });
    if (res) void bandLineupPane(box, lid);
  });
}
