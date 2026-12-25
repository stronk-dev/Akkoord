// The recovery sheet in four languages (E20): every word comes from the
// catalogue, the code prints in two lines of groups, the check code and the
// restore line are on it, and the file carries the armoured bundle intact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage, LANGS, type Dict } from './i18n.ts';
import { sheetHtml, fileText, recoveryPart } from './recoverysheet.ts';

const cat = (l:string) => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8')) as Dict;
const sheet = { key_id: '0123456789abcdef', created: 1798000000, files: ['backup.key', 'provider.key', 'storage/config.json', 'storage/keys/k1.key', 'media/.urlkey'],
  code: 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789-ABCD-EFGH-JKMN-PQRS-TV00-WXYZ', check: 'K7Q-M2P',
  armor: '-----BEGIN AKKOORD RECOVERY-----\nAAAA\n-----END AKKOORD RECOVERY-----\n' };

for (const l of LANGS) test(`the sheet in ${l}`, () => {
  const c = cat(l);
  useLanguage(l, c, cat('en'));
  for (const k of Object.keys(cat('nl')).filter(k => k.startsWith('recsheet.'))) assert.ok(c[k]?.trim(), `${l}: ${k}`);
  const h = sheetHtml(sheet, 'https://akkoord.example');
  assert.ok(!/recsheet\./.test(h), 'no raw key');
  assert.match(h, new RegExp(`lang="${l}"`));
  assert.ok(h.includes('ABCD EFGH JKMN PQRS TVWX YZ01 2345<br>6789 ABCD EFGH JKMN PQRS TV00 WXYZ'), 'two lines of seven groups');
  assert.ok(h.includes('K7Q-M2P') && h.includes(`-code &#34;${sheet.code}&#34;`) && h.includes('media/.urlkey'));
  assert.ok(h.includes(c['recsheet.title'].replace('&', '&amp;')));
  // The real restore leads (OPR-1): the browser page on this server's own
  // address, then -in-place and its Docker form; -to is only the drill.
  assert.ok(h.includes('https://akkoord.example/herstel'), 'the browser page');
  assert.ok(h.includes('-in-place -data') && h.includes('docker compose run --rm --entrypoint akkoord akkoord admin backup restore -dir /backup'), 'in place and Docker');
  assert.ok(h.indexOf('/herstel') < h.indexOf('-in-place') && h.indexOf('-in-place') < h.indexOf('-to '), 'the drill comes last');
  assert.ok(!h.includes('-key backup.key'), 'never backup.key, lost with the host');
  assert.ok(sheetHtml({...sheet, public_url: 'https://band.example'}, 'http://localhost:8080').includes('https://band.example/herstel'), 'the server\'s own address');
  const f = fileText(sheet, 'https://akkoord.example');
  assert.ok(f.endsWith(sheet.armor) && f.includes(sheet.code) && f.includes(sheet.check) && !/recsheet\./.test(f));
  assert.ok(f.includes('https://akkoord.example/herstel') && f.includes('-in-place') && f.includes('--entrypoint akkoord') && !/<\/?code>/.test(f), 'the file teaches the same restore, as plain text');
  const open = recoveryPart({ files: sheet.files });
  assert.ok(open.includes('data-recovery-print') && open.includes('data-recovery-form') && !/recsheet\./.test(open));
  const kept = recoveryPart({ files: [], confirmed_at: 1798000000, by: 'Anna' });
  assert.ok(kept.includes('Anna') && !kept.includes('data-recovery-print') && kept.includes('admin backup recovery'));
});
