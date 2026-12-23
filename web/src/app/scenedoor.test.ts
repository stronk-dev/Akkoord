import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sceneDoorHtml } from './scenedoor.ts';

test('signed-out Scene: the public pages that are on, and always a way in', () => {
  const all = sceneDoorHtml({ agenda: true, listen: true });
  assert.match(all, /href="\/uitagenda" id="scDoorAgenda"/);
  assert.match(all, /href="\/luisteren" id="scDoorListen"/);
  assert.match(all, /id="scDoorLogin"/);
  assert.match(all, /href="\/aanvragen\?muzikant=1"/);
  const none = sceneDoorHtml({});
  assert.doesNotMatch(none, /scDoorAgenda|scDoorListen/);
  assert.match(none, /id="scDoorLogin"/);
  assert.doesNotMatch(sceneDoorHtml({ agenda: true }), /scDoorListen/);
});

test('signed-out Scene: the place name and intro, escaped', () => {
  const h = sceneDoorHtml({ name: 'Café <De Rits>', intro: 'Elke donderdag "open" jam', agenda: true });
  assert.match(h, /Café &lt;De Rits&gt;/);
  assert.match(h, /Elke donderdag &quot;open&quot; jam/);
  assert.doesNotMatch(h, /<De Rits>/);
  assert.doesNotMatch(sceneDoorHtml({ name: '  ' }), /sceneDoor\.titleHouse|undefined/);
});
