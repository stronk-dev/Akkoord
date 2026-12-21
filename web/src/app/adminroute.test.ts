import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminRoute, tabs, views } from './adminroute.ts';

function destination(search:string) {
  const {tab, view} = adminRoute(search);
  return [tab,view].filter(Boolean).join('/');
}

test('operator navigation gives each job one home on desktop and phone', () => {
  for (const [tab] of tabs) {
    for (const [view] of views[tab] || [['']]) {
      assert.equal(destination('?tab='+tab+'&view='+view), [tab,view].filter(Boolean).join('/'));
    }
  }
  assert.equal(destination('?tab=inrichten'), 'inrichten/liedjes');
  assert.equal(destination('?tab=bewaken'), 'bewaken/status');
  assert.equal(destination('?tab=mensen'), 'mensen/accounts');
  assert.equal(destination('?tab=moderatie'), 'moderatie/meldingen');
  assert.equal(destination('?tab=constructor'), 'overzicht');
  assert.equal(destination('?tab=mensen&focus=__proto__'), 'mensen/accounts');
});

test('notifications and old bookmarks keep the intended section', () => {
  const routes = {
    'tab=server&view=overdragen': 'inrichten/overdragen',
    'tab=server&focus=admHealth': 'bewaken/status',
    'tab=server&focus=admDisk-media': 'bewaken/status',
    'tab=server&focus=admBackup': 'bewaken/status',
    'tab=server&focus=admJobs&kind=parts': 'bewaken/taken',
    'tab=machines&jobs=failed': 'bewaken/taken',
    'tab=machines&focus=admRuns&machine=app': 'bewaken/taken',
    'tab=server&focus=admMailBox': 'inrichten/email',
    'tab=server&focus=admFWBox': 'inrichten/video',
    'tab=server&focus=admAccess': 'toelaten',
    'tab=overzicht&focus=admPauses': 'toelaten',
    'tab=server&focus=admAgendaBox': 'publiek/agenda',
    'tab=publiek&focus=admDiscoverBox': 'publiek/luisteren',
    'tab=server&focus=admCoversBox': 'publiek/covers',
    'tab=overzicht&focus=admNotice': 'publiek/informatie',
    'tab=server&focus=admPushBox': 'inrichten/meldingen',
    'tab=server&focus=admPartPolicy&band=4': 'inrichten/partijen',
    'tab=server&focus=admDiscovery': 'inrichten/liedjes',
    'tab=server&focus=admSpotify': 'inrichten/spotify',
    'tab=inrichten&focus=admSpotifyKeys': 'inrichten/spotify',
    'tab=mensen&view=aanvragen&category=open&focus=admReqs': 'toelaten/aanvragen',
    'tab=mensen&view=uitnodigingen': 'toelaten/uitnodigingen',
    'tab=aanvragen': 'toelaten/aanvragen',
    'tab=beheerders': 'mensen/accounts',
    'tab=moderatie&view=problemen': 'bewaken/problemen',
    'tab=toelaten&view=toegangslijst&category=allowed&page=3&q=Band': 'toelaten/toegangslijst',
  };
  for (const [search, expected] of Object.entries(routes)) {
    assert.equal(destination(search), expected, search);
    assert.equal(adminRoute(search).params.toString(), search);
  }
});
