import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Performance ratings. The recording editor's edit history and timed
// comments are independent. Never persist this projection on the device.
import { t as labelText } from './i18n.ts';
import { api, app, esc, full, on, owner, toast, may } from './core.ts';
import { avatar, avatarStack } from './avatar.ts';
import { icon } from './icons.ts';
import * as P from './recplayer.ts';
import { takeKey, type Tally } from '../music/recmarks.ts';

interface Vote { member: number; name: string; rating: number; note: string; propose: boolean; rev: number }
export interface JudgeTake extends Tally {
  chapter: string; song: number; title: string; day: string; night: string;
  start: number; end: number; uploaded_by: string; proposals: number; suggest: boolean;
  votes: Vote[]; aliases?: { recording: number; chapter: string }[];
}
interface Review { takes: JudgeTake[]; progress: Record<string, string> }
const url = '/api/recordings/judge';
const labels = uiTable(() => ([uiText('uiShell.geenOordeel'), uiText('uiShell.goed'), 'Matig', uiText('uiShell.wegErmee')]));
const mine = (t: JudgeTake) => t.votes.find(v => v.member === app.me?.id);
const date = (t: JudgeTake) => new Date(t.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const clock = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const byChapter = new Map<string, JudgeTake>();
const byRecording = new Map<number, JudgeTake>();
let identity = '', version = 0, takes: JudgeTake[] = [], progress: Review['progress'] = {};
let dialog: HTMLDialogElement | null = null;
let fetchAudio: (id: number) => Promise<P.PRec | null>;

function replace(data?: Review) {
  ++version;
  identity = owner();
  takes = data?.takes ?? [];
  progress = data?.progress ?? {};
  byChapter.clear();
  byRecording.clear();
  for (const t of takes) {
    t.votes ??= [];
    byRecording.set(t.recording, t);
    for (const c of [t, ...t.aliases ?? []]) byChapter.set(takeKey(c), t);
  }
}
export function judged(recording: number, chapter?: string) {
  if (identity !== owner() || !full()) return;
  return chapter === undefined ? byRecording.get(recording) : byChapter.get(takeKey({ recording, chapter }));
}
export async function loadJudge(notify = false) {
  const request = ++version;
  const r = app.me && full() ? await api<Review>('GET', url, undefined, true) : null;
  if (request !== version) return;
  if (r && !r.ok && (r.status === 0 || r.status >= 500) && dialog?.open) return;
  replace(r?.ok ? r.j : undefined);
  if (notify) changed();
}
function changed() { window.dispatchEvent(new Event('judgechange')) }

export function judgeButton(night: string) {
  const count = takes.filter(t => t.night === night).length;
  return count ? `<button class="sm" data-judge-night="${esc(night)}">${icon('check')} Takes beoordelen (${count})</button>` : '';
}

function counts(t: JudgeTake) {
  const me = mine(t);
  return [t.good, t.ok, t.bad].map((n, i) => {
    const names = t.votes.filter(v => v.rating === i + 1).map(v => v.name);
    const own = me?.rating === i + 1;
    return `<span class="jcount jc${i + 1}${own ? ' jmine' : ''}" aria-label="${esc([labels[i+1], n, ...names].join(' '))}">${own ? icon('check') : ''}${labels[i+1]} <b>${n}</b></span>`;
  }).join('');
}
/** The tally as a labelled bar (Bronnen, U56): Goed, Matig and Weg ermee side by side, each its share. */
function tallyBar(t: JudgeTake) {
  const n = [t.good, t.ok, t.bad], sum = n[0] + n[1] + n[2];
  return `<span class="jbar" role="img" aria-label="${esc(n.map((x, i) => labels[i + 1] + ' ' + x).join(', '))}">${
    n.map((x, i) => x ? `<i class="jb${i + 1}" style="flex:${x}"></i>` : '').join('')}</span>`;
}
export function ratingLine(t?: JudgeTake, bar = false) {
  if (!t) return '';
  const voters = t.votes.filter(v => v.rating);
  const names = voters.map(v => v.name + ' · ' + labels[v.rating]).join(', ');
  const notes = t.votes.filter(v => v.note).map(v => `<span class="jexcerpt"><b>${esc(v.name)}</b> ${esc(v.note)}</span>`).join('');
  return `<span class="jline${bar ? ' jbarline' : ''}"><button class="sm" data-judge-key="${esc(t.key)}" data-tip="${esc(names || uiText('uiShell.geefJeOordeelOfSchrijf'))}">
    ${voters.length ? (bar ? tallyBar(t) : '') + counts(t) : icon('check') + ' Beoordelen'}
    ${avatarStack(voters.map(v => ({ id: v.member, name: v.name })), 18)}
  </button>${notes}</span>`;
}

export function revealButton(hidden: number, show: boolean) {
  return hidden ? `<button class="sm jshow" data-jshow aria-expanded="${show}" aria-description="${uiAttribute('uiShell.meerDanDeHelftVan')}">${show ? uiText('uiShell.verbergWatDeBandWegdeed') : `${uiText('uiShell.toon')} ` + hidden + ' verborgen'}</button>` : '';
}
function detail(t: JudgeTake) {
  const same = takes.filter(x => x.song === t.song && x.day === t.day);
  return date(t) + (same.length > 1 ? ' · take ' + (same.indexOf(t) + 1) : '');
}
export function suggestions(song: number, night?: string) {
  if (!may('beheer')) return '';
  const ref = takes.find(t => t.song === song && t.reference);
  return takes.filter(t => t.song === song && t.suggest && (!night || t.night === night)).map(t => {
    const reason = ref && t.good > ref.good ? uiText('judge.betterThanReference') : t.proposals >= 2 ? tn('judge.proposedBy', t.proposals) : uiText('judge.scoresWell');
    return `<div class="jsuggest">${icon('flag')}<span>${uiText('uiShell.deTakeVan')} ${detail(t)} ${reason}.</span><button class="sm" data-jswitch="${esc(t.key)}">${ref ? uiText('judge.switch') : uiText('uiShell.maakReferentie')}</button></div>`;
  }).join('');
}
async function setReference(key: string) {
  const t = takes.find(x => x.key === key);
  if (!t) return false;
  const r = await api('PUT', '/api/recordings/refs', { song: t.song, recording: t.recording, chapter: t.chapter });
  if (!r.ok) return false;
  await loadJudge(true);
  window.dispatchEvent(new Event('judgeref'));
  return true;
}

export function initJudge(audio: typeof fetchAudio) {
  fetchAudio = audio;
  on('me', () => {
    if (identity !== owner() || !full()) {
      replace();
      dialog?.close();
      changed();
    }
  });
  document.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-judge-night],[data-judge-key],[data-jswitch]');
    if (!b || dialog?.contains(b)) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.dataset.jswitch) {
      b.setAttribute('disabled', '');
      void setReference(b.dataset.jswitch).then(ok => {
        b.removeAttribute('disabled');
        toast(ok ? uiText('uiShell.referentieGewijzigd') : uiText('uiShell.wisselenIsNietGelukt'));
      });
    } else void openJudge(b.dataset.judgeNight, b.dataset.judgeKey);
  }, true);
}

