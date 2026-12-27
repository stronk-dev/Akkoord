import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abuseHtml, listStatus, LAYERS, type AbuseView } from './adminabuse.ts';

const view = (over:Partial<AbuseView> = {}):AbuseView => ({
  now: 1_800_000_000, counts: {disposable:{day:2,week:5}, rate:{day:0,week:1}}, bans: [],
  disposable: {on:false,size:0}, tor: {on:false,size:0}, mx: false, vendored: 11752, allow: [],
  public_hourly: 20, worked_hourly: 60,
  limits: {per_hour:5,per_day:20,public_min:5,public_max:500,worked_min:10,worked_max:1000}, ...over,
});

test('Afgeweerd counts every layer for a day and a week', () => {
  const html = abuseHtml(view());
  for (const [k] of LAYERS) assert.match(html, new RegExp(`data-layer="${k}"`));
  assert.match(html, /data-layer="disposable"><th scope="row">Tijdelijk e-mailadres \(lijst\)<\/th><td>2<\/td><td>5<\/td>/);
  assert.match(html, /data-bans-none/);
  assert.doesNotMatch(html, /name="(disposable_fetch|tor_fetch|mx)" checked/, 'the three switches are off by default');
});

test('a ban shows its address, reason and Opheffen; the allow list is escaped', () => {
  const html = abuseHtml(view({bans:[{key:'2001:db8:1:2::/64', reason:'trap', since:1, until:1_800_003_600, step:2}], allow:['<x>.nl']}));
  assert.match(html, /data-ban="2001:db8:1:2::\/64"/);
  assert.match(html, /Tastte de server af/);
  assert.match(html, /2e keer/);
  assert.match(html, /data-lift="2001:db8:1:2::\/64">Opheffen/);
  assert.match(html, /&lt;x&gt;\.nl/);
});

test('a list says when it was fetched, how many, that it failed or that it is stale', () => {
  assert.equal(listStatus({on:false,size:0}, 'domains'), '');
  assert.match(listStatus({on:true,size:0}, 'domains'), /Nog niet opgehaald/);
  assert.match(listStatus({on:true,size:1234,fetched:1_800_000_000}, 'domains'), /Opgehaald .* domeinen extra/);
  assert.match(listStatus({on:true,size:200,fetched:1_800_000_000,stale:true}, 'addresses'), /200 adressen.*Ouder dan 7 dagen/s);
  assert.match(listStatus({on:true,size:0,cause:'http'}, 'domains'), /Ophalen lukte niet: antwoordde met een foutcode\./);
});
