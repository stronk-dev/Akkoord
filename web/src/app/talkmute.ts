// Ik → Instellingen → Meldingen → Bandgesprekken stil: one switch per band
// (store/announce.go, DESIGN §10.8). Stil means no notices from the band's
// channels and topics and no chat rows on Vandaag, while an @mention of you
// or a reply to you still comes through (as in a chat app); "Ook
// vermeldingen stil" stops those too. A Mededeling and a Gesprek
// (one-on-one) always come through. A single channel goes quiet from its
// own header (Overleg → the channel → Meldingen).
import { api, app, band, esc, tier, toast, type MyBand } from './core.ts';
import { row } from './settingsui.ts';

const talking = (b: MyBand) => ['lid', 'invaller', 'aanhang'].includes(b.tier ?? 'lid');
/** The bands whose talk this person reads, the tab's band first. */
export function talkBands(): MyBand[] {
  const me = app.me;
  if (!me) return [];
  const list = (me.bands ?? []).filter(talking);
  if (!list.length && me.workspace.slug && ['lid', 'invaller', 'aanhang'].includes(tier())) list.push({ id: me.workspace.id, name: me.workspace.name, slug: me.workspace.slug, member: me.id, unread: 0, tier: tier() });
  return list.sort((a, b) => Number(b.slug === band()) - Number(a.slug === band()));
}
type Mute = { muted: boolean; quiet: boolean };
const state = new Map<string, Mute | null>();
/** Fetch each band's switch; redraw() draws Meldingen again. */
export async function loadTalkMute(redraw: () => void) {
  const bands = talkBands();
  const got = await Promise.all(bands.map(b => api<Mute>('GET', `/api/b/${b.slug}/talk/muted`, undefined, true)));
  let changed = false;
  bands.forEach((b, i) => { const v = got[i].ok ? { muted: !!got[i].j.muted, quiet: !!got[i].j.quiet } : null; if (JSON.stringify(state.get(b.slug)) !== JSON.stringify(v)) { state.set(b.slug, v); changed = true } });
  if (changed) redraw();
}
/** The row (empty without a band). */
export function talkMuteRow(): string {
  const bands = talkBands();
  if (!bands.length) return '';
  const word = (b: MyBand) => { const v = state.get(b.slug); return v === undefined ? '…' : v === null ? '?' : v.quiet ? 'helemaal stil' : v.muted ? 'stil' : 'meldingen' };
  return row({ id: 'talkmute', label: 'Bandgesprekken stil', value: bands.map(b => `${esc(b.name)} ${word(b)}`).join(' · '), words: 'stil dempen mute kanaal kanalen band gesprekken vermeldingen mededelingen',
    editor: `<p class="small">Stil: geen meldingen van de kanalen en onderwerpen van die band en geen rij op Vandaag. Noemt iemand je (@naam) of antwoordt iemand je, dan hoor je dat nog wel, tenzij je ook vermeldingen stil zet. Een mededeling voor de band en een gesprek met z'n tweeën komen altijd door. Eén kanaal stil zetten doe je in dat kanaal (Overleg → het kanaal → Meldingen).</p>
      <div id="ikTalkMute">${bands.map(b => { const v = state.get(b.slug), off = v === undefined || v === null; return `<label class="check"><input type="checkbox" data-talkmute="${esc(b.slug)}"${v?.muted ? ' checked' : ''}${off ? ' disabled' : ''}> ${esc(b.name)} stil</label>
        <label class="check sub" style="margin-left:26px"><input type="checkbox" data-talkquiet="${esc(b.slug)}"${v?.quiet ? ' checked' : ''}${off || !v?.muted ? ' disabled' : ''}> Ook vermeldingen stil</label>` }).join('')}</div>` });
}
/** Saves a switch; redraw() draws Meldingen again. */
export function wireTalkMute(root: HTMLElement, redraw: () => void) {
  root.addEventListener('change', async e => {
    const input = (e.target as HTMLElement).closest<HTMLInputElement>('[data-talkmute],[data-talkquiet]');
    if (!input) return;
    const slug = input.dataset.talkmute ?? input.dataset.talkquiet!, name = talkBands().find(b => b.slug === slug)?.name ?? '';
    const cur = state.get(slug) ?? { muted: false, quiet: false };
    const next: Mute = input.dataset.talkmute ? { muted: input.checked, quiet: input.checked && cur.quiet } : { muted: cur.muted, quiet: cur.muted && input.checked };
    input.disabled = true;
    const r = await api('PUT', `/api/b/${slug}/talk/muted`, next);
    input.disabled = false;
    if (!r.ok) { input.checked = !input.checked; toast('Je instelling is niet opgeslagen. Probeer het later opnieuw.'); return }
    state.set(slug, next);
    redraw();
    toast(next.quiet ? `${name} staat helemaal stil: alleen mededelingen en gesprekken met z'n tweeën komen nog door.` : next.muted ? `${name} staat stil: @vermeldingen, mededelingen en gesprekken met z'n tweeën komen nog door.` : `Je krijgt weer meldingen van ${name}.`, 4000, 'nod');
  });
}
