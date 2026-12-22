import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, next, lostOutput, reasonOf, stopsWhole, sdkReason, previewOffer, viaLine, fallbackNote, Interp, deviceKind, orderDevices, keepPick, type PlayCtx } from './spotifyplay.ts';

const ON: PlayCtx = { linked: true, granted: true, on: true, pref: 'auto', mobile: false, track: true };

test('plan: the embed only, unless linked, granted, switched on and a track', () => {
  assert.deepEqual(plan(ON), ['sdk', 'connect', 'embed']);
  for (const k of ['linked', 'granted', 'on', 'track'] as const) assert.deepEqual(plan({ ...ON, [k]: false }), ['embed'], k);
});

test('plan: the device choice, and Automatisch on a phone', () => {
  assert.deepEqual(plan({ ...ON, pref: 'browser' }), ['sdk', 'connect', 'embed']);
  assert.deepEqual(plan({ ...ON, pref: 'app' }), ['connect', 'embed']);
  assert.deepEqual(plan({ ...ON, mobile: true }), ['connect', 'embed']);
  assert.deepEqual(plan({ ...ON, mobile: true, pref: 'browser' }), ['sdk', 'connect', 'embed']);
});

test('next: SDK → Connect → embed; no Premium or consent goes straight to the embed', () => {
  const p = plan(ON);
  assert.deepEqual(next(p, 'sdk', 'sdk'), ['connect', 'embed']);
  assert.deepEqual(next(next(p, 'sdk', 'sdk'), 'connect', 'down'), ['embed']);
  assert.deepEqual(next(p, 'sdk', 'premium'), ['embed']);
  assert.deepEqual(next(p, 'sdk', 'consent'), ['embed']);
  assert.deepEqual(next(p, 'connect', 'relink'), ['embed']);
  // Spotify refusing this account (off the user list, a bare 403, the app
  // owner without Premium) stops every whole-song way: the next fails the same.
  assert.deepEqual(next(p, 'sdk', 'plek'), ['embed']);
  assert.deepEqual(next(p, 'sdk', 'refused'), ['embed']);
  assert.deepEqual(next(p, 'sdk', 'owner'), ['embed']);
  assert.deepEqual(next(['embed'], 'embed', 'down'), ['embed']);
});

test('next: no active device keeps Connect (open Spotify, then again)', () => {
  assert.deepEqual(next(['connect', 'embed'], 'connect', 'device'), ['connect', 'embed']);
});

test('reasonOf and sdkReason: server keys and SDK events', () => {
  assert.equal(reasonOf({ error: 'premium', premium: true }, 403), 'premium');
  assert.equal(reasonOf({ device: true }, 409), 'device');
  assert.equal(reasonOf(null, 0), 'down');
  assert.equal(reasonOf({}, 502), 'unknown');
  assert.equal(sdkReason('account_error'), 'premium');
  assert.equal(sdkReason('authentication_error'), 'consent');
  assert.equal(sdkReason('initialization_error'), 'sdk');
});

test('previewOffer: link first, then the switch, then the consent', () => {
  const s = { enabled: true, state: 'none', granted: false, on: true, track: true };
  assert.equal(previewOffer(s), 'link');
  assert.equal(previewOffer({ ...s, state: 'expired' }), 'link');
  assert.equal(previewOffer({ ...s, state: 'linked', on: false }), 'switch');
  assert.equal(previewOffer({ ...s, state: 'linked' }), 'grant');
  assert.equal(previewOffer({ ...s, state: 'linked', granted: true }), '');
  assert.equal(previewOffer({ ...s, enabled: false }), '');
  assert.equal(previewOffer({ ...s, track: false }), '');
});

test('viaLine and fallbackNote: plain Dutch', () => {
  assert.equal(viaLine('sdk'), 'Speelt via Spotify in deze browser');
  assert.equal(viaLine('connect', 'Testtelefoon'), 'Speelt via Spotify op Testtelefoon');
  assert.match(fallbackNote('premium'), /Premium/);
});

test('Interp: runs on between polls, a seek holds against an older answer', () => {
  let now = 0;
  const c = new Interp(() => now);
  c.poll(10, true, 0);
  now = 500; assert.equal(c.time(), 10.5);
  c.set(60, true, 1500);
  c.poll(11, true, 400); // asked before the seek: ignored
  assert.equal(c.time(), 60);
  now = 2500; c.poll(62, true, 2100);
  assert.equal(c.time(), 62);
  c.poll(62, false, 2600); now = 4000;
  assert.equal(c.time(), 62);
});

test('Connect first reports the chosen speaker and then loses it or changes track',()=>{
  const playing={active:true,track:'one',device:'Speaker'};
  assert.equal(lostOutput('one','',playing),false);
  assert.equal(lostOutput('one','Speaker',playing),false);
  assert.equal(lostOutput('one','Speaker',{active:false}),true);
  assert.equal(lostOutput('one','Speaker',{...playing,device:'Headphones'}),true);
  assert.equal(lostOutput('one','Speaker',{...playing,track:'two'}),true);
});

test('reasonOf: a refusal is never "Spotify does not answer"', () => {
  assert.equal(reasonOf({ error: 'refused', refused: true }, 403), 'refused');
  assert.equal(reasonOf({ error: 'owner', owner: true }, 403), 'owner');
  assert.equal(reasonOf({ error: 'plek', plek: true }, 403), 'plek');
  assert.ok(stopsWhole('refused') && stopsWhole('owner') && !stopsWhole('down') && !stopsWhole('device'));
});

test('the Connect device picker: kinds, order, and a pick that went stale', () => {
  assert.equal(deviceKind('Computer'), 'computer');
  assert.equal(deviceKind('Smartphone'), 'smartphone');
  assert.equal(deviceKind('CastAudio'), 'speaker');
  assert.equal(deviceKind('TV'), 'tv');
  assert.equal(deviceKind('Automobile'), 'other');
  const d = (id: string, active = false, restricted = false) => ({ id, name: id, type: 'speaker', active, restricted });
  assert.deepEqual(orderDevices([d('tv', false, true), d('lap'), d('spk', true), d('pc')]).map(x => x.id), ['spk', 'lap', 'pc', 'tv']);
  const pick = { id: 'spk01', name: 'Woonkamer' };
  assert.equal(keepPick(pick, { active: true, device: 'Woonkamer' }), true);
  assert.equal(keepPick(pick, { active: false }), true);
  assert.equal(keepPick(pick, { active: true, device: 'Werklaptop' }), false, 'moved in the Spotify app: the pick is not shown as fact');
  assert.equal(keepPick(null, { active: true, device: 'Woonkamer' }), false);
});

test('EndWatch: a song that stops at its end counts once; a pause or an early stop never', async () => {
  const { EndWatch } = await import('./spotifyplay.ts');
  const w = new EndWatch();
  assert.equal(w.see(0, null, true), false);
  assert.equal(w.see(210, 215, true), false);
  assert.equal(w.see(214.2, 215, true), false);
  assert.equal(w.see(0, 215, false), true, 'Spotify reports 0 after the end');
  assert.equal(w.see(0, 215, false), false, 'only once');
  w.see(100, 215, true);
  assert.equal(w.see(100, 215, false), false, 'stopped halfway: not the end');
  w.see(213, 215, true); w.reset();
  assert.equal(w.see(213, 215, false), false, 'the member paused');
  w.see(5, null, true);
  assert.equal(w.see(5, null, false), false, 'length unknown');
});
