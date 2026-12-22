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
  const f = fileText(sheet, 'https://akkoord.example');
  assert.ok(f.endsWith(sheet.armor) && f.includes(sheet.code) && f.includes(sheet.check) && !/recsheet\./.test(f));
  const open = recoveryPart({ files: sheet.files });
  assert.ok(open.includes('data-recovery-print') && open.includes('data-recovery-form') && !/recsheet\./.test(open));
  const kept = recoveryPart({ files: [], confirmed_at: 1798000000, by: 'Anna' });
  assert.ok(kept.includes('Anna') && !kept.includes('data-recovery-print') && kept.includes('admin backup recovery'));
});
