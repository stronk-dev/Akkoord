import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { docEntry, docxText, odtText, docFormat, withHead } from './doctext.ts';
import { isChordLine } from './chord.ts';
import { readBulk } from './bulk.ts';
import { unzip } from '../app/zip.ts';

const fixture = (f: string) => new Uint8Array(readFileSync(new URL('../../../testdata/bulk/' + f, import.meta.url)));
const want = readFileSync(new URL('../../../testdata/bulk/havenlicht.txt', import.meta.url), 'utf8');

async function body(name: string): Promise<string> {
  const z = await unzip(fixture(name));
  const e = z.entries.find(x => x.name === docEntry(name));
  assert.ok(e, 'entry ' + docEntry(name));
  const xml = new TextDecoder().decode(e.data);
  return name.endsWith('.odt') ? odtText(xml) : docxText(xml);
}

test('a Word file: paragraphs as lines, chord columns kept', async () => {
  assert.equal(await body('havenlicht.docx'), want);
});

test('an OpenDocument file: the same text', async () => {
  assert.equal(await body('havenlicht.odt'), want);
});

test('the text goes through the importer as a chords-over-lyrics song', async () => {
  const s = readBulk('havenlicht.txt', withHead(await body('havenlicht.docx'), isChordLine));
  assert.equal(s.title, 'Havenlicht');
  assert.equal(s.artist, 'Voorbeeldband');
  assert.deepEqual(s.sections, ['Couplet 1', 'Refrein']);
  assert.match(s.body, /^G {14}D\nLangs de kade brandt het licht$/m);
  assert.equal(docFormat('x.odt'), 'ODT');
  assert.equal(docFormat('x.DOCX'), 'Word');
  assert.equal(docEntry('x.doc'), null);
});

test('Word: tabs, breaks, entities, tracked deletions and field codes', () => {
  const xml = '<w:document><w:body>'
    + '<w:p><w:r><w:t>C</w:t></w:r><w:r><w:tab/><w:t>G</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t xml:space="preserve">Zon &amp; zee </w:t></w:r><w:del><w:r><w:delText>weg</w:delText></w:r></w:del><w:r><w:t>&#233;&#x20AC;</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>een</w:t><w:br/><w:t>twee</w:t></w:r></w:p>'
    + '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>slot</w:t></w:r></w:p>'
    + '</w:body></w:document>';
  assert.equal(docxText(xml), 'C       G\nZon & zee é€\neen\ntwee\nslot\n');
});

test('ODT: text:s counts, tabs, line breaks, notes left out, white space collapsed', () => {
  const xml = '<office:document-content><office:body><office:text>'
    + '<text:h>Titel</text:h>'
    + '<text:p>Am<text:s text:c="6"/>F</text:p>'
    + '<text:p>regel   met<text:note><text:note-body><text:p>voetnoot</text:p></text:note-body></text:note> <text:span>span</text:span></text:p>'
    + '<text:p/>'
    + '<text:p>a<text:tab/>b<text:line-break/>c</text:p>'
    + '</office:text></office:body></office:document-content>';
  assert.equal(odtText(xml), 'Titel\nAm      F\nregel met span\n\na       b\nc\n');
});

test('the head: title and artist only when they stand apart', () => {
  assert.equal(withHead('Zomer\n\n[Couplet]\nla\n', isChordLine), 'Title: Zomer\n\n[Couplet]\nla\n');
  assert.equal(withHead('Title: Al\nZomer\n', isChordLine), 'Title: Al\nZomer\n');
  assert.equal(withHead('G  D\nla la\n', isChordLine), 'G  D\nla la\n', 'chords first: no title');
  assert.equal(withHead('eerste regel\ntweede regel\nderde regel\n', isChordLine), 'eerste regel\ntweede regel\nderde regel\n', 'lyrics that run on: no title');
});
