// Browser test of plans a band can see and grow out of (DESIGN §6.4): the
// admin sets the default plan for new bands and a band-facing description;
// a lid opens Bandinstellingen → Plan en gebruik (plan, description, usage
// bars with the 80% warning, features), asks for Plus with a note (a second
// open request is refused); the request shows in Beheer's attention list and
// under Plannen; approving with an end date in the past puts the band on
// Plus in grace (the bar and the panel say so, nothing is locked); an end
// date past the grace days drops it back to Basis, export still downloads;
// a full band sees the storage note; aanhang gets 403; phone layout fits.
// Plan notices: the band's lids find the operator's approval and rejection
// in the bell and get there to the panel; a week before the period ends
// they get one reminder (a second tick adds none), with a push text that
// carries neither the plan's description nor the operator's note; an
// aanhang member sees none of them.
// usage: node test/e2e/plans.mjs <baseURL> <setup invite> <direct invite> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/${name}.png`) } };
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d };
async function tab(p, name) {
  await p.until(`return !!document.querySelector('#admWrap [data-tab=${name}]')`);
  await p.ev(`document.querySelector('#admWrap [data-tab=${name}]').click()`);
  await sleep(300);
}
const panel = `document.querySelector('#bConf [data-slot="plan-settings"] #plan')`;
const daysAhead = n => { const d = new Date(); d.setDate(d.getDate() + n); return d };
const planNotices = async p => (await call(p, 'GET', '/api/notices')).j.filter(n => n.kind === 'plan');
const bellItem = text => `[...document.querySelectorAll('.ntl li button')].find(b=>b.textContent.includes(${JSON.stringify(text)}))`;

