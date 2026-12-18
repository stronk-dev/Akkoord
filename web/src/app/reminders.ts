import { t } from './i18n.ts';
import { api, app, esc, full, tier, toast } from './core.ts';
import { icon } from './icons.ts';

type Question = { conv: number } | { event: number; day: string; part: string };

export function reminderButton(id: number, vote = false) {
  if (tier() !== 'lid') return '';
  const label = vote ? 'Herinner leden die nog niet hebben gestemd' : 'Herinner wie nog geen beschikbaarheid heeft ingevuld';
  return `<button type="button" class="sm" data-a="remind" data-remind="${id}" aria-label="${label}" data-tip="${label}. Eén keer per dag voor de hele band.">${icon('bell')} Herinner</button>`;
}

export async function sendReminder(button: HTMLElement, question: Question) {
  button.setAttribute('disabled', '');
  const r = await api<{ already: boolean }>('POST', '/api/reminders', question);
  if (!r.ok) {
    button.removeAttribute('disabled');
    toast(r.status === 404 ? 'Deze vraag staat niet meer open.' : 'Herinneren lukte niet. Probeer het later opnieuw.');
    return;
  }
  button.textContent = 'Vandaag herinnerd';
  button.removeAttribute('aria-label');
  button.removeAttribute('data-tip');
  const who = 'conv' in question ? 'wie nog niet heeft gestemd' : 'wie nog niet heeft geantwoord';
  toast(r.j.already ? 'Er is vandaag al een herinnering verstuurd.' : `Alleen ${who} krijgt een melding. We slaan mensen over die herinneringen hebben uitgezet.`);
}

// This switch follows the band membership on all devices. Phone/browser
// alerts are a separate, optional setting under Meldingen op dit apparaat.
export async function showReminderSettings(root: HTMLElement, refresh: () => void) {
  const box = root.querySelector<HTMLElement>('#ikReminders');
  const me = app.me;
  if (!box || !me || !full()) return;
  box.innerHTML = `<h3>${t('set.reminders', { band: esc(me.workspace.name) })}</h3>
    <div class="field"><label class="check"><input type="checkbox" disabled> Ontvangen via de bel</label>
      <span class="small">Een bandlid kan je één keer per dag per vraag herinneren als je nog niet hebt gestemd of je beschikbaarheid nog niet hebt ingevuld. Zet dit uit om deze herinneringen ook op je andere apparaten te stoppen.</span>
      <span class="small" role="status">Laden…</span></div>`;
  const input = box.querySelector('input')!;
  const status = box.querySelector<HTMLElement>('[role=status]')!;
  const pref = await api<{ enabled: boolean }>('GET', '/api/reminders');
  if (!pref.ok) { status.textContent = 'Verbind opnieuw om deze instelling te bekijken.'; return }
  input.checked = pref.j.enabled;
  input.disabled = false;
  status.hidden = true;
  input.onchange = async () => {
    input.disabled = true;
    const r = await api('PUT', '/api/reminders', { member: me.id, enabled: input.checked });
    input.disabled = false;
    if (!r.ok) {
      input.checked = !input.checked;
      toast('Je instelling is niet opgeslagen. Probeer het later opnieuw.');
      return;
    }
    refresh();
    toast(input.checked ? 'Herinneringen voor deze band staan aan.' : 'Herinneringen voor deze band staan uit.');
  };
}
