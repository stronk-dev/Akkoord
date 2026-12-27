// Browser test of browser notifications (DESIGN §10.8, UX Instellingen).
// Lars (De Wolven) finds "Meldingen op dit apparaat" off; switching it on asks
// the browser (permission granted over CDP) and stores this device's push
// subscription (pushManager is stubbed: headless has no push service). Joris
// mentions him: the open tab shows a local notification (Notification and
// showNotification are spied), not for the page he is looking at, and not for
// a kind he switched off. A Stil geworden notice (a bandmate quiet for six
// weeks) stays in the bell and never notifies. Ik → Instellingen → Apparaten lists the device. The admin switches
// push off with the CLI: the setting says "Uitgezet door de beheerder", the
// subscription is gone, local notifications still come.
// usage: node test/e2e/notify.mjs <baseURL> <newWolven> <directWolven> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import { page as newPage, check, finish, sleep, browserSend, sessionSend, listeners } from './cdp.mjs';
const [BASE, NEW_W, DIR_W, BIN, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const SHOTS = process.env.NOTIFY_SHOTS || process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const b64 = b => b.toString('base64url');
// A real P-256 key, so the server accepts the stubbed subscription.
const P256 = b64(createECDH('prime256v1').generateKeys()), AUTH = b64(randomBytes(16));
// Visible and focused (headless tabs are neither), spies on notifications, a stub push manager.
const INIT = `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});Document.prototype.hasFocus=()=>true;
window.__notes=[];const RealN=window.Notification;const rec=(t,o)=>window.__notes.push({title:t,body:o&&o.body,tag:o&&o.tag,path:o&&o.data&&o.data.path,actions:o&&o.actions,answer:o&&o.data&&o.data.answer});
window.Notification=class{constructor(t,o){rec(t,o)}close(){}static get permission(){return RealN?RealN.permission:'default'}static requestPermission(){return RealN.requestPermission()}};
if(window.ServiceWorkerRegistration)ServiceWorkerRegistration.prototype.showNotification=function(t,o){rec(t,o);return Promise.resolve()};
if(window.PushManager){const fake={endpoint:'https://fcm.googleapis.com/fcm/send/e2e-akkoord-notify',options:{applicationServerKey:null},toJSON(){return{endpoint:this.endpoint,keys:{p256dh:'${P256}',auth:'${AUTH}'}}},unsubscribe(){window.__sub=null;return Promise.resolve(true)}};
PushManager.prototype.getSubscription=function(){return Promise.resolve(window.__sub||null)};
PushManager.prototype.subscribe=function(o){fake.options={applicationServerKey:o.applicationServerKey};window.__sub=fake;return Promise.resolve(fake)}}`;
const notes = p => p.ev(`return window.__notes`);

try {
  const L = await newPage(BASE), J = await newPage(BASE);
  await L.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  await L.join(NEW_W, 'Lars');
  await J.join(DIR_W, 'Joris');
  const lars = (await call(L, 'GET', '/api/me')).j.id;
  const convs = (await call(J, 'GET', '/api/convs')).j;
  const algemeen = convs.find(c => c.title === 'Algemeen')?.id;
  const mention = text => call(J, 'POST', `/api/convs/${algemeen}/messages`, { text });

  // ---------- off by default ----------
  await L.size(1280, 1000);
  await L.go('/ik/instellingen');
  check(await L.until(`return !!document.getElementById('ntOn')`), 'Instellingen: a "Meldingen op dit apparaat" section');
  check(await L.ev(`return document.getElementById('ntHead').textContent==='Op dit apparaat'&&document.getElementById('ntHead').closest('[data-group]')?.dataset.group==='hier'`), 'the row says so, in Dit apparaat → Meldingen op dit apparaat (S97 §4)');
  check(await L.ev(`return document.querySelector('[data-row=notify] .srv').textContent==='Uit'`), 'the row says Uit');
  check(await L.ev(`return !document.getElementById('ntOn').checked && document.getElementById('ntGrid')?.dataset.devoff==='1'`), 'off by default; the grid says this device is off');
  // Wat komt waar: one grid, kinds down, channels across, "Zoals standaard" on top, unfolded.
  check(await L.ev(`const g=document.getElementById('ntGrid');const r=g?.closest('[data-row]');return r?.dataset.row==='soorten'&&!r.querySelector('.sred').hidden&&r.closest('[data-group]')?.dataset.group==='meldingen'
    &&g.querySelector('thead').textContent.includes('Dit apparaat')&&g.querySelector('tbody tr').classList.contains('ntdef')&&g.querySelector('.ntdef').textContent.includes('Zoals standaard')
    &&g.querySelectorAll('tbody [data-ntrow]').length===8&&!!g.querySelector('.ntdef .ntstd')&&!!g.querySelector('thead [data-ntgo]')`), 'Wat komt waar: a grid in Meldingen, unfolded, Zoals standaard on top, eight kinds (Mededelingen, K51; Kun je op een datum?, E13), this device off with Aanzetten');
  const note = await L.until(`const t=document.getElementById('ntNote')?.textContent??'';return t.includes('pushdienst')&&t`);
  check(!!note && note.includes('Google, Mozilla of Apple') && note.includes('niet wat'), 'one sentence on the push service: encrypted, sees that, not what', note);
  check((await call(L, 'GET', '/api/push')).j?.subscribed === false, 'nothing subscribed before the switch');
  check(await L.ev(`return Notification.permission`) !== 'granted', 'no permission asked before the tap');

  // ---------- on: permission on the tap, the subscription stored ----------
  await browserSend('Browser.grantPermissions', { origin: BASE, permissions: ['notifications'], browserContextId: L.ctx });
  await L.ev(`const c=document.getElementById('ntOn');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.until(`return document.getElementById('ntOn')?.checked&&!document.getElementById('ntGrid').dataset.devoff`), 'switched on: the device column is live');
  const kinds = await L.ev(`return [...document.querySelectorAll('[data-ntkind]')].map(c=>c.dataset.ntkind+':'+c.checked).join(',')`);
  check(kinds.split(',').sort().join(',') === 'datum:true,events:true,mededeling:true,reminders:false,requests:true,talk:true,volgen:false,wbw:true', 'existing kinds on; reminders and volgen opt-in', kinds);
  const labels = await L.ev(`return document.getElementById('ntGrid').textContent+document.getElementById('ntBox').textContent`);
  check(labels.includes('Berichten aan jou') && labels.includes('Invalverzoeken en beschikbaarheidsvragen') && labels.includes('verplaatst of afgelast') && labels.includes('Geld'), 'labels: mentions and DMs, invaller and availability, changed gigs, Geld', labels);
  check(labels.includes('Nooit: momentkaarten, weekoverzichten of reclame'), 'says what never comes');
  // E23: the own band going live falls under the gig and rehearsal row, on by default.
  check(await L.ev(`return document.querySelector('[data-ntrow=events] .ntk')?.textContent.includes('Ook als je band live gaat')`), 'the events row says it also tells when your band goes live');
  const sub = await L.until(`const r=await fetch('/api/push');const j=await r.json();return j.subscribed&&j`, 8000);
  check(!!sub && sub.kinds.join(',') === 'talk,mededeling,requests,events,datum,wbw', 'the subscription is stored with its kinds', sub);
  check(JSON.parse(await L.ev(`return localStorage.getItem('akkoord.notify')`) ?? '{}').on === true, 'the choice is kept on this device');
  check(await L.until(`return /^Aan · 6 van 8/.test(document.querySelector('[data-row=notify] .srv').textContent)`), 'the row says Aan · 6 van 8 soorten');
  if (SHOTS) { await L.ev(`document.getElementById('ntGrid').scrollIntoView()`); await sleep(200); await L.shot(`${SHOTS}/notify-settings-1280.png`) }

  // The chosen interval, not the runner clock, decides whether the next mention is shown.
  await L.until(`return !!document.querySelector('#plPrefs')`);
  if (await L.ev(`return document.querySelector('#sre-pleinrust').hidden`)) await L.click('[data-unfold=pleinrust]');
  await L.click('#plPrefs [name=quiet]');
  check(await L.until(`return !(await (await fetch('/api/me/notifications')).json()).quiet`), 'switch off account quiet hours before testing delivery');
  // ---------- a mention: a local notification from the live channel ----------
  await L.go('/liedjes');
  await sleep(500);
  await mention('@Lars kun je zaterdag? Het geheime woord is ZWEMBAD');
  const got = await L.until(`return window.__notes.length&&window.__notes`, 8000);
  check(got && got.length === 1 && got[0].body === 'Joris noemde je in Algemeen' && got[0].title === 'De Wolven', 'mention: a notification "Joris noemde je in Algemeen"', got);
  check(got && got[0].path?.split("#")[0].endsWith(`/overleg/${algemeen}`) && /#m[0-9]+$/.test(got[0].path) && got[0].tag?.startsWith('akkoord-n'), 'it opens the conversation', got?.[0]);
  check(got && !JSON.stringify(got).includes('ZWEMBAD'), 'never the message text');

  // Not for the page you are looking at.
  await L.go(`/overleg/${algemeen}`);
  await sleep(500);
  await mention('@Lars en nu?');
  await sleep(2500);
  check((await notes(L)).length === 0, 'no notification for the conversation that is open');

  // A kind switched off stays quiet; the server hears it too.
  await L.go('/ik/instellingen');
  await L.until(`return !!document.querySelector('[data-ntkind=talk]')`);
  // The grid may redraw once its device state arrives (late on a busy runner): untick again while the box is still ticked.
  check(await L.until(`const c=document.querySelector('[data-ntkind=talk]');if(c?.checked){c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}))}const j=await (await fetch('/api/push')).json();return !j.kinds.includes('talk')&&j.kinds.length===5`, 10000), 'talk off: the subscription follows');
  check(await L.until(`return !!document.querySelector('#ntGrid [data-ntstd=device]')&&/dit apparaat 5/.test(document.querySelector('[data-row=soorten] .srv').textContent)`), 'not the default any more: Herstel in Zoals standaard, the row says dit apparaat 5');
  await mention('@Lars hallo?');
  await sleep(2500);
  check((await notes(L)).length === 0, 'talk off: no notification for a mention');
  await L.click('#ntGrid [data-ntstd=device]');
  check(await L.until(`const j=await (await fetch('/api/push')).json();return j.kinds.includes('talk')&&j.kinds.includes('datum')&&j.kinds.length===6&&!!document.querySelector('#ntGrid .ntdef .ntstd')`), 'Herstel: back to the default, talk on again, the subscription follows');

  // Phone width: the section fits.
  await L.size(390, 844);
  await L.go('/ik/instellingen#meldingen');
  await L.until(`return !!document.getElementById('ntOn')`);
  check(await L.until(`return document.getElementById('ntGrid').offsetWidth>0&&!document.getElementById('ikJump').offsetWidth&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='overal'`), 'phone: #meldingen opens Overal at Meldingen (the kinds act on every device)');
  await L.ev(`document.getElementById('ntGrid').scrollIntoView()`);
  check(await L.ev(`const g=document.getElementById('ntGrid').getBoundingClientRect();return g.right<=innerWidth+1&&g.width>300`), 'phone: the grid fits the width');
  if (SHOTS) { await sleep(200); await L.shot(`${SHOTS}/notify-grid-390.png`) }
  await L.go('/ik/instellingen#hier');
  check(await L.until(`return document.getElementById('ntHead')?.offsetWidth>0&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='apparaat'`), 'phone: #hier opens Dit apparaat at this browser\'s own switch');
  await L.ev(`const b=document.querySelector('[data-unfold=notify]');if(b.getAttribute('aria-expanded')==='false')b.click();document.getElementById('ntHead').scrollIntoView()`);
  const wide = await L.ev(`return document.documentElement.scrollWidth - innerWidth`);
  check(wide <= 1, 'phone: no sideways scroll', wide);
  if (SHOTS) { await sleep(200); await L.shot(`${SHOTS}/notify-settings-390.png`) }
  for (const [width, height] of [[390,844],[1440,900]]) {
    await L.size(width,height);
    await L.go('/ik/instellingen#meldingen');
    await L.until(`return !!document.querySelector('#plPrefs')`);
    if (await L.ev(`return document.querySelector('#sre-pleinrust').hidden`)) await L.click('[data-unfold=pleinrust]');
    check(await L.until(`const f=document.querySelector('#plPrefs');return f.offsetWidth&&f.querySelector('[name=channel]').offsetWidth&&!f.querySelector('[name=quiet]').checked&&f.querySelector('[name=channel] option[value=mail]').disabled&&document.documentElement.scrollWidth<=innerWidth+1`), `${width}: weekly settings fit and mail needs a confirmed address`);
    await L.click('#plPrefs [name=band]');
    check(await L.until(`const prefs=await (await fetch('/api/me/notifications')).json();return prefs.band===${width===390}&&prefs.scene&&!prefs.digest&&!prefs.email`), `${width}: only my band section changed`);
    await L.click('#plPrefs [data-delivery] a');
    check(await L.until(`return document.querySelector('#ovWeek')?.open&&!!document.querySelector('#ovWeekBody a[href$="#plRustH"]')&&document.documentElement.scrollWidth<=innerWidth+1`), `${width}: read this week in Ik`);
  }
  await L.size(1440, 900);
  await L.go('/ik/instellingen#meldingen');
  await L.until(`return !!document.getElementById('ntGrid')`);
  await L.ev(`document.getElementById('ntGrid').scrollIntoView({block:'center'})`);
  check(await L.ev(`return document.documentElement.scrollWidth-innerWidth<=1`), 'desk: no sideways scroll');
  if (SHOTS) { await sleep(200); await L.shot(`${SHOTS}/notify-grid-1440.png`) }
  await L.size(1280, 1000);

  // ---------- Ik → Instellingen → Dit apparaat → Meldingen op dit apparaat: the device, removable ----------
  await L.go('/ik/instellingen#hier');
  await L.until(`return !!document.querySelector('#ntDevices')`);
  await L.click('#ntDevices');
  const dev = await L.until(`const d=document.querySelector('#devices .grant');return d?.offsetWidth&&d.querySelector('[data-current]')&&d.textContent`);
  check(!!dev && dev.includes('via Google') && dev.includes('Ingelogd'), 'one row for my sign-in and notifications via Google', dev);
  check(await L.ev(`return !document.querySelector('#pvPush,[data-row=pushdevs]')&&document.querySelector('#devVal').textContent.includes('1 met push')`), 'device count and push status share one list');
  if (SHOTS) { await L.shot(`${SHOTS}/notify-devices-1280.png`) }
  await L.click('#devices [data-pushdel]');
  check(await L.until(`const p=await (await fetch('/api/push')).json();return p.paused&&!p.subscribed&&!document.querySelector('#devices [data-pushdel]')&&!!document.querySelector('#devices .grant')&&!document.getElementById('ntOn').checked`), 'push stops without signing out');
  await L.go('/ik/instellingen#meldingen');
  // The settings can draw again while the page reads /api/push under load: tap the switch that is
  // there now, again only when a redraw left it off.
  check(await L.until(`const b=document.getElementById('ntOn');if(b&&!b.checked&&!b.disabled&&document.body.dataset.ready==='1')b.click();await new Promise(r=>setTimeout(r,300));return (await (await fetch('/api/push')).json()).subscribed`, 12000), 'only switching on again resumes push');

  // ---------- the admin switches push off ----------
  cli('set', 'push', 'off');
  check((await call(L, 'GET', '/api/push/devices')).j?.devices?.length === 0, 'admin off: the subscriptions are gone');
  await L.go('/ik/instellingen');
  const off = await L.until(`const t=document.getElementById('ntNote')?.textContent??'';return t.includes('Uitgezet door de beheerder')&&t`);
  check(!!off && !off.includes('pushdienst'), 'admin off: "Uitgezet door de beheerder", no push sentence', off);
  check(await L.ev(`return document.getElementById('ntOn').checked`), 'admin off: the switch for this tab stays');
  check((await call(L, 'PUT', '/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: P256, auth: AUTH }, kinds: ['talk'] })).status === 409, 'admin off: a new subscription is refused');
  if (SHOTS) { await L.ev(`document.getElementById('ntHead').scrollIntoView()`); await sleep(200); await L.shot(`${SHOTS}/notify-admin-off-1280.png`) }
  await L.go('/liedjes');
  await sleep(500);
  await mention('@Lars nog steeds?');
  const still = await L.until(`return window.__notes.length&&window.__notes`, 8000);
  check(still && still.length === 1 && still[0].body === 'Joris noemde je in Algemeen', 'admin off: the open tab still notifies', still);
  cli('set', 'push', 'on');
  // Manual reminders. Joris selects a question, never a recipient. Lars
  // follows the bell straight to the matching slot and the actual vote.
  const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const event = (await call(J, 'POST', '/api/planner/events', { day, part: 'avond', kind: 'repetitie', place: 'Studio West' })).j;
  const question = { day, part: event.part, event: event.id };
  const reminders = async () => (await call(L, 'GET', '/api/notices')).j.filter(n => n.kind === 'reminder');
  async function sendQuestion(selector, name) {
    check(await J.until(`return !!document.querySelector('${selector}')`), name + ': Herinner beside the unanswered question');
    for (const w of [1440, 390]) {
      await J.size(w, w === 390 ? 844 : 960);
      if (w === 390 && name === 'planner') {
        // The day sheet on a phone (J40): Herinner sits beside the open count in Kom je?, on top of the sheet.
        const item = await J.until(`const b=document.querySelector('#inspB .plkom .plkc [data-remind]');if(!b)return false;const r=b.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1`);
        check(item, name + ': reminder fits at 390 (in Kom je?)');
        await J.size(1440, 960);
        continue;
      }
      await J.ev(`document.querySelector('${selector}').scrollIntoView({block:'center',behavior:'instant'})`);
      const fits = await J.until(`const r=document.querySelector('${selector}')?.getBoundingClientRect();return r&&r.width>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1`);
      check(fits, name + ': reminder fits at ' + w);
      if (process.env.E2E_SHOTS) {
        await sleep(220);
        await J.shot(`${process.env.E2E_SHOTS}/reminder-${name}-${w}.png`);
      }
    }
    await J.click(selector);
    check(await J.until(`return document.querySelector('${selector}')?.textContent.includes('Vandaag herinnerd')`), name + ': sent, the button confirms delivery');
  }
  async function follow(n) {
    await L.click('#noticeBtn');
    const sel = `.ntl [data-n="${n.id}"]`;
    check(await L.until(`return !!document.querySelector('${sel}')`), 'the reminder is in the bell');
    await L.click(sel);
  }
  await J.go('/planner/' + day.slice(0, 7) + '?event=' + event.id);
  await sendQuestion(`#inspB .plev[data-ev="${event.id}"] .plwait [data-remind]`, 'planner'); // on the event card, beside its roles
  const [slot] = await reminders();
  check(slot?.event === event.id && slot?.day === day && slot.what === 'avond', 'only a slot reminder');
  check((await call(L, 'POST', '/api/reminders', question)).j.already, 'another sender cannot repeat the same question');
  check(await L.until(`return window.__notes.some(n=>n.path?.includes('?event=${event.id}')&&n.actions?.length===2)`, 8000), 'the new date asked Lars at once on this device, Datumvragen on by default, with Kan and Kan niet', await notes(L));
  // W24 (A1 2C): one path for the bell, push and mail, on the answer.
  check(slot?.path === `/planner/${day.slice(0, 7)}?event=${event.id}&antwoord=avond` && slot?.alert?.path?.endsWith('/planner/' + day.slice(0, 7) + '?event=' + event.id + '&antwoord=avond') && /^\/b\/[a-z0-9-]+\/planner\//.test(slot.alert.path),
    'the reminder carries one path: the bell and push/mail both land on its answer', [slot?.path, slot?.alert?.path]);
  await follow(slot);
  // The reminder lands on the answer: Kom je? on that date's day sheet (I09: one home for Kom je?).
  check(await L.until(`return !!document.querySelector('#inspB .plkom[data-ev="${event.id}"] [data-ans=misschien]')&&location.search.includes('event=${event.id}')`), 'slot reminder lands on its Kom je?', await L.ev(`return location.href`));
  await L.click(`#inspB .plkom[data-ev="${event.id}"] [data-ans=misschien]`);
  check(await L.until(`return !(await (await fetch('/api/notices')).json()).some(n=>n.kind==='reminder')`), 'an answer clears the reminder');

  await L.go('/ik/instellingen');
  check(await L.until(`return !!document.querySelector('#ikReminders input:checked:enabled')`), 'per-band bell switch is on by default');
  // As with talk above: tick again while a late redraw shows the box unticked.
  check(await L.until(`const c=document.querySelector('[data-ntkind=reminders]');if(c&&!c.checked){c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))}return (await (await fetch('/api/push')).json()).kinds.includes('reminders')`, 10000), 'Lars enables reminders on this device');

  // E13: a date ask answers from the notification itself, Kan or Kan niet,
  // with this device's own session; Misschien and the rest stay in the day sheet.
  const day2 = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
  await L.go('/liedjes');
  await L.ev(`window.__notes.length=0`);
  // Datumvragen standaard aan (leader 22 Dec): the new date itself asks; a Herinner the same day adds nothing.
  const ev2 = (await call(J, 'POST', '/api/planner/events', { day: day2, part: 'avond', kind: 'repetitie', start: '20:00' })).j;
  const local = await L.until(`return window.__notes.find(n=>n.path?.includes('event=${ev2.id}'))`, 8000);
  check(local?.actions?.map(a => a.title).join('|') === 'Kan|Kan niet' && /\/api\/b\/[a-z0-9-]+\/planner\/availability$/.test(local?.answer?.api || ''), 'a new date asks at once: the open tab\'s notification carries Kan and Kan niet', local);
  check((await call(J, 'POST', '/api/reminders', { day: day2, part: 'avond', event: ev2.id })).j?.already === true, 'Herinner the same day sends nothing twice');
  await sleep(600);
  check((await notes(L)).filter(n => n.path?.includes('event=' + ev2.id)).length === 1, 'one notification for the new date', await notes(L));
  const ask2 = (await reminders()).find(n => n.event === ev2.id);
  check(ask2?.alert?.kind === 'datum' && ask2?.alert?.answer?.actions?.map(a => a.action).join('|') === 'kan|niet' && ask2.alert.answer.day === day2, 'the push alert carries the two answers for that date', ask2?.alert);
  // The pushed message, delivered to the service worker as the push service would.
  const regs = [];
  const onReg = m => { if (m.method === 'ServiceWorker.workerRegistrationUpdated' && m.sessionId === L.sessionId) regs.push(...m.params.registrations) };
  listeners.add(onReg);
  await L.send('ServiceWorker.enable');
  for (let i = 0; i < 20 && !regs.some(r => !r.isDeleted); i++) await sleep(150);
  listeners.delete(onReg);
  const reg = regs.find(r => !r.isDeleted && r.scopeURL.startsWith(BASE));
  const { targetInfos } = await browserSend('Target.getTargets');
  const swT = targetInfos.find(t => t.type === 'service_worker' && t.url.startsWith(BASE) && t.browserContextId === L.ctx);
  check(!!reg && !!swT, 'the app\'s service worker is running on Lars\'s device', { reg, swT });
  if (reg && swT && ask2?.alert) {
    const sw = (await browserSend('Target.attachToTarget', { targetId: swT.targetId, flatten: true })).sessionId;
    const swEv = async expr => { const r = await sessionSend(sw, 'Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value };
    const tag = JSON.stringify(ask2.alert.tag);
    await swEv(`for(const n of await self.registration.getNotifications())n.close()`);
    await L.send('ServiceWorker.deliverPushMessage', { origin: new URL(BASE).origin, registrationId: reg.registrationId, data: JSON.stringify(ask2.alert) });
    let shown = null;
    for (let i = 0; i < 30 && !shown; i++) { shown = await swEv(`const n=(await self.registration.getNotifications({tag:${tag}}))[0];return n?{title:n.title,body:n.body,actions:n.actions.map(a=>a.action+':'+a.title)}:null`); if (!shown) await sleep(200) }
    check(shown?.actions?.join('|') === 'kan:Kan|niet:Kan niet' && shown.title === ask2.alert.title, 'the pushed notification shows Kan and Kan niet', shown);
    // The Kan button (the click handler's own function; no browser lets a test press a notification button).
    const how = await swEv(`const n=(await self.registration.getNotifications({tag:${tag}}))[0];return n?await answerFromNotice(n,'kan'):'none'`);
    const larsAns = () => sql(`SELECT coalesce((SELECT answer FROM availability a JOIN members m ON m.id=a.member_id WHERE m.display_name='Lars' AND a.day='${day2}' AND a.part='avond' AND a.answered_by IS NULL),'')`);
    check(how === 'answered' && larsAns() === 'kan', 'Kan in the notification: Lars can, his own answer, without opening a page', [how, larsAns()]);
    const after = await swEv(`const n=(await self.registration.getNotifications({tag:${tag}}))[0];return n?{body:n.body,actions:n.actions.map(a=>a.title)}:null`);
    check(/^Genoteerd: je kan op /.test(after?.body || '') && after.actions.join('|') === 'Toch anders', 'the notification then says what it noted, with Toch anders', after);
    check(!(await reminders()).some(n => n.event === ev2.id), 'the answer clears the ask from the bell');
    // Signed out on this device, the button cannot answer: the day opens instead.
    const how2 = await swEv(`const d={path:'/planner/${day2.slice(0, 7)}?event=${ev2.id}',answer:{api:'/api/b/nobody-here/planner/availability',day:'${day2}',part:'avond',done:{},other:''}};return await answerFromNotice({title:'x',tag:'t',data:d},'niet')`);
    check(how2 === 'opened' && larsAns() === 'kan', 'when the answer cannot be given, the day opens and nothing changes', [how2, larsAns()]);
    // Several new dates in a row (askbundle.go): one notice, "N nieuwe datums: kun je?", replacing the first, opening the earliest date.
    await L.ev(`window.__notes.length=0`);
    const dayB = new Date(Date.now() + 11 * 86400000).toISOString().slice(0, 10), dayA = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const evB = (await call(J, 'POST', '/api/planner/events', { day: dayB, part: 'avond', kind: 'repetitie' })).j;
    const evA = (await call(J, 'POST', '/api/planner/events', { day: dayA, part: 'avond', kind: 'repetitie' })).j;
    const run = await L.until(`const n=window.__notes.filter(n=>n.body==='2 nieuwe datums: kun je?');return n.length?n[n.length-1]:false`, 8000);
    const tags = new Set((await notes(L)).map(n => n.tag));
    check(run && !run.actions?.length && run.path?.includes('event=' + evA.id) && tags.size === 1, 'two new dates in a row: one notification "2 nieuwe datums: kun je?", no buttons, opening the earliest date', [run, await notes(L)]);
    const both = (await reminders()).filter(n => n.event === evA.id || n.event === evB.id);
    check(both.length === 2 && both.every(n => n.alert?.body === '2 nieuwe datums: kun je?' && n.alert.tag === both[0].alert.tag && !n.alert.answer), 'the bell keeps both dates, each pointing at the one bundle', both.map(n => n.alert));
    await L.send('ServiceWorker.deliverPushMessage', { origin: new URL(BASE).origin, registrationId: reg.registrationId, data: JSON.stringify(both[0].alert) });
    const pushed = await swEv(`for(let i=0;i<40;i++){const n=await self.registration.getNotifications({tag:${JSON.stringify(both[0].alert.tag)}});if(n.length)return n.map(x=>({body:x.body,actions:x.actions.length}));await new Promise(r=>setTimeout(r,100))}return null`);
    check(pushed?.length === 1 && pushed[0].body === '2 nieuwe datums: kun je?' && pushed[0].actions === 0, 'pushed, the bundle is one notification without buttons', pushed);
    for (const x of [evA, evB]) await call(L, 'PUT', '/api/planner/availability', { day: x.day, part: 'avond', answer: 'kan' });
    check(!(await reminders()).length, 'answered, the bell is clear again');
    await L.go('/liedjes');
  }
  const prop = (await call(J, 'POST', '/api/convs', { kind: 'add', title: 'Wolken boven zee' })).j;
  await J.size(1440, 960);
  await J.go('/overleg/onderwerpen?onderwerp=' + prop.id);
  await sendQuestion('#inspB .tkp [data-remind]', 'proposal');
  const [vote] = await reminders();
  check(vote?.conv === prop.id && vote.alert?.kind === 'reminders', 'the vote uses its own opt-in alert kind');
  check(await L.until(`return window.__notes.some(n=>n.path?.endsWith('/overleg/onderwerpen?onderwerp=${prop.id}'))`), 'a local notification points at the proposal');
  await follow(vote);
  check(await L.until(`return !!document.querySelector('.tkp [data-vote=neutraal]')`), 'vote reminder opens the voting controls');
  await L.click('.tkp [data-vote=neutraal]');
  check(await L.until(`return !(await (await fetch('/api/notices')).json()).some(n=>n.kind==='reminder')`), 'neutral is also a vote');

  await L.go('/ik/instellingen');
  await L.until(`return !!document.querySelector('#ikReminders input:checked:enabled')`);
  await L.click('#ikReminders input');
  check(await L.until(`return (await (await fetch('/api/reminders')).json()).enabled===false`), 'Lars opts out for this band');
  const another = (await call(J, 'POST', '/api/convs', { kind: 'add', title: 'Vuurvlieg' })).j;
  const muted = await call(J, 'POST', '/api/reminders', { conv: another.id });
  check(muted.status === 200 && (await reminders()).length === 0, 'per-band opt-out silences even device-enabled reminders');
  // Stil geworden (DESIGN §10.2f): Joris shows no sign of life in the band for two months. Lars has one quiet
  // notice in his bell, and it never becomes a notification: not in the open tab, never pushed.
  await L.go('/liedjes');
  await L.ev(`window.__notes.length=0`);
  const joris = (await call(J, 'GET', '/api/me')).j.id;
  await J.go('/privacy'); // a page without script: Joris's device stays quiet from here
  await sleep(2000); // what the page sent on its way out has landed
  const longAgo = Math.floor(Date.now() / 1000) - 60 * 86400;
  sql(`UPDATE members SET opened_at=${longAgo}, created_at=${longAgo} WHERE id=${joris}; UPDATE messages SET created_at=${longAgo}000 WHERE author_id=${joris};
    UPDATE availability SET confirmed_at=${longAgo} WHERE member_id=${joris}; UPDATE weekly_answers SET updated_at=${longAgo} WHERE member_id=${joris};
    UPDATE revisions SET created_at=${longAgo} WHERE author_id=${joris}; UPDATE recordings SET created_at=${longAgo} WHERE uploaded_by=${joris};
    UPDATE workspaces SET used_since=${longAgo} WHERE id=(SELECT workspace_id FROM members WHERE id=${joris})`); // his song proposals too; the band in use all along
  const stil = await L.until(`const n=(await (await fetch('/api/notices')).json()).find(n=>n.kind==='stil');return n||false`, 75000);
  check(stil && stil.subject === 'Joris' && !stil.alert, 'Joris went quiet: the notice is in Lars\'s bell, without an alert to push or mail',
    stil || sql(`SELECT id, display_name, tier, opened_at, created_at, drift_noticed_at, (SELECT max(created_at) FROM messages WHERE author_id=members.id), (SELECT max(confirmed_at) FROM availability WHERE member_id=members.id AND weekly=0), (SELECT max(created_at) FROM revisions WHERE author_id=members.id) FROM members`));
  await sleep(2000);
  check(!(await notes(L)).length, 'and no notification on the open tab', await notes(L));
  // W31 (A1 3D): Joris shares takes of last night. Lars's bell has one notice for the night, never an alert
  // to push or mail and no notification on the open tab (the passive member gets no extra channel).
  await L.ev(`window.__notes.length=0`);
  const ws = `(SELECT workspace_id FROM members WHERE id=${joris})`, chap = id => `'[{"start":0,"end":60,"id":"${id}"}]'`;
  const src = sql(`INSERT INTO recordings(workspace_id,day,part,kind,uploaded_by,size,state,visibility,chapters_json,name)
    VALUES(${ws},date('now','-1 day'),'avond','session',${joris},1,'published','private','[{"start":0,"end":60,"id":"a"},{"start":60,"end":120,"id":"b"}]','Avond') RETURNING id`);
  const takes = ['a', 'b'].map(c => sql(`INSERT INTO recordings(workspace_id,day,part,kind,uploaded_by,size,received,state,visibility,chapters_json,source_id,source_chapter,source_rev,name)
    VALUES(${ws},date('now','-1 day'),'avond','session',${joris},1,1,'published','private',${chap(c)},${src},'${c}',1,'Take ${c}') RETURNING id`));
  await J.go('/liedjes'); // /privacy runs no script and allows no fetch
  for (const t of takes) check((await call(J, 'POST', `/api/recordings/${t}/share`, { band: true })).status === 200, 'Joris shares take ' + t);
  const tn = await L.until(`const ns=(await (await fetch('/api/notices')).json()).filter(n=>n.kind==='take');return ns.length?ns:false`, 15000);
  check(tn && tn.length === 1 && tn[0].recording === +takes[1] && tn[0].count === 2 && tn[0].by === 'Joris' && !tn[0].alert && tn[0].path === '/opnames/' + takes[1],
    'one take notice for the night, at its newest take, two not heard, no alert, landing on the take', tn);
  await L.go('/liedjes');
  await L.click('#noticeBtn');
  check(await L.until(`const b=document.querySelector('.ntl [data-n="${tn && tn[0].id}"]');return !!b&&b.textContent.includes('Joris deelde nieuwe takes')&&b.textContent.includes('2 nog niet gehoord')`), 'the bell says who shared new takes and how many I have not heard');
  if (SHOTS) for (const dark of [false, true]) for (const [w, h] of [[1440, 900], [390, 844]]) {
    await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await L.size(w, h); await sleep(400); await L.shot(`${SHOTS}/w31-notify-take-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await L.send('Emulation.setEmulatedMedia', { features: [] });
  await L.click(`.ntl [data-n="${tn && tn[0].id}"]`);
  check(await L.until(`return location.pathname==='/opnames/${takes[1]}'||location.pathname.endsWith('/opnames/${takes[1]}')`), 'the notice opens the newest take', await L.ev('return location.href'));
  await sleep(1500);
  check(!(await notes(L)).some(n => (n.body || '').includes('take')), 'no notification on the open tab for new takes', await notes(L));
  void lars;
  finish();
} catch (e) { finish(e) }