try {
  const A = await page(), B = await page();
  await A.join(INV, 'Anna');
  await B.join(INV2, 'Bas');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);
  cli('plan', '-key', 'plus', '-label', 'Plus', '-storage-mb', '500', '-description', 'Meer opslag en partijen. Voorwaarden bij de beheerder.');
  cli('plan', '-key', 'basis', '-storage-mb', '1', '-max-members', '10');
  // 0.85 MB of recordings on a 1 MB plan: the 80% warning.
  sql(`INSERT INTO recordings(workspace_id,day,name,state,size,ext) VALUES(1,'2026-01-02','Repetitie','draft',891289,'wav')`);

  // ---- Beheer → Plannen: default plan for new bands, a band-facing description ----
  await A.size(1440, 900);
  await A.go('/beheer');
  await tab(A, 'plannen');
  check(await A.until(`return document.querySelector('#admPlanDefaults [name=default_plan]')?.value==='basis'`), 'Plannen: new bands get Basis by default');
  await A.ev(`const f=document.getElementById('admPlanDefaults');f.elements.default_plan.value='plus';f.requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/admin')).json()).config.default_plan==='plus'`), 'Plannen: the default plan is saved');
  const made = await call(A, 'POST', '/api/bands', { name: 'Proefband' });
  const plan = sql(`SELECT plan FROM workspaces WHERE name='Proefband'`);
  check(made.status < 300 && plan === 'plus', 'a new band starts on the default plan', [made.status, plan]);
  const del = await call(A, 'DELETE', '/api/admin/plans/plus');
  check(del.status === 409, 'the default plan cannot be deleted', del.status);
  await A.go('/beheer?tab=plannen');
  await A.until(`return !!document.querySelector('#admPlanDefaults')`);
  await A.ev(`const f=document.getElementById('admPlanDefaults');f.elements.default_plan.value='basis';f.requestSubmit()`);
  await A.until(`return (await (await fetch('/api/admin')).json()).config.default_plan==='basis'`);
  await A.until(`return !!document.querySelector('#admBasis textarea[name=description]')`);
  await A.ev(`const f=document.getElementById('admBasis');f.elements.description.value='Het gratis plan van deze server.';f.requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/admin')).json()).plans.find(p=>p.key==='basis').description==='Het gratis plan van deze server.'`), 'Plannen: the description is saved');
  check(await A.ev(`return document.querySelector('[data-live-later]')?.innerText.includes('Frameworks staat uit')&&![...document.querySelectorAll('.admplans label')].some(l=>l.textContent.includes('Live'))`), 'Plannen: Live explains that the connector is off, no switch');

  // ---- the band's lid: Plan en gebruik ----
  await B.size(1440, 900);
  await B.go('/band/instellingen#plan');
  check(await B.until(`const p=${panel};return !!p&&p.querySelector('[data-plan-label]')?.textContent==='Basis'&&p.querySelector('[data-plan-desc]')?.textContent==='Het gratis plan van deze server.'`), 'panel: plan name and the operator\'s description');
  const bars = await B.ev(`return [...${panel}.querySelectorAll('[data-use]')].map(x=>x.dataset.use+':'+x.textContent.replace(/\\s+/g,' ').trim())`);
  check(bars.length === 3 && bars.some(b => b.startsWith('Leden:') && b.includes('van 10')) && bars.some(b => b.startsWith('Opslag:') && b.includes('van 1.0 MB')), 'panel: members, storage and media against the limits', bars);
  check(await B.ev(`return !!${panel}.querySelector('[data-near]')&&${panel}.querySelector('[data-use=Opslag]').classList.contains('near')`), 'panel: 85% of storage shows the warning');
  check(await B.ev(`const t=${panel}.querySelector('.bplfeat').textContent;return t.includes('Partijen')&&t.includes('nog niet beschikbaar op deze server')`), 'panel: features with what this server can run');
  check(await B.ev(`return !${panel}.textContent.includes('Live')`), 'panel: Live is not listed while this server cannot stream');
  check(await B.ev(`return !${panel}.textContent.includes('€')`), 'panel: no price from Akkoord');
  await shot(B, 'plan-panel');

  // ---- Meer nodig? ----
  await B.ev(`const f=document.getElementById('bplAsk');f.elements.plan.value='plus';f.elements.plan.dispatchEvent(new Event('change'));f.elements.note.value='We nemen elke week op.';f.requestSubmit()`);
  check(await B.until(`return ${panel}?.querySelector('[data-request=open]')?.textContent.includes('Plus')`), 'request: the panel shows it as asked');
  const again = await call(B, 'POST', '/api/band/plan/request', { plan: 'plus', note: '' });
  check(again.status === 409, 'request: a second open request is refused', again.status);

  // ---- the operator sees it and approves with an end date in the past ----
  await A.go('/beheer');
  check(await A.until(`return [...document.querySelectorAll('.admattention a')].some(a=>a.textContent.includes('Planaanvragen'))`), 'Beheer: the request is in the attention list');
  await A.go('/beheer?tab=plannen&focus=admPlanReqs');
  check(await A.until(`const f=document.querySelector('[data-plan-req]');return !!f&&f.textContent.includes('We nemen elke week op.')&&f.textContent.includes('Plus')`), 'Plannen: the request with its note');
  await A.ev(`const f=document.querySelector('[data-plan-req]');f.elements.until.value='${ymd(daysAgo(2))}';f.elements.note.value='Factuur volgt.';f.requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/admin/bands/1')).json()).band.plan==='plus'`), 'approve: the band is on Plus');
  check(sql(`SELECT status||'/'||status_reason FROM workspaces WHERE id=1`) === 'grace/plan', 'approve: an end date in the past starts the grace', sql(`SELECT status FROM workspaces WHERE id=1`));
  check(sql(`SELECT count(*) FROM admin_log WHERE action='plan_request'`) === '1', 'approve: audited');

  // ---- plan notice: the approval, in the bell and back to the panel ----
  await B.go('/');
  const approved = await B.until(`const n=(await (await fetch('/api/notices')).json()).find(n=>n.kind==='plan'&&n.what==='approved');return n||null`);
  check(approved && approved.plan_label === 'Plus' && approved.alert?.kind === 'requests' && approved.alert.path.endsWith('/band/instellingen#plan')
    && !/Factuur|Voorwaarden/.test(approved.alert.body) && approved.alert.body.includes('goed'), 'notice: the lid hears of the approval, push text without the note', approved);
  check(await B.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden&&!!b.querySelector('.nb')`), 'bell: the badge counts the notice');
  await B.ev(`document.getElementById('noticeBtn').click()`);
  check(await B.until(`const b=${bellItem('keurde jullie aanvraag goed')};return !!b&&b.textContent.includes('Plus')`), 'bell: the approval names the plan');
  await shot(B, 'plan-notice-bell');
  await B.ev(`${bellItem('keurde jullie aanvraag goed')}.click()`);
  check(await B.until(`return location.pathname.endsWith('/band/instellingen')&&location.hash==='#plan'&&!!${panel}`), 'bell: the notice opens Plan en gebruik');

  await B.go('/band/instellingen#plan');
  check(await B.until(`const p=${panel};return p?.querySelector('[data-plan-label]')?.textContent==='Plus'&&p.querySelector('[data-period]')?.textContent.includes('terug naar Basis')&&p.querySelector('[data-request=approved]')?.textContent.includes('Factuur volgt.')`), 'grace: the panel shows Plus, the fallback and the answer');
  check(await B.until(`const b=document.getElementById('bandPausedBar');return !!b&&!b.hidden&&b.textContent.includes('terug naar Basis')`), 'grace: the bar says the band falls back, nothing is lost');
  const save = await call(B, 'PATCH', '/api/band', { bio: 'Nog steeds' });
  check(save.status < 300, 'grace: changes still work (never read-only)', save.status);

  // ---- plan notice: a week before the end, once ----
  await A.go('/beheer?tab=bands&band=1');
  await A.until(`return !!document.querySelector('#admUntil')`);
  await A.ev(`const f=document.getElementById('admUntil');f.elements.until.value='${ymd(daysAhead(5))}';f.requestSubmit()`);
  const ending = await B.until(`const n=(await (await fetch('/api/notices')).json()).find(n=>n.kind==='plan'&&n.what==='ending');return n||null`);
  check(ending && ending.day === ymd(daysAhead(5)) && ending.alert?.kind === 'requests' && ending.alert.body.startsWith('Jullie plan loopt nog tot en met')
    && ending.alert.path.endsWith('/band/instellingen#plan'), 'reminder: the lid hears a week ahead that the plan ends', ending);
  await A.go('/beheer?tab=bands&band=1');
  await A.until(`return !!document.querySelector('#admUntil')`);
  await A.ev(`const f=document.getElementById('admUntil');f.elements.until.value='${ymd(daysAhead(5))}';f.requestSubmit()`);
  await sleep(800);
  check(sql(`SELECT count(*) FROM notices n JOIN members m ON m.id=n.member_id WHERE m.display_name='Bas' AND n.kind='plan' AND n.what LIKE 'ending:%'`) === '1', 'reminder: a second run adds no duplicate');
  await B.go('/');
  await B.ev(`document.getElementById('noticeBtn').click()`);
  check(await B.until(`return !!${bellItem('Jullie plan loopt nog tot en met')}`), 'bell: the reminder is listed');
  await shot(B, 'plan-reminder-bell');

  // The operator inserts a tier below Plus while the period is running.
  cli('plan','-key','studio','-label','Studio');
  await A.go('/beheer?tab=plannen');
  const studio='form[data-plan="studio"]';
  check(await A.until(`return !!document.querySelector('${studio} input[name=rank]')&&document.querySelector('#admBasis input[name=rank]').disabled`),'the floor stays fixed');
  await A.ev(`const f=document.querySelector('${studio}');f.elements.rank.value='5';f.requestSubmit()`);
  check(await A.until(`return document.querySelector('${studio}').nextElementSibling?.dataset.plan==='plus'`),'saved rank moves Studio just below Plus');
  for(const [w,h] of [[390,844],[1440,900]]){
    await A.size(w,h);await B.size(w,h);
    await A.go('/beheer?tab=bands&band=1');
    await B.go('/band/instellingen#plan');
    const due=await A.until(`return document.querySelector('[data-plan-next]')?.textContent.match(/Vanaf .+? terug naar Studio/)?.[0]`);
    check(due&&await B.until(`return ${panel}?.querySelector('[data-period]')?.textContent.includes(${JSON.stringify(due)})`),w+' operator and band see the same effective date and lower plan');
  }
  const revision=sql("SELECT rev FROM plans WHERE key='studio'");
  check((await call(A,'DELETE','/api/admin/plans/studio?rev='+revision)).status<300,'remove the unused intermediate plan before expiry');

  // ---- an end date past the grace days: back to Basis, nothing locked ----
  await A.go('/beheer?tab=bands&band=1');
  await A.until(`return !!document.querySelector('#admUntil')`);
  await A.ev(`const f=document.getElementById('admUntil');f.elements.until.value='${ymd(daysAgo(40))}';f.requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/admin/bands/1')).json()).band.plan==='basis'`), 'fallback: after the grace days the band is on Basis');
  check(sql(`SELECT status||'/'||coalesce(plan_until,'') FROM workspaces WHERE id=1`) === 'active/', 'fallback: active again, period cleared');
  check(sql(`SELECT count(*) FROM admin_log WHERE action='plan_expired'`) === '1', 'fallback: audited as plan_expired');
  const exp = await B.ev(`return (await fetch('/api/band/export')).status`);
  check(exp === 200, 'fallback: the band export still downloads', exp);

  // ---- a full band ----
  sql(`UPDATE recordings SET size=2097152 WHERE workspace_id=1`);
  await B.go('/band/instellingen#plan');
  check(await B.until(`const p=${panel};return p?.querySelector('[data-plan-label]')?.textContent==='Basis'&&!!p.querySelector('[data-full]')`), 'full: the panel says new uploads and partijen wait');
  check(await B.until(`return !!document.getElementById('bplAsk')`), 'full: a new request can be made');

  // ---- plan notice: a rejection ----
  const asked = await call(B, 'POST', '/api/band/plan/request', { plan: 'plus', note: 'Toch weer meer nodig.' });
  check(asked.status === 204, 'reject: the band asks again', asked.status);
  const rid = sql(`SELECT id FROM plan_requests WHERE state='open'`);
  const no = await call(A, 'POST', '/api/admin/plan-requests/' + rid, { approve: false, note: 'Nu even niet.' });
  check(no.status < 300, 'reject: the operator rejects', no.status);
  const rejected = await B.until(`const n=(await (await fetch('/api/notices')).json()).find(n=>n.kind==='plan'&&n.what==='rejected');return n||null`);
  check(rejected && rejected.plan_label === 'Plus' && rejected.alert?.body.includes('af') && !rejected.alert.body.includes('Nu even niet'), 'reject: the lid hears of it, push text without the note', rejected);
  check((await planNotices(B)).every(n => n.what !== 'ending'), 'reject: the reminder for an ended period is gone');
  await B.go('/');
  await B.ev(`document.getElementById('noticeBtn').click()`);
  check(await B.until(`const b=${bellItem('wees jullie aanvraag af')};return !!b&&b.textContent.includes('Plus')`), 'bell: the rejection is listed');

  // ---- Hosten voor andere bands (E50): usage per band and the templates ----
  // A place that hosts bands settles up outside Akkoord: per band and month
  // the members, storage, live hours and the plan history (capability
  // revisions: the approval to Plus, the fall back to Basis, the edit of
  // Basis's description); terms and a processing agreement filled from the
  // server, marked as templates.
  sql(`INSERT INTO live_time VALUES (9001, 1, NULL, unixepoch()-5400, unixepoch())`);
  const hosting = `document.getElementById('admHosting')`;
  const band1 = sql(`SELECT name FROM workspaces WHERE id=1`);
  const lids = sql(`SELECT count(*) FROM members WHERE workspace_id=1 AND removed_at IS NULL`);
  const grab = `window.__files=[];const make=URL.createObjectURL;URL.createObjectURL=b=>{const u=make(b);b.text().then(x=>window.__files.push({name:window.__name,text:x}));return u};
    const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){window.__name=this.download;return click.call(this)};`;
  check((await call(B, 'GET', '/api/admin/usage')).status === 404 && (await call(B, 'GET', '/api/admin/hosting/template?kind=terms')).status === 404, 'hosting: not for a band member who is no admin');
  await A.size(1440, 900);
  await A.go('/beheer?tab=plannen&focus=admHosting');
  const card1 = `${hosting}?.querySelector('[data-usage-band="1"]')`;
  check(await A.until(`return !!${card1}`), 'hosting: Plannen lists each band with its usage');
  const use = await A.ev(`const c=${card1};return Object.fromEntries([...c.querySelectorAll('[data-use]')].map(x=>[x.dataset.use,x.textContent.replace(/\\s+/g,' ').trim()]))`);
  check(use.plan.startsWith('Basis · sinds') && use.members === `${lids} van 10 · +${lids} erbij` && use.storage === '2 MB van 1 MB' && use.live === '1,5 uur', 'hosting: plan since, members, storage against the plan, live hours this month', use);
  const history = await A.ev(`return [...${card1}.querySelectorAll('[data-use=changes] li')].map(li=>li.textContent.replace(/^[^:]+: /,''))`);
  // Basis's description was edited before the band's first revision (which
  // plan it had then is not recorded) and Studio's order moved Plus without
  // changing what a band gets: neither is in Wolven's history.
  check(history.join('|') === 'plan vastgelegd op Plus (geen uitzonderingen)|plan Plus → Basis', 'hosting: this month\'s plan history from capability_revisions', history);
  await A.ev(grab);
  await A.ev(`${hosting}.querySelector('[data-usage-all]').click()`);
  const all = await A.until(`return window.__files.length===1&&window.__files[0]`);
  const allRows = all?.text.trim().split('\r\n') ?? [];
  check(all && /^gebruik-\d{4}-\d{2}\.csv$/.test(all.name) && allRows[1]?.startsWith('Band;Status;Plan;Plan sinds;Leden nu') && allRows.length === 2 + Number(sql(`SELECT count(*) FROM workspaces`))
    && allRows.some(r => r.startsWith(band1 + ';Actief;Basis;') && r.includes('plan Plus → Basis')), 'hosting: Alles downloaden gives one CSV row per band', allRows);
  await A.ev(`${card1}.querySelector('[data-usage-csv]').click()`);
  const one = await A.until(`return window.__files.length===2&&window.__files[1]`);
  check(one && one.name.endsWith('.csv') && one.name.includes('-' + band1.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')) && one.text.trim().split('\r\n').length === 3, 'hosting: one band\'s own CSV', one);
  // Last month: no history, no live; a failed read offers a retry.
  const last = await A.ev(`const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')`);
  await A.ev(`const i=document.querySelector('#admHostUse [name=month]');i.value=${JSON.stringify(last)};i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const c=${card1};return c?.querySelector('[data-use=changes]')?.textContent==='Geen planwijzigingen deze maand.'&&c.querySelector('[data-use=live]').textContent==='0 uur'`), 'hosting: another month shows that month');
  await A.ev(`const f=window.fetch;window.fetch=(u,...a)=>String(u).includes('/api/admin/usage')?(window.fetch=f,Promise.reject(new TypeError('offline'))):f(u,...a);
    const i=document.querySelector('#admHostUse [name=month]');i.value='${ymd(new Date()).slice(0, 7)}';i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return ${hosting}.querySelector('[data-usage]').textContent.includes('Het gebruik laden lukte niet.')&&!!${hosting}.querySelector('[data-usage-retry]')`), 'hosting: a failed read says so, with a retry');
  await A.ev(`${hosting}.querySelector('[data-usage-retry]').click()`);
  check(await A.until(`return ${card1}?.querySelector('[data-use=live]')?.textContent==='1,5 uur'`), 'hosting: the retry reads the month again');
  // Templates: an unfilled server keeps [[…]] and says what is missing.
  const tpl = `${hosting}.querySelector('#admHostTpl')`;
  check(await A.until(`const f=${tpl};return f.elements.text.value.startsWith('SJABLOON · GEEN JURIDISCH ADVIES')&&/invulvelden tussen \\[\\[ \\]\\] vul je zelf in/.test(f.querySelector('[data-host-tpl-status]').textContent)`), 'templates: the terms in Dutch, marked as a template, the open places counted');
  check(await A.ev(`const m=${tpl}.querySelector('[data-host-missing]');return !m.hidden&&!!m.querySelector('a[href*="tab=publiek"]')&&!!m.querySelector('a[href*="view=overdragen"]')`), 'templates: missing name, contact and host point to where they are filled in');
  const about = await call(A, 'PUT', '/api/admin/about', { operator_name: 'Oefencomplex De Kelder', operator_contact: 'beheer@kelder.example' });
  check(about.status < 300, 'templates: the operator fills in name and contact', about.status);
  await A.ev(`const f=${tpl};f.elements.kind.value='dpa';f.elements.lang.value='en';f.elements.band.value='1';f.dispatchEvent(new Event('change'))`);
  check(await A.until(`const v=${tpl}.elements.text.value;return v.startsWith('TEMPLATE · NOT LEGAL ADVICE')&&v.includes('Controller: the band '+${JSON.stringify(band1)})&&v.includes('Processor: Oefencomplex De Kelder, contact: beheer@kelder.example')`), 'templates: the processing agreement in English, filled with the band and the operator');
  check(await A.ev(`const m=${tpl}.querySelector('[data-host-missing]');return !m.querySelector('a[href*="tab=publiek"]')`), 'templates: name and contact no longer missing');
  await A.ev(`${tpl}.querySelector('[data-host-download]').click()`);
  const doc = await A.until(`return window.__files.length===3&&window.__files[2]`);
  check(doc && doc.name === 'processing-agreement-' + band1.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.txt' && doc.text === await A.ev(`return ${tpl}.elements.text.value`), 'templates: Downloaden saves what the preview shows', doc?.name);
  await shot(A, 'hosting-wide');
  // Phone.
  await A.size(390, 844);
  await A.go('/beheer?tab=plannen&focus=admHosting');
  await A.until(`return !!${card1}&&${tpl}.elements.text.value.length>0`);
  const fitHost = await A.ev(`const c=${hosting};return {wide:document.scrollingElement.scrollWidth<=innerWidth+1,inside:[...c.querySelectorAll('select,input,textarea,button,dd,h5')].every(x=>x.getBoundingClientRect().right<=innerWidth+1)}`);
  check(fitHost.wide && fitHost.inside, 'hosting: the card fits a phone', fitHost);
  await A.ev(`${card1}.scrollIntoView({block:'center'})`);
  await shot(A, 'hosting-phone');
  await A.size(1440, 900);

  // ---- phone ----
  await B.size(390, 844);
  await B.go('/band/instellingen#plan');
  const fit = await B.until(`const p=${panel};return p&&{wide:document.scrollingElement.scrollWidth<=innerWidth+1,inside:[...p.querySelectorAll('.bplbar,select,textarea,button')].every(x=>x.getBoundingClientRect().right<=innerWidth+1)}`);
  check(fit && fit.wide && fit.inside, 'phone: the panel fits', fit);
  await shot(B, 'plan-panel-phone');

  // ---- not for aanhang ----
  sql(`UPDATE members SET tier='aanhang' WHERE display_name='Bas'`);
  const denied = await call(B, 'GET', '/api/band/plan');
  check(denied.status === 403, 'aanhang: no plan panel', denied.status);
  check((await planNotices(B)).length === 0, 'aanhang: no plan notices');

  finish();
} catch (e) { finish(e) }
