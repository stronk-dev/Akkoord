// Browser test of plans a band can see and grow out of (DESIGN §6.4): the
// admin sets the default plan for new bands and a band-facing description;
// a lid opens Bandinstellingen → Plan en gebruik (plan, description, usage
// bars with the 80% warning, features), asks for Plus with a note (a second
// open request is refused); the request shows in Beheer's attention list and
// under Plannen; approving with an end date in the past puts the band on
// Plus in grace (the bar and the panel say so, nothing is locked); an end
// date past the grace days drops it back to Basis, export still downloads;
// a full band sees the storage note; aanhang gets 403; phone layout fits.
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

  // ---- the band's lid: Plan en gebruik ----
  await B.size(1440, 900);
  await B.go('/band/instellingen#plan');
  check(await B.until(`const p=${panel};return !!p&&p.querySelector('[data-plan-label]')?.textContent==='Basis'&&p.querySelector('[data-plan-desc]')?.textContent==='Het gratis plan van deze server.'`), 'panel: plan name and the operator\'s description');
  const bars = await B.ev(`return [...${panel}.querySelectorAll('[data-use]')].map(x=>x.dataset.use+':'+x.textContent.replace(/\\s+/g,' ').trim())`);
  check(bars.length === 3 && bars.some(b => b.startsWith('Leden:') && b.includes('van 10')) && bars.some(b => b.startsWith('Opslag:') && b.includes('van 1.0 MB')), 'panel: members, storage and media against the limits', bars);
  check(await B.ev(`return !!${panel}.querySelector('[data-near]')&&${panel}.querySelector('[data-use=Opslag]').classList.contains('near')`), 'panel: 85% of storage shows the warning');
  check(await B.ev(`const t=${panel}.querySelector('.bplfeat').textContent;return t.includes('Partijen')&&t.includes('Live uitzenden')&&t.includes('nog niet beschikbaar op deze server')`), 'panel: features with what this server can run');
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

  await B.go('/band/instellingen#plan');
  check(await B.until(`const p=${panel};return p?.querySelector('[data-plan-label]')?.textContent==='Plus'&&p.querySelector('[data-period]')?.textContent.includes('terug naar Basis')&&p.querySelector('[data-request=approved]')?.textContent.includes('Factuur volgt.')`), 'grace: the panel shows Plus, the fallback and the answer');
  check(await B.until(`const b=document.getElementById('bandPausedBar');return !!b&&!b.hidden&&b.textContent.includes('terug naar Basis')`), 'grace: the bar says the band falls back, nothing is lost');
  const save = await call(B, 'PATCH', '/api/band', { bio: 'Nog steeds' });
  check(save.status < 300, 'grace: changes still work (never read-only)', save.status);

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

  finish();
} catch (e) { finish(e) }
