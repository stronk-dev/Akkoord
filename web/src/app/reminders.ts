import { t as uiText, uiAttribute } from './i18n.ts';
import { t, tn } from './i18n.ts';
import { api, app, band, esc, full, tier, toast, type MyBand, may } from './core.ts';
import { row } from './settingsui.ts';
import { icon } from './icons.ts';

type Question = { conv: number } | { event: number; day: string; part: string };

/** allowed: who may remind (a lid; for an event also whoever may edit it,
 *  store.MayManageEvent; the server checks the same). */
export function reminderButton(id: number, vote = false, allowed = may('beheer')) {
  if (!allowed) return '';
  const label = vote ? uiText('uiAgenda.herinnerLedenDieNogNiet') : uiText('uiAgenda.herinnerWieNogGeenBeschikbaarheid');
  return `<button type="button" class="sm" data-a="remind" data-remind="${id}" aria-label="${label}" data-tip="${label}${uiAttribute('uiAgenda.eenKeerPerDagIeder')}">${icon('bell')} ${uiText('firstday.remind')}</button>`;
}

/** slug: another band's question (Vandaag's regelaar lines, W23); left out for the tab's band. names: who the
 *  date waits for, as the line shows them; whoever of them gets no push or mail is named (M38). */
export async function sendReminder(button: HTMLElement, question: Question, slug?: string, names?: string[]) {
  button.setAttribute('disabled', '');
  const r = await api<{ already: boolean; reached?: string[]; app?: string[] }>('POST', slug ? `/api/b/${encodeURIComponent(slug)}/reminders` : '/api/reminders', question);
  if (!r.ok) {
    button.removeAttribute('disabled');
    toast(r.status === 404 ? uiText('uiAgenda.dezeVraagStaatNietMeer') : uiText('uiAgenda.herinnerenLukteNietProbeerHet'));
    return;
  }
  button.textContent = uiText('firstday.remindedToday');
  button.removeAttribute('aria-label');
  button.removeAttribute('data-tip');
  const who = 'conv' in question ? uiText('uiAgenda.wieNogNietHeeftGestemd') : uiText('uiAgenda.wieNogNietHeeftGeantwoord');
  // Herinner says honestly whom it cannot reach (M38, A2 BC-5): who has no notices on sees it only in the app.
  const reached = r.j.reached ?? [], unreached = names ? names.filter(n => !reached.includes(n)) : r.j.app ?? [];
  toast(r.j.already ? uiText('uiAgenda.erIsVandaagAlEen') : unreached.length && 'event' in question
    ? tn('firstday.remindUnreached', unreached.length, { names: unreached.join(', ') })
    : `${uiText('uiOpnames.alleen')} ${who} ${uiText('uiAgenda.krijgtEenMeldingWeSlaan')}`, unreached.length ? 9000 : 5000);
}

// Ik → Instellingen → Meldingen → Herinneringen van bandleden: one switch per
// band where you plan along (lid, invaller), the tab's band first. Each
// follows that membership on all devices; phone and browser alerts are a
// separate, optional setting under "Op dit apparaat".
const fullBand = (b: MyBand) => (b.tier ?? 'lid') === 'lid' || b.tier === 'invaller';
/** The bands this person gets reminders in, the tab's band first. */
export function reminderBands(): MyBand[] {
  const me = app.me;
  if (!me) return [];
  const list = (me.bands ?? []).filter(fullBand);
  if (!list.length && me.workspace.slug && full()) list.push({ id: me.workspace.id, name: me.workspace.name, slug: me.workspace.slug, member: me.id, unread: 0, tier: tier() });
  return list.sort((a, b) => Number(b.slug === band()) - Number(a.slug === band()));
}
const state = new Map<string, boolean | null>();
/** Fetch each band's switch; redraw() draws Meldingen again. */
export async function loadReminders(redraw: () => void) {
  const bands = reminderBands();
  const got = await Promise.all(bands.map(b => api<{ enabled: boolean }>('GET', `/api/b/${b.slug}/reminders`, undefined, true)));
  let changed = false;
  bands.forEach((b, i) => { const v = got[i].ok ? got[i].j.enabled : null; if (state.get(b.slug) !== v) { state.set(b.slug, v); changed = true } });
  if (changed) redraw();
}
/** The row (empty without a band to plan in). */
export function remindersRow(): string {
  const bands = reminderBands();
  if (!bands.length) return '';
  const word = (b: MyBand) => { const v = state.get(b.slug); return v === undefined ? '…' : v === null ? '?' : v ? t('common.on').toLowerCase() : t('common.off').toLowerCase() };
  return row({ id: 'reminders', label: t('set.remindersRow'), value: bands.map(b => `${esc(b.name)} ${word(b)}`).join(' · '), words: uiText('uiAgenda.herinneringenHerinnerenStemmenBeschikbaarheidBel'),
    editor: `<p class="small">${uiText('uiAgenda.eenBandlidKanJeEen')}</p>
      <div id="ikReminders">${bands.map(b => { const v = state.get(b.slug); return `<label class="check"><input type="checkbox" data-remind-band="${esc(b.slug)}" data-member="${b.member}"${v ? ' checked' : ''}${v === undefined || v === null ? ' disabled' : ''}> ${esc(b.name)}</label>` }).join('')}</div>
      ${bands.some(b => state.get(b.slug) === null) ? `<span class="small" role="status">${uiText('uiAgenda.verbindOpnieuwOmDezeInstelling')}</span>` : ''}` });
}
/** Saves a switch; redraw() draws Meldingen again. */
export function wireReminders(root: HTMLElement, redraw: () => void, refresh: () => void) {
  root.addEventListener('change', async e => {
    const input = (e.target as HTMLElement).closest<HTMLInputElement>('[data-remind-band]');
    if (!input) return;
    const slug = input.dataset.remindBand!, name = reminderBands().find(b => b.slug === slug)?.name ?? '';
    input.disabled = true;
    const r = await api('PUT', `/api/b/${slug}/reminders`, { member: +input.dataset.member!, enabled: input.checked });
    input.disabled = false;
    if (!r.ok) { input.checked = !input.checked; toast(uiText('uiAgenda.jeInstellingIsNietOpgeslagen')); return }
    state.set(slug, input.checked);
    redraw(); refresh();
    toast(input.checked ? `${uiText('uiAgenda.herinneringenVan')} ${name} ${uiText('uiAgenda.staanAan')}` : `${uiText('uiAgenda.herinneringenVan')} ${name} ${uiText('uiAgenda.staanUit')}`);
  });
}
