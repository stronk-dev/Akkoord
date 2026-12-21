// An archive can become a session later. The recording is a private draft
// even when the owner has already shared the source video.
import { api, app, esc, full, nav, overlay, owner } from './core.ts';
import { locale, t } from './i18n.ts';
import { loadNights } from './media.ts';
import { nightKey, parseNight, sessionDay } from './mediapure.ts';

interface Archive {
  id: number; source_stream?: number; source_moment?: number; session_recording?: number;
  card_video?: boolean; source_encoder?: boolean; shared?: boolean; shown?: boolean;
  day?: string; part?: string; event?: number; taken_at?: number;
}
interface Status { status: '' | 'pending' | 'failed' | 'ready'; recording: number; night: string; waiting: boolean }
interface Action { key: string; label: string; run: () => void }

function openRecording(id: number) {
  document.querySelector<HTMLDialogElement>('dialog.mlb[open]')?.close();
  nav('/opnames/' + id);
}

export function archiveAudioActions(it: Archive, refresh: () => void): Action[] {
  if (!it.source_stream || !full()) return [];
  if (it.session_recording) return [{ key: 'recording', label: t('archive.open'), run: () => openRecording(it.session_recording!) }];
  const actions: Action[] = [{ key: 'session', label: t('archive.assign'), run: () => void assign(it, refresh, false) }];
  if (it.source_encoder && !it.source_moment)
    actions.push({ key: 'audio', label: t('archive.extract'), run: () => void assign(it, refresh, true) });
  return actions;
}

function nightName(key: string) {
  const n = parseNight(key);
  if (!n) return '';
  const day = new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return [day, n.part === 'middag' ? t('firstday.afternoon') : n.part ? t('firstday.evening') : ''].filter(Boolean).join(' · ');
}

async function assign(it: Archive, refresh: () => void, extract: boolean) {
  const who = owner(), url = '/api/media/' + it.id + '/session';
  const previous = it.day ? nightKey(it.day, it.part, it.event) : '';
  const d = document.createElement('dialog');
  d.id = 'archiveSession';
  const date = sessionDay(new Date(it.taken_at || Date.now()));
  d.innerHTML = `<form>
    <h2>${esc(extract ? t('archive.extract') : t('archive.assign'))}</h2>
    <p>${esc(app.me?.workspace.name || '')}</p>
    <div data-choices hidden>
      <label class="dlgf"><span>${esc(t('archive.night'))}</span><select name="night" style="width:100%;min-width:0;min-height:44px"></select></label>
      <label class="dlgf" data-custom hidden><span>${esc(t('archive.date'))}</span><input name="day" type="date" value="${date}" style="width:100%;min-width:0;min-height:44px"></label>
      <p class="small" data-audience></p>
      <p class="small">${esc(t('archive.private'))}</p>
    </div>
    <p role="status">${esc(t('common.loading'))}</p>
    <div class="dlga"><button type="button" data-cancel>${esc(t('common.cancel'))}</button>
      <button class="pri" data-save disabled>${esc(extract ? t('archive.extract') : t('archive.confirm'))}</button></div>
  </form>`;
  document.body.append(d);
  const form = d.querySelector('form')!;
  const select = d.querySelector<HTMLSelectElement>('[name=night]')!;
  const day = d.querySelector<HTMLInputElement>('[name=day]')!;
  const choices = d.querySelector<HTMLElement>('[data-choices]')!;
  const audience = d.querySelector<HTMLElement>('[data-audience]')!;
  const msg = d.querySelector<HTMLElement>('[role=status]')!;
  const save = d.querySelector<HTMLButtonElement>('[data-save]')!;
  const cancel = d.querySelector<HTMLButtonElement>('[data-cancel]')!;
  let timer = 0, busy = false, lookup = 0, ready = 0;
  const active = () => d.open && owner() === who;
  const close = () => { clearTimeout(timer); d.close(); d.remove() };
  d.onclose = close;
  cancel.onclick = close;
  overlay({ kind: 'ask', root: d, onDismiss: close, dirty: () => false, busy: () => busy });
  const add = (key: string, label = nightName(key)) => {
    if (![...select.options].some(o => o.value === key)) select.add(new Option(label, key));
  };
  const fill = async () => {
    if (!active()) return;
    if (previous) add(previous);
    if (!extract || !previous) {
      for (const n of await loadNights(true)) add(n.key);
      add('', t('archive.other'));
      select.value = previous;
    }
    if (!active()) return;
    choices.hidden = false;
    select.disabled = extract && !!previous;
    update();
  };
  const destination = () => select.value || (day.value ? nightKey(day.value, 'avond') : '');
  function update() {
    d.querySelector<HTMLElement>('[data-custom]')!.hidden = !!select.value;
    const move = destination() !== previous;
    audience.textContent = it.card_video ? t('archive.fromCard') : !move ? t('archive.keep')
      : it.shared ? t('archive.shared') : t('archive.move');
    save.disabled = !destination() || busy;
  }
  select.onchange = update;
  day.onchange = async () => {
    const seq = ++lookup;
    for (const opt of [...select.options]) if (opt.dataset.appointment) opt.remove();
    update();
    if (!day.value) return;
    const key = day.value;
    const r = await api<{ events: { id: number; day: string; part: string; place: string; start: string; state: string }[] }>('GET', `/api/planner?from=${key}&to=${key}`);
    if (!active() || seq !== lookup || !r.ok || busy) return;
    for (const e of r.j.events) {
      if (e.state === 'geschrapt') continue;
      const k = nightKey(key, e.part, e.id);
      if ([...select.options].some(o => o.value === k)) continue;
      const option = new Option([nightName(k), e.start, e.place].filter(Boolean).join(' · '), k);
      option.dataset.appointment = '1';
      select.add(option);
    }
    if (select.querySelector('[data-appointment]')) msg.textContent = t('archive.pickEvent');
  };
  const status = async () => {
    if (!active()) return;
    const r = await api<Status>('GET', url);
    if (!active()) return;
    if (!r.ok) { msg.textContent = t('archive.reload'); return }
    const s = r.j;
    if (s.status === 'ready') {
      ready = s.recording;
      choices.hidden = true;
      save.textContent = t('archive.open'); save.hidden = save.disabled = false;
      cancel.textContent = t('common.close');
      msg.textContent = t('archive.ready', { night: nightName(s.night) });
      refresh();
    } else if (s.status === 'pending') {
      choices.hidden = save.hidden = true;
      cancel.textContent = t('common.close');
      msg.textContent = s.waiting ? t('archive.device') : t('archive.pending');
      timer = window.setTimeout(status, 2500);
    } else {
      msg.textContent = s.status === 'failed' ? t('archive.failure') : '';
      save.hidden = false;
      await fill();
    }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (!active() || busy || save.disabled || save.hidden) return;
    if (ready) { close(); openRecording(ready); return }
    const night = destination();
    if (!night) return;
    busy = save.disabled = cancel.disabled = true;
    const r = await api('POST', url, { to:'night', night, previous, from_card:!!it.card_video, guests:false });
    busy = cancel.disabled = false;
    if (!active()) return;
    if (!r.ok) {
      msg.textContent = r.status === 507 ? t('archive.space') : r.status === 409 && it.shared ? t('archive.guests') : t('archive.reload');
      update();
      return;
    }
    refresh();
    await status();
  };
  if (it.card_video) { msg.textContent = ''; await fill() }
  else await status();
}
