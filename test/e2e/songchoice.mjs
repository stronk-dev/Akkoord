// Deel dit nummer (E35, docs/UX.md "Samen"): someone picks the next song and
// wants everyone on it, then each reads on their own. One action from the song
// page (Samen → Deel dit nummer) or from Podium (Dit liedje → Deel dit nummer)
// opens the song on the other devices of the band; nobody follows afterwards.
// A device that is busy keeps its place and gets the song as one tap.
// Lars reads on a laptop (1440), Pien on a phone (390).
import {check, sleep} from './cdp.mjs';

const go = (p, path) => p.ev(`history.pushState(null,'',${JSON.stringify(path)});dispatchEvent(new PopStateEvent('popstate'))`);
const at = (p, path, ms) => p.until(`return location.pathname.endsWith(${JSON.stringify(path)})`, ms);
const sheet = (p, title) => p.until(`return !!document.querySelector('#vSongs.active.has-song')&&src.value.includes(${JSON.stringify(title)})`);
const toastHas = (p, text) => p.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes(${JSON.stringify(text)})`);
const mode = p => p.ev("return samen.dataset.mode||''");

async function offStage(p) {
  if (await p.ev('return stage.hidden')) return;
  await p.click('#stageX');
  if (await p.until("return !!document.querySelector('#stageLeave')||stage.hidden", 2000) && !(await p.ev('return stage.hidden'))) await p.click('#stageLeave [data-action=stop]');
  await p.until('return stage.hidden');
}

export async function songChoice({a, b, add, action, shots}) {
  for (const p of [a, b]) await offStage(p);
  await a.size(1440, 900); await b.size(390, 844);
  await a.send('Page.bringToFront');
  const zee = await add(a, '/api/songs', {body: 'Title: Zeewind\nKey: D\n\n[Couplet]\nD        A\nOver het water waait het\n\n[Refrein]\nG       D\nZeewind, zeewind\n'});
  const dijk = await add(a, '/api/songs', {body: 'Title: Dijkpad\nKey: G\n\n[Couplet]\nG       C\nLangs de dijk naar huis\n'});
  const set = await add(a, '/api/setlists', {name: 'Vrijdag', items: [{song: dijk.id}, {song: zee.id}]});

  // ---------- from the song page: Samen → Deel dit nummer ----------
  await go(a, '/liedjes/' + zee.id);
  check(await sheet(a, 'Zeewind'), 'share: Lars has Zeewind open');
  await go(b, '/setlijsten');
  await at(b, '/setlijsten');
  check(await a.until("return !samen.hidden&&samen.dataset.mode!=='lead'"), 'share: no session runs before sharing', await a.ev('return [samen.hidden,samen.dataset.mode,samen.textContent]'));
  await action(a, 'Deel dit nummer');
  check(await at(b, '/liedjes/' + zee.id) && await sheet(b, 'Zeewind'), 'share: one action opens the song on the other device', await b.ev('return location.pathname'));
  check(await toastHas(a, 'Zeewind staat open bij Pien'), 'share: the sharer reads who it reached', await a.ev("return document.getElementById('toast').textContent"));
  check(await toastHas(b, 'Lars deelt Zeewind') && await b.ev("return !!document.querySelector('#toast.act button')"), 'share: the other device says who shared it, with Terug');
  if (shots) { await b.shot(shots + '/songchoice-received-390.png'); }
  check(await mode(a) !== 'lead' && await mode(b) !== 'follow', 'share: no session starts, nobody follows', [await mode(a), await mode(b)]);
  // Reading stays free: the sharer's next page and the reader's own scrolling stay their own.
  await go(a, '/liedjes/' + dijk.id);
  await sheet(a, 'Dijkpad');
  await sleep(1500);
  check(await at(b, '/liedjes/' + zee.id, 500) && await sheet(b, 'Zeewind'), 'share: the sharer moving on does not move the reader');
  await go(b, '/setlijsten');
  await sleep(800);
  check(await at(a, '/liedjes/' + dijk.id, 500), 'share: the reader moving on does not move the sharer');

  // ---------- a busy device keeps its place and gets one tap ----------
  await go(b, '/liedjes');
  await at(b, '/liedjes');
  check(await b.until("const f=document.getElementById('sFind');if(!f||!f.offsetWidth)return false;f.focus();return document.activeElement===f"), 'busy: Pien is typing in the search field');
  await action(a, 'Deel dit nummer');
  check(await toastHas(b, 'Lars deelt Dijkpad') && await at(b, '/liedjes', 500) && !(await b.ev("return location.pathname.includes('/liedjes/')")), 'busy: a device that is typing keeps its place and gets the song as a notice', await b.ev('return location.pathname'));
  await b.ev("const x=[...document.querySelectorAll('#toast.act button')].find(x=>x.textContent.includes('Openen'));x?.click();return !!x");
  check(await at(b, '/liedjes/' + dijk.id) && await sheet(b, 'Dijkpad'), 'busy: Openen opens it');

  // ---------- from a phone's song page: ⋯ → Deel dit nummer ----------
  await go(a, '/liedjes/' + zee.id);
  await sheet(a, 'Zeewind');
  await b.click('#vSongs .objhead .objmore');
  check(await b.until("const x=document.querySelector('.pop [role=menuitem][data-a=samenShare]');return !!x?.offsetWidth&&x.textContent.includes('Deel dit nummer')"), 'phone: Deel dit nummer heads the song sheet (⋯, two taps)');
  if (shots) await b.shot(shots + '/songchoice-sheet-390.png');
  await b.click('.pop [role=menuitem][data-a=samenShare]');
  check(await at(a, '/liedjes/' + dijk.id) && await sheet(a, 'Dijkpad'), 'phone: sharing from the phone opens the song on the laptop');
  check(await toastHas(a, 'Pien deelt Dijkpad'), 'phone: the laptop says who shared it');
  check(await toastHas(b, 'Dijkpad staat open bij Lars'), 'phone: the phone reads who it reached');

  // ---------- on Podium: Dit liedje → Deel dit nummer ----------
  await go(b, '/setlijsten/' + set.id);
  check(await b.until("return !!document.querySelector('#lMain [data-a=playall]')"), 'podium: Pien opens Friday\'s set');
  await b.click('#lMain [data-a=playall]');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&stage.textContent.includes('Dijkpad')"), 'podium: Pien plays the set on Podium');
  await go(a, '/liedjes/' + zee.id);
  await sheet(a, 'Zeewind');
  await a.click('#sStage');
  check(await a.until("return !stage.hidden&&stage.textContent.includes('Zeewind')"), 'podium: Lars opens Zeewind on Podium');
  // S51: at a desk too, Deel dit nummer waits under Meer (two taps), as on a phone; the bar keeps what a glance between songs needs.
  check(await a.ev('return !stageShare.offsetWidth&&stageMore.offsetWidth>0'), 'podium: at desk width Deel dit nummer is under Meer, not in the bar (S51)');
  await a.click('#stageMore');
  check(await a.until("return stageShare.offsetWidth>0&&!stageShare.disabled&&stageShare.textContent.includes('Deel dit nummer')&&document.getElementById('stageDesk').matches(':popover-open')"), 'podium: Meer → Deel dit nummer at desk width (two taps)');
  if (shots) await a.shot(shots + '/songchoice-podium-1440.png');
  await a.click('#stageShare');
  check(await a.until("return !document.getElementById('stageDesk').matches(':popover-open')"), 'podium: the desk menu closes after sharing');
  check(await b.until("return stageQ.textContent.startsWith('2/2')&&stage.textContent.includes('Zeewind')"), 'podium: the set on the phone moves to that song', await b.ev('return [stageQ.textContent,stage.hidden]'));
  check(await toastHas(a, 'staat open bij Pien'), 'podium: the sharer reads who it reached in the stage bar');
  check(await mode(a) !== 'lead' && await mode(b) !== 'follow', 'podium: still no session after sharing from Podium');
  // Pien reads back in her own set; Lars's Podium stays where it is.
  await b.click('#stagePrev');
  check(await b.until("return stageQ.textContent.startsWith('1/2')"), 'podium: Pien turns back in her set on her own');
  await sleep(1000);
  check(await a.ev("return stage.textContent.includes('Zeewind')"), 'podium: the reader\'s turn does not move the sharer');
  // From the phone: Meer → Deel dit nummer; Lars's Podium alone changes to Dijkpad.
  await b.click('#stageMore');
  check(await b.until('return stageShare.offsetWidth>0'), 'podium: on a phone Deel dit nummer is under Meer (two taps)');
  if (shots) await b.shot(shots + '/songchoice-podium-390.png');
  await b.click('#stageShare');
  check(await a.until("return !stage.hidden&&stage.textContent.includes('Dijkpad')"), 'podium: Lars\'s Podium shows the shared song', await a.ev('return stage.textContent.slice(0,80)'));
  check(await toastHas(b, 'Dijkpad staat open bij Lars'), 'podium: the phone reads who it reached');
  for (const p of [a, b]) await offStage(p);
}
