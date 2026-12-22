import { t as uiText, locale, uiAttribute, uiTable } from './i18n.ts';
// A sound check is private and disposable. Only the explicit Start action
// transfers a live stream to the recorder. No draft or upload is made here.
import { icon } from './icons.ts';
import { attachMeter, type Level } from './micmeter.ts';

const css = `
dialog.dlg.micCheck{width:min(490px,calc(var(--safe-w) - 24px));overflow-wrap:anywhere}
.micCheck header,.micCheck footer{display:flex;align-items:center;justify-content:space-between;gap:8px;position:sticky;z-index:1;background:var(--bg);padding:10px 16px}
.micCheck header{top:0;border-bottom:1px solid var(--line)}
.micCheck footer{bottom:0;border-top:1px solid var(--line)}
.micCheck footer .pri{flex:1}
.micCheck button,.micCheck select{min-height:44px}
.micCheck button{display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:normal}
.micCheck select{width:100%;font-size:16px;text-overflow:ellipsis}
.micControls,.micSample{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.micControls{padding:14px 16px}
.micControls label{font-weight:650}
.micControls audio{width:100%;height:44px}
.micSample{border-top:1px solid var(--line);padding-top:12px}
.micSample .row button{flex:1}
.micMeter{display:grid;gap:7px;min-width:0;font-variant-numeric:tabular-nums}
.micLane{display:grid;align-items:center;grid-template-columns:16px minmax(0,1fr) 64px;gap:6px;font-size:13px;font-weight:600}
.micLane>span:last-child{text-align:right}
.micBar{background:var(--line);height:15px;position:relative;overflow:hidden;border-radius:4px}
.micBar i{position:absolute;inset:0;background:linear-gradient(90deg,#278d47 0 70%,#d19e0a 70% 90%,#ce372b 90%);clip-path:inset(0 100% 0 0)}
.micBar b{position:absolute;top:0;bottom:0;width:2px;background:var(--ink);left:0}
.micWarning,.micMeter .micClip{color:var(--accent-text);font-weight:650}
@media(max-width:700px){dialog.dlg.micCheck{width:var(--safe-w)}}
@media(max-height:460px){.micCheck footer{position:static}}
`;

function ensureStyle() {
  if (!document.getElementById('micStyle')) document.head.append(Object.assign(document.createElement('style'), {id:'micStyle',textContent:css}));
}

export function meterHtml(live = false) {
  ensureStyle();
  const lane = (first:boolean) => `<div class="micLane" ${first?'':'hidden'}>
    <span>${first?'M':'R'}</span><div class="micBar" aria-hidden="true"><i ${first&&live?'id="rRecLvl"':''}></i><b ${first&&live?'id="rRecPk"':''}></b></div><span>– dB</span></div>`;
  return `<div class="micMeter" role="group" aria-label="${uiAttribute('uiOpnames.microfoonniveauEnPiekInDBFS')}">
    ${lane(true)}${lane(false)}
    <div class="small micSignal" ${live?'':'id="micSignal"'}>${uiText('uiOpnames.speelEvenOmHetNiveau')}</div>
    <div class="small micClip" ${live?'':'id="micClip"'} role="alert" hidden>${uiText('uiOpnames.kansOpVervormingZetDe')}</div></div>`;
}

export function watchMeter(root: HTMLElement | (() => HTMLElement | null), source: MediaStreamAudioSourceNode, channels?: number) {
  function lane(el: HTMLElement, value: Level) {
    el.querySelector('i')!.style.clipPath = `inset(0 ${100 - value.level * 100}% 0 0)`;
    el.querySelector('b')!.style.left = `calc(${value.peak * 100}% - 2px)`;
    const label = value.db < -60 ? '– dB' : value.db+' dB';
    if (el.lastElementChild!.textContent !== label) el.lastElementChild!.textContent = label;
  }
  return attachMeter(source, channels, ({left,right,signal,clipped}) => {
    const parent = typeof root === 'function' ? root() : root;
    const box = parent?.matches('.micMeter') ? parent : parent?.querySelector('.micMeter');
    if (!box) return;
    const [a,b] = box.querySelectorAll<HTMLElement>('.micLane');
    const side = right ? 'L' : channels === 1 ? 'M' : '–';
    if (a.firstElementChild!.textContent !== side) a.firstElementChild!.textContent = side;
    lane(a,left);
    b.hidden = !right;
    if (right) lane(b,right);
    const msg = {
      quiet:clipped?uiText('uiOpnames.deLaatstePiekWasTe'):uiText('uiOpnames.nuGeenDuidelijkSignaal'),
      mono: channels === 1 ? 'Mono.' : uiText('musicMsg.oneSignal'),
      single:uiText('uiOpnames.signaalAanEenKantControleer'),
      same:uiText('musicMsg.sameSignal'),
      different:uiText('musicMsg.differentSignal'),
    }[signal];
    const hint = box.querySelector('.micSignal')!;
    if (hint.textContent !== msg) hint.textContent = msg;
    box.querySelector<HTMLElement>('.micClip')!.hidden = !clipped;
  });
}