function grouped(night: string, key: string) {
  const groups = new Map<number, JudgeTake[]>();
  for (const t of takes) {
    if (night ? t.night !== night : t.key !== key) continue;
    if (!groups.has(t.song)) groups.set(t.song, []);
    groups.get(t.song)!.push(t);
  }
  return [...groups.values()].flat();
}
function members(t: JudgeTake) {
  return t.votes.filter(v => v.rating || v.note || v.propose).map(v => `<div class="jmember">
    ${avatar({ id: v.member, name: v.name }, 24)}<span><b>${esc(v.name)}</b> · ${labels[v.rating]}${v.propose ? ' · voorgesteld' : ''}${v.note ? `<br>${esc(v.note)}` : ''}</span></div>`).join('');
}


export async function openJudge(night = '', single = '') {
  if (dialog || !app.me || !full()) return;
  await loadJudge();
  let rows = grouped(night, single);
  if (!rows.length) { toast(uiText('uiShell.geenTakesBeschikbaarOmTe')); return }
  if (dialog) return;
  const d = document.createElement('dialog');
  dialog = d;
  d.id = 'judge';
  d.setAttribute('aria-labelledby', 'jtitle');
  d.innerHTML = `<header><strong id="jtitle">${uiText('uiShell.takesBeoordelen')}</strong><button class="sm" data-jclose aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
    <div class="jbody"></div><div class="jstatus small" role="status" tabindex="-1"></div><footer></footer>`;
  document.body.append(d);
  const body = d.querySelector<HTMLElement>('.jbody')!, status = d.querySelector<HTMLElement>('.jstatus')!;
  const button = (sel: string) => d.querySelector<HTMLButtonElement>(sel);
  const note = () => d.querySelector<HTMLTextAreaElement>('[data-jnote]');
  let current = rows.find(t => t.key === progress[night]) ?? rows[0];
  let summary = false, saving = false, blocked = false, audio: JudgeTake | undefined, load = 0;
  let previous: JudgeTake | undefined;
  let base = mine(current);
  const reference = () => takes.find(t => t.song === current.song && t.reference);
  const at = () => rows.findIndex(t => t.key === current.key);
  const same = () => rows.filter(t => t.song === current.song);
  const dirty = () => !!note() && note()!.value !== (base?.note ?? '');
  let pending = Promise.resolve();
  function remember() {
    if (!night) return;
    const key = current.key, user = owner();
    pending = pending.then(async () => {
      if (!user || owner() !== user) return;
      const r = await api('PUT', url + '/progress', { night, key }, true);
      if (!r.ok && d.open) status.textContent = uiText('uiShell.jePlekKonNietWorden');
    });
  }
  function stop() {
    ++load;
    if (audio && P.playing()?.id === audio.recording) P.pause();
    audio = undefined;
  }
  function syncPlay() {
    for (const side of ['a','b']) {
      const t = side === 'a' ? current : reference();
      const b = button(`[data-jplay="${side}"]`);
      if (!b || !t) continue;
      const here = audio?.key === t.key && P.playing()?.id === t.recording;
      const playing = here && P.isPlaying();
      if (String(playing) !== b.getAttribute('aria-pressed')) {
        b.setAttribute('aria-pressed', String(playing));
        b.querySelector('i')!.innerHTML = icon(playing ? 'pause' : 'play');
      }
      b.querySelector('small')!.textContent = (side === 'b' ? date(t) + ' · ' : '') + (here ? clock(Math.max(0, P.pos() - t.start)) + ' / ' : '') + clock(t.end - t.start);
    }
    const slider = d.querySelector<HTMLInputElement>('[data-jseek]');
    if (slider) {
      slider.disabled = !audio;
      slider.value = audio ? String(Math.max(0, P.pos() - audio.start)) : '0';
      slider.max = String((audio ?? current).end - (audio ?? current).start);
    }
  }
  async function play(t: JudgeTake) {
    const seq = ++load;
    if (audio?.key === t.key && P.playing()?.id === t.recording && P.pos() < t.end - .1) {
      P.toggle(); syncPlay(); return;
    }
    const r = await fetchAudio(t.recording);
    if (!d.open || seq !== load || !takes.some(x => x.key === t.key && x.recording === t.recording)) return;
    if (!r) { status.textContent = uiText('uiShell.afspelenLuktNuNiet'); return }
    const offset = audio && P.playing()?.id === audio.recording && P.pos() < audio.end - .1 ? Math.max(0, P.pos() - audio.start) : 0;
    audio = t;
    P.loadRec(r);
    P.setLoop(null);
    P.seek(Math.max(t.start, Math.min(t.start + offset, t.end - .25)));
    P.setUntil(t.end);
    P.play();
    syncPlay();
  }
  function listen(t: JudgeTake, side: string, label: string) {
    return `<button data-jplay="${side}" data-tip="${uiAttribute('uiShell.wisselOpDezelfdePlekIn')}"><i></i><span>${label}<small></small></span></button>`;
  }
  function draw() {
    const t = current, ref = reference(), runs = same();
    base = mine(t);
    blocked = false;
    const songs = [...new Set(rows.map(r => r.song))];
    const done = rows.filter(r => mine(r)?.rating).length;
    const heading = `<div class="jcontext small">${night ? date(t) + ' · ' : ''}${done} ${uiText('uiBeheer.van')} ${rows.length} beoordeeld</div>`;
    body.innerHTML = heading + (summary
      ? `<h2>${uiText('ik.tabOverzicht')}</h2>${songs.map(song => `<h3>${esc(rows.find(x => x.song === song)!.title)}</h3>
        ${rows.filter(x => x.song === song).map((x,i) => `<button class="jresult" data-jtake="${esc(x.key)}"><b>${uiText('context.take')} ${i+1} ${x.reference ? icon('flag') : ''}</b>${counts(x)}</button>`).join('')}
        ${suggestions(song, night)}`).join('')}`
      : `<h2>${esc(t.title)}</h2>
      ${runs.length > 1 ? `<div class="jruns">${runs.map((x, i) => `<button data-jtake="${esc(x.key)}" aria-pressed="${x.key === t.key}">
        <b>${uiText('context.take')} ${i+1} ${x.reference ? icon('flag') : ''}</b>
        <small>${clock(x.end-x.start)} · ${esc(x.uploaded_by)}</small>
        <span>${mine(x)?.rating ? labels[mine(x)!.rating] : uiText('uiShell.nogBeoordelen')}</span></button>`).join('')}</div>` : ''}
      <div class="jlisten">${listen(t, 'a', t.reference ? uiText('learn.reference') : 'A · ' + (runs.length > 1 ? `${uiText('context.take')} ` + (runs.indexOf(t)+1) : detail(t)))}
        ${ref && ref.key !== t.key ? listen(ref, 'b', 'B · Referentie') : ''}</div>
      <input data-jseek aria-label="${uiAttribute('uiShell.positieInDeTake')}" type="range" min="0" step=".1">
      <div class="jrates">${labels.slice(1).map((l,i) => `<button data-jrate="${i+1}" aria-keyshortcuts="${i+1}" aria-pressed="${base?.rating === i+1}"><kbd>${i+1}</kbd>${l} <b>${[t.good,t.ok,t.bad][i]}</b></button>`).join('')}</div>
      <label class="jlabel" for="jtext">${uiText('uiShell.notitieVoorDeBand')} <kbd>N</kbd></label>
      <textarea data-jnote id="jtext" maxlength="280" rows="2" placeholder="${uiAttribute('uiShell.bijvoorbeeldTempoInDeBrug')}"></textarea>
      <div class="jtools">${t.reference ? `<span>${icon('flag')} ${uiText('uiShell.referentieVanDeBand')}</span>` : `<button class="sm" data-jpropose aria-pressed="${!!base?.propose}" aria-keyshortcuts="R">${icon('flag')} ${base?.propose ? uiText('uiShell.voorstelIntrekken') : uiText('uiShell.referentieVoorstellen')}${t.proposals ? ' (' + t.proposals + ')' : ''} <kbd>R</kbd></button>`}
        <button class="sm" data-jpost disabled>${uiText('firstday.save')}</button></div>
      ${members(t)}`);
    if (note()) note()!.value = base?.note ?? '';
    d.querySelector('footer')!.innerHTML = summary
      ? `<button data-jback>${uiText('venue.back')}</button><button class="pri" data-jclose>${uiText('firstcard.close')}</button>`
      : night ? `<button data-jprev ${at() === 0 ? 'disabled' : ''}>${icon('left')} ${uiText('firstmovie.prev')}</button><button class="sm" data-jsummary>${uiText('ik.tabOverzicht')}</button><button class="pri" data-jnext>${at() === rows.length-1 ? labelText('runband.finish') : uiText('firstmovie.next')} ${icon('right')}</button>`
      : `<button class="pri" data-jclose>${labelText('runband.finish')}</button>`;
    syncPlay();
  }
  function refresh() {
    if (!d.open) return;
    const updated = grouped(night, single);
    const t = updated.find(t => t.key === current.key);
    if (!t) { d.close(); return }
    if (audio && !takes.some(x => x.key === audio!.key && x.recording === audio!.recording)) stop();
    rows = updated;
    current = t;
    // Keep an unfinished note and its original base revision across live updates.
    if (!dirty() && !saving && !blocked && document.activeElement !== note()) draw();
  }
  async function save(change: Partial<Vote> = {}) {
    const rating = base?.rating || 0, propose = !!base?.propose, rev = base?.rev || 0;
    const text = note()?.value ?? '';
    saving = true;
    body.inert = true;
    status.textContent = uiText('setlist.saving');
    const result = await api<Review>('PUT', url, { key: current.key, rating, propose, note: text, rev, ...change });
    body.inert = false;
    saving = false;
    if (!d.open) return false;
    if (!result.ok) {
      if (result.status === 409) {
        await loadJudge(true);
        if (!d.open) return false;
        base = mine(current);
        status.textContent = `${uiText('uiShell.eldersGewijzigdControleerJeNotitie')} ` + (base?.note || uiText('uiShell.geenNotitie'));
      } else status.textContent = uiText('uiShell.nietOpgeslagenControleerJeVerbinding');
      blocked = true;
      status.insertAdjacentHTML('beforeend', ` <button class="sm" data-jdiscard>${uiText('uiShell.wijzigingVerwerpen')}</button>`);
      return false;
    }
    replace(result.j);
    changed();
    if (d.open) { draw(); status.textContent = uiText('uiShell.opgeslagen') }
    return true;
  }
  async function act(b: HTMLButtonElement) {
    if (saving || b.disabled) return;
    const x = b.dataset;
    if ('jdiscard' in x) { status.textContent = ''; draw(); return }
    // Never implicitly retry a conflicting save on Esc, Next or Close.
    if (blocked && !('jpost' in x || x.jrate || 'jpropose' in x)) {
      if (!dirty() && 'jclose' in x) d.close();
      else status.focus();
      return;
    }
    status.textContent = '';
    if (x.jplay) { const t = x.jplay === 'a' ? current : reference(); if (t) void play(t); return }
    if (x.jrate) { await save({ rating: base?.rating === +x.jrate ? 0 : +x.jrate }); return }
    if ('jpropose' in x) { await save({ propose: !base?.propose }); return }
    if ('jpost' in x) { await save(); return }
    if (dirty() && !await save()) return;
    if ('jclose' in x) { d.close(); return }
    if (x.jswitch || 'jundo' in x) {
      const key = x.jswitch || previous?.key;
      const was = takes.find(r => r.song === takes.find(t => t.key === key)?.song && r.reference);
      if (!key || !await setReference(key)) { status.textContent = uiText('uiShell.wisselenLuktNuNiet'); return }
      previous = x.jswitch ? was : undefined;
      status.innerHTML = uiText('uiShell.referentieGewijzigd') + (previous ? ` <button class="sm" data-jundo>${uiText('uiAgenda.ongedaanMaken')}</button>` : '');
      return;
    }
    stop();
    const next = x.jtake ? rows.find(r => r.key === x.jtake) : rows[at() + ('jprev' in x ? -1 : 1)];
    summary = 'jsummary' in x || ('jnext' in x && !next);
    if (!summary && !('jback' in x) && next) { current = next; remember() }
    draw();
    body.scrollTop = 0;
    button('[data-jclose]')?.focus({ preventScroll: true });
  }
  d.onclick = e => { const b = (e.target as Element).closest('button'); if (b) void act(b) };
  d.oninput = e => {
    const el = e.target as HTMLInputElement;
    if (el === note()) button('[data-jpost]')!.disabled = !dirty();
    if (el.hasAttribute('data-jseek') && audio) P.seek(audio.start + Number(el.value));
  };
  d.oncancel = e => { e.preventDefault(); button('[data-jclose]')!.click() };
  function keys(e: KeyboardEvent) {
    if (!d.open || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); button('[data-jclose]')!.click(); return }
    if (e.target === note() || e.target instanceof HTMLInputElement || summary) return;
    const key = e.key.toLowerCase();
    const sel = ({ n: '[data-jnote]', r: '[data-jpropose]', arrowleft: '[data-jprev]', arrowright: '[data-jnext]' } as Record<string,string>)[key] ||
      (/^[123]$/.test(key) ? `[data-jrate="${key}"]` : '');
    if (!sel) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat || saving) return;
    if (key === 'n') note()?.focus(); else button(sel)?.click();
  }
  window.addEventListener('keydown', keys, true);
  window.addEventListener('judgechange', refresh);
  const timer = window.setInterval(syncPlay, 250);
  d.onclose = () => {
    stop();
    clearInterval(timer);
    window.removeEventListener('keydown', keys, true);
    window.removeEventListener('judgechange', refresh);
    d.remove(); dialog = null;
  };
  draw(); d.showModal(); remember();
}