// Never infer channel count or input rate from the requested constraints or
// the AudioContext, which may resample the microphone.
export function inputSummary(track: MediaStreamTrack) {
  const {channelCount:n, sampleRate:rate} = track.getSettings?.() ?? {};
  return [track.label || 'Onbekende ingang', n ? n === 1 ? '1 kanaal' : n+' kanalen' : 'Kanalen onbekend',
    rate ? (rate / 1000).toLocaleString('nl-NL')+' kHz' : 'Frequentie onbekend'].join(' · ');
}

async function checkSpace(el: HTMLElement) {
  const store = navigator.storage;
  const [size, persistent] = await Promise.all([
    store?.estimate?.().catch(() => undefined),
    store?.persist?.().catch(() => false),
  ]);
  const free = size?.quota != null && size.usage != null ? Math.max(0, size.quota - size.usage) : null;
  const small = free != null && free < 300e6;
  el.classList.toggle('micWarning',small);
  const amount = free == null ? uiText('uiBeheer.vrijeRuimteOnbekend') : uiText('musicMsg.free',{size:free >= 1e9
    ? (free/1e9).toLocaleString(locale(),{maximumFractionDigits:1})+' GB' : Math.floor(free/1e6)+' MB'});
  el.textContent = [amount, small ? uiText('uiOpnames.weinigRuimteMaakEerstRuimte') : '',
    persistent ? '' : uiText('uiOpnames.langdurigeOpslagIsNietGegarandeerd')].filter(Boolean).join(' ');
}

const errors:Record<string,string> = uiTable(() => ({
  NotAllowedError:uiText('uiOpnames.geenToegangStaDeMicrofoon'),
  NotFoundError:uiText('uiOpnames.geenMicrofoonGevondenSluitEen'),
  OverconstrainedError:uiText('uiOpnames.deGekozenIngangIsNiet'),
  NotReadableError:uiText('uiOpnames.deMicrofoonIsBezetOf'),
}));

let cancel: (() => void) | undefined;
export function closeMicCheck() { cancel?.() }