export const JUDGE_CSS = `
.jline,.jline button.sm,.jcount,.jsuggest,.jmember,.jtools,.jresult{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
.jline{grid-column:2/-1;gap:4px 10px;font-size:12px;color:var(--mut);padding:0 0 4px;line-height:1.35}
.jline button.sm{max-width:100%;padding:4px 6px;font-size:12px;background:transparent;color:inherit;white-space:normal;gap:5px;border:1px solid var(--line);border-radius:8px;justify-content:flex-start}
.jline button.sm:hover,.jline button.sm:focus-visible{color:var(--ink);border-color:var(--acc)}
.jline .avs{display:none}.jline button:focus-visible .avs{display:inline-flex}@media not all and (hover:none) and (pointer:coarse){.jline button:hover .avs{display:inline-flex}}
.jbarline button.sm{flex:1 1 100%;display:flex;flex-wrap:wrap;column-gap:10px;row-gap:4px;align-items:center}
.jbar{flex:1 0 100%;display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--line);gap:2px}
.jbar i{display:block;min-width:4px}.jb1{background:#2f9e44}.jb2{background:#d9a400}.jb3{background:#c92a2a}
.jbarline .jcount::before{content:"";width:8px;height:8px;border-radius:2px;margin-right:2px}
.jbarline .jc1::before{background:#2f9e44}.jbarline .jc2::before{background:#d9a400}.jbarline .jc3::before{background:#c92a2a}
.jbarline .avs{display:inline-flex;margin-left:auto}
.jcount{gap:3px;white-space:nowrap;flex-wrap:nowrap;font-size:12px}.jcount b{font-variant-numeric:tabular-nums;color:var(--ink)}
.jmine{color:var(--accent-text);font-weight:bold}.jmine svg{width:13px;height:13px}
.jexcerpt{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jsuggest{border:1px solid var(--line);background:var(--card);border-radius:10px;padding:10px 12px;gap:8px;margin:10px 0;font-size:14px}
.jsuggest>span{flex:1 1 11em}.jsuggest>svg{color:var(--acc)}.jshow{margin:6px 0}
#judge{box-sizing:border-box;color:var(--ink);background:var(--bg);border-radius:18px;border:1px solid var(--line);padding:0;margin:auto;box-shadow:0 22px 100px #0004;overflow:hidden;
 width:min(660px,calc(100vw - var(--safe-l) - var(--safe-r) - 24px));max-width:none;max-height:calc(100dvh - var(--safe-y) - var(--safe-end) - 24px);--jg:22px}
#judge[open]{display:flex;flex-direction:column}#judge::backdrop{background:#11182780}
#judge header,#judge footer,.jtools{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0}
#judge header,#judge footer{padding:10px var(--jg)}#judge header{border-bottom:1px solid var(--line)}#judge footer{border-top:1px solid var(--line)}
#judge button{display:inline-flex;align-items:center;gap:6px;justify-content:center;min-height:40px}#judge [data-jclose]{min-width:40px}#judge footer button:only-child{margin-left:auto}
#judge .jbody{padding:var(--jg);overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
#judge h2{margin:4px 0 16px;font-size:clamp(22px,5vw,28px);line-height:1.1}#judge h3{margin:15px 0 8px}
.jcontext,#judge small,.jstatus,.jlabel{color:var(--mut)}.jstatus:not(:empty){padding:6px var(--jg);max-height:18dvh;overflow:auto;overflow-wrap:anywhere}
#judge small{display:block;font-weight:400}.jruns,.jrates,.jlisten{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0}
#judge button[aria-pressed=true]{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 10%,var(--bg));box-shadow:inset 0 0 0 1px var(--acc);color:var(--ink)}
#judge .jruns button{display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0;white-space:normal;text-align:left;padding:10px}
.jruns span{font-size:12px}.jruns svg{height:14px}
.jlisten{grid-template-columns:repeat(auto-fit,minmax(42%,1fr));margin-bottom:3px}
#judge .jlisten button{min-height:64px;gap:10px;text-align:left;white-space:normal}
.jlisten i{display:flex}.jlisten button>span{min-width:0}.jlisten button i svg{width:20px;height:20px}.jlisten small{font-variant-numeric:tabular-nums;margin-top:3px}
#judge [data-jseek]{width:100%;padding:0;accent-color:var(--acc);margin:0;min-height:26px}
#judge .jrates button{min-height:52px;gap:6px}#judge kbd{font-size:11px;padding:2px 4px;border:1px solid var(--line);border-radius:4px;color:var(--mut)}
.jlabel{display:block;font-size:14px;margin:16px 0 6px}#judge textarea{box-sizing:border-box;width:100%;resize:vertical;font-size:16px}
.jtools{margin-top:6px}.jmember{gap:9px;flex-wrap:nowrap;align-items:flex-start;font-size:14px;margin-top:12px;line-height:1.5}.jmember>span:last-child{min-width:0}
#judge .jresult{width:100%;justify-content:space-between;margin:6px 0;white-space:normal}
@media(max-width:560px){
 #judge{--jg:12px}#judge kbd{display:none}
 #judge header,#judge footer{padding:8px 10px;gap:4px}#judge footer button{padding:7px;min-height:44px;font-size:14px}
 #judge .jruns{gap:5px}#judge .jruns button{font-size:14px;padding:8px 6px}
 #judge .jruns small,#judge .jruns span{font-size:11px}
 #judge .jlisten button{font-size:14px;padding:6px;gap:6px}
 #judge .jrates{gap:5px;grid-template-columns:1fr 1fr 1.3fr}
 #judge .jrates button{font-size:14px;padding:6px;gap:4px;white-space:normal}
 #judge .jtools button{padding:6px 8px;min-height:44px}#judge .jresult{gap:4px;font-size:13px}
 .jline button.sm{min-height:36px}
}
`;