export function chooseInput(): Promise<MediaStream|null> {
  closeMicCheck();
  const back = document.activeElement as HTMLElement | null;
  const d = document.createElement('dialog');
  d.className = 'dlg micCheck'; d.id = 'micCheck';
  d.setAttribute('aria-labelledby','micTitle');
  d.innerHTML = `<header><h2 id="micTitle">${icon('mic')} ${uiText('uiOpnames.geluidscheck')}</h2>
    <button id="micClose" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
    <div class="micControls">
      <label for="micInput">${uiText('live.mic')}</label>
      <select id="micInput" disabled><option value="">${uiText('uiOpnames.standaardingang')}</option></select>
      <p class="small" id="micSettings" role="status">${uiText('uiOpnames.stereoAangevraagd')}</p>
      <p class="small micWarning" id="micError" role="alert" hidden></p>
      <button id="micRefresh" hidden>${uiText('uiOpnames.opnieuwVerbinden')}</button>
      <div id="micMeters" hidden>${meterHtml()}</div>
      <div class="micSample">
        <p class="small" id="micHint">${uiText('uiOpnames.neemEenProefOpEn')}</p>
        <audio id="micPreview" aria-label="${uiAttribute('uiOpnames.proefopnameBeluisteren')}" controls hidden></audio>
        <div class="row"><button id="micTest" aria-describedby="micHint" disabled>${uiText('uiOpnames.proefOpnemen10S')}</button>
          <button id="micDiscard" hidden>${uiText('uiOpnames.proefWissen')}</button></div>
      </div>
      <p class="small">${uiText('uiOpnames.jeBrowserBewaartJeOpname')}</p>
      <p id="micStorage" class="small" role="status">${uiText('uiOpnames.opslagruimteControleren')}</p>
    </div>
    <footer><button id="micCancel">${uiText('firstsub.cancel')}</button><button id="micStart" class="pri" disabled>${icon('rec')} ${uiText('uiOpnames.startOpname')}</button></footer>`;
  const get = <T extends HTMLElement = HTMLElement>(id:string) => d.querySelector<T>('#mic'+id)!;
  const select = get<HTMLSelectElement>('Input'), settings = get('Settings'), warn = get('Error');
  const start = get<HTMLButtonElement>(uiText('learn.begin')), test = get<HTMLButtonElement>('Test');
  const audio = get<HTMLAudioElement>('Preview'), discard = get('Discard'), meters = get('Meters');
  let stream: MediaStream | undefined, ctx: AudioContext | undefined, unwatch: (()=>void) | undefined;
  let recorder: MediaRecorder | undefined, timer = 0, url = '';
  let done = false, checked = false, opening = false, generation = 0, enumerating = 0;
  let receivedPermission = false, timeout = 0;
  const devices = navigator.mediaDevices;
  const active = () => stream?.getAudioTracks()[0];
  const muted = () => !active() || active()!.muted || active()!.readyState !== 'live';
  const notice = (message = '') => { warn.textContent = message; warn.hidden = !message };
  function controls() {
    start.disabled = !checked || muted() || !!recorder;
    test.disabled = !recorder && muted();
    select.disabled = opening || !!recorder || select.options.length < 2;
    get('Refresh').hidden = opening || !!stream;
  }
  function forgetSample() {
    const r = recorder;
    recorder = undefined;
    clearInterval(timer);
    if (r && r.state !== 'inactive') r.stop();
    if (url) {
      audio.pause(); audio.removeAttribute('src'); audio.load();
      URL.revokeObjectURL(url); url = '';
    }
    audio.hidden = discard.hidden = true;
    test.textContent = uiText('uiOpnames.proefOpnemen10S');
    controls();
  }
  function endSample() {
    clearInterval(timer);
    if (recorder?.state === 'recording') recorder.stop();
  }
  test.onclick = () => {
    if (recorder) { endSample(); return }
    if (!stream || muted()) return;
    forgetSample(); notice();
    try {
      const r = new MediaRecorder(stream);
      const data: Blob[] = [];
      r.ondataavailable = e => { if (recorder === r && e.data.size) data.push(e.data) };
      r.onerror = () => {
        if (recorder === r) { forgetSample(); notice(uiText('uiOpnames.deProefopnameIsMisluktProbeer')) }
      };
      r.onstop = () => {
        if (recorder !== r) return;
        forgetSample();
        if (!data.length) { notice(uiText('uiOpnames.geenGeluidVastgelegdProbeerOpnieuw')); return }
        url = URL.createObjectURL(new Blob(data,{type:r.mimeType || data[0].type}));
        audio.src = url;
        audio.hidden = discard.hidden = false;
        test.textContent = uiText('uiOpnames.opnieuwOpnemen');
      };
      r.start(); recorder = r;
      controls();
      const until = performance.now()+10000;
      const tick = () => {
        const left = Math.ceil((until-performance.now())/1000);
        if (left<=0) endSample(); else test.textContent = 'Proef stoppen · '+left+' s';
      };
      tick(); timer = window.setInterval(tick,200);
    } catch { forgetSample(); notice(uiText('uiOpnames.geenProefopnameMogelijkMetDeze')) }
  };
  discard.onclick = forgetSample;

  function release(keep = false) {
    forgetSample();
    const track = active();
    if (track) track.onmute = track.onunmute = track.onended = null;
    unwatch?.(); unwatch = undefined;
    if (!keep) stream?.getTracks().forEach(t => t.stop());
    stream = undefined;
    meters.hidden = true;
  }
  function lost() {
    generation++;
    release();
    settings.textContent = uiText('uiOpnames.geenActieveMicrofoon');
    notice(uiText('uiOpnames.verbindingMetDeMicrofoonVerbroken'));
    controls();
  }
  async function refresh() {
    if (!receivedPermission || done || opening) return;
    const last = ++enumerating;
    const track = active();
    const list = await devices.enumerateDevices?.().catch(()=>undefined);
    if (last !== enumerating || done || track !== active() || opening) return;
    const id = track?.getSettings?.().deviceId;
    const inputs = list?.filter(i=>i.kind==='audioinput' && i.deviceId) ?? [];
    const wasListed = !!id && [...select.options].some(o=>o.value===id);
    if (track && (track.readyState === 'ended' || (list && wasListed && !inputs.some(i=>i.deviceId===id)))) lost();
    select.replaceChildren();
    if (!active() || !inputs.some(i=>i.deviceId===id)) select.add(new Option(active()?.label || 'Standaardingang',''));
    inputs.forEach((i,n)=>select.add(new Option(i.label || `${uiText('live.mic')} `+(n+1),i.deviceId)));
    if (active() && id && inputs.some(i=>i.deviceId===id)) select.value = id;
    controls();
  }
  async function connect(deviceId = '') {
    if (done || opening) return;
    const token = ++generation;
    release(); notice();
    opening = true; controls();
    settings.textContent = 'Microfoon aanzetten…';
    try {
      const next = await devices.getUserMedia({ audio:{ echoCancellation:false, noiseSuppression:false,
        autoGainControl:false, channelCount:2, ...(deviceId ? { deviceId:{ exact:deviceId } } : {}) } });
      if (done || token !== generation) { next.getTracks().forEach(t=>t.stop()); return }
      stream = next; receivedPermission = true;
      const track = active();
      if (!track || track.readyState !== 'live') { lost(); return }
      const invalid = () => done || active() !== track;
      const show = () => {
        if (invalid()) return;
        const id = track.getSettings?.().deviceId;
        notice(track.muted ? uiText('uiOpnames.microfoonTijdelijkStilWachtTot')
          : deviceId && id && id !== deviceId ? uiText('uiOpnames.deBrowserGebruiktEenAndere') : '');
        controls();
      };
      track.onended = () => { if (!invalid()) { lost(); void refresh() } };
      track.onmute = track.onunmute = show;
      settings.textContent = 'Stereo aangevraagd. Ontvangen via '+inputSummary(track);
      meters.hidden = false;
      if (ctx) {
        void ctx.resume().catch(()=>{});
        unwatch = watchMeter(meters,ctx.createMediaStreamSource(stream),track.getSettings?.().channelCount);
      } else meters.textContent = uiText('uiOpnames.niveaumeterNietBeschikbaar');
      show();
    } catch (e) {
      if (done || token !== generation) return;
      release();
      settings.textContent = uiText('uiOpnames.geenActieveMicrofoon');
      notice(errors[(e as Error).name] || uiText('uiOpnames.deMicrofoonKonNietStarten'));
    } finally {
      if (!done) { opening = false; controls(); if (stream) void refresh() }
    }
  }
  return new Promise(resolve => {
    function finish(ok = false) {
      if (done) return;
      if (ok && (start.disabled || muted())) { controls(); return }
      done = true; cancel = undefined; clearTimeout(timeout);
      const selected = ok ? stream : null;
      devices.removeEventListener('devicechange',refresh);
      window.removeEventListener('pagehide',closeMicCheck);
      document.removeEventListener('visibilitychange',visibility);
      release(ok);
      void ctx?.close();
      d.close(); d.remove();
      back?.focus({preventScroll:true});
      resolve(selected ?? null);
    }
    function visibility() {
      if (document.hidden) { endSample(); audio.pause() }
      else void refresh();
    }
    cancel = () => finish();
    d.oncancel = cancel;
    d.onclose = cancel;
    get('Cancel').onclick = get('Close').onclick = cancel;
    start.onclick = () => finish(true);
    select.onchange = () => void connect(select.value);
    get('Refresh').onclick = () => void connect(select.value);
    devices.addEventListener('devicechange',refresh);
    window.addEventListener('pagehide',closeMicCheck);
    document.addEventListener('visibilitychange',visibility);
    document.body.append(d);
    d.showModal();
    try { ctx = new AudioContext(); void ctx.resume().catch(()=>{}) } catch { /* microphone can still record */ }
    const space = get('Storage');
    timeout = window.setTimeout(()=>{
      if (!done && !checked) { checked = true; space.textContent = uiText('uiOpnames.vrijeRuimteOnbekendControleerJe'); controls() }
    },2000);
    void checkSpace(space).catch(()=>{space.textContent=uiText('uiBeheer.vrijeRuimteOnbekend')}).finally(()=>{
      clearTimeout(timeout); checked = true; controls();
    });
    void connect();
  });
}
