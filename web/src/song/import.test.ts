import test from 'node:test';
import assert from 'node:assert/strict';
import { combine, planImport, readImport, savedVocals, timingDraft } from './import.ts';
import { parseSong, arranged } from './parse.ts';
import { tokenize } from './chord.ts';

const lrc = '[ti:Hemel]\n[ar:De testen]\n[length:3:16]\n[offset:100]\n[00:04.10][00:24.10]<00:04.10>Rood <00:05.00>licht\n[00:12.10]De maanfiets rijdt\n[00:33.10]Vleugels van papier';
const chart = 'Title: Hemel\nArtist: De testen\nKey: Am\nOrder: Intro, Couplet, Refrein, Couplet, Refrein, Solo\n\n[Intro]\nG\n[Couplet]\nAm C\n[Refrein]\nG D\n[Solo]\nC\ne|--0-3--|';

test('timed imports handle offsets, repeated stamps and grouping', () => {
  const d = readImport(lrc);
  assert.deepEqual(d.cues.map(c=>c.at),[4,12,24,33]);
  assert.equal(d.duration,'3:16');
  assert.equal(d.cues[0].text,'Rood licht');
  assert.equal(d.artist,'De testen');
  assert.match(d.body,/\[Zang 1 @0:04\]/);
  assert.equal(readImport(JSON.stringify({syncedLyrics:lrc,trackName:'Hemel',duration:196})).body,d.body);
});

test('each sung occurrence receives its own lines while instrumental parts survive', () => {
  const body = combine(chart,readImport(lrc)), song = parseSong(body);
  assert.deepEqual(song.warnings,[]);
  assert.deepEqual(arranged(song).map(x=>x.name),['Intro','Couplet','Refrein','Couplet 2','Refrein 2','Solo']);
  assert.deepEqual(arranged(song).map(x=>x.at),[undefined,4,12,24,33,undefined]);
  assert.equal(song.meta.key,'Am');
  assert.match(body,/Am   C\nRood licht/);
  assert.match(body,/\[Solo\]\nC\ne\|--0-3--\|/);
  assert.throws(()=>combine(body,readImport(lrc)),/al tekst/);
});

test('chord sheets, plain lyrics, malformed data and bracketed vocal text',()=>{
  assert.equal(readImport(chart).body,chart);
  assert.equal(readImport('{title: Hemel}\n[Am]Zilver [C]licht').format,'ChordPro');
  assert.match(readImport('Rood licht\nDe maanfiets rijdt\n\nWolken boven ons','Test.txt').body,/Title: Test[\s\S]*\[Zang 2\]/);
  assert.throws(()=>readImport('{"id":2}'),/Geen liedtekst/);
  assert.throws(()=>readImport('invalid','test.lrc'),/tijdcodes/);
  assert.throws(()=>readImport('[0:04.00]Zang\nRest'),/tijdcode/);
  assert.throws(()=>readImport('x'.repeat(205000)),/200 kB/);
  const out=readImport('[00:02.30][een particuliere regel]\n[00:08.1]De fiets');
  assert.ok(!out.body.includes('[een particuliere regel]'));
  assert.ok(!out.title.includes('particuliere'));
  assert.throws(()=>combine(chart,readImport('Eén regel')),/Onvoldoende/);
});

test('repeat markers expand across vocal lines without dropping bars', () => {
  const song = combine('Title: Hemel\n[Couplet]\n| Am | G D | x2', readImport(lrc));
  const lines = parseSong(song).sections[0].lines;
  // Untimed lines: after the pickup "De", spread over the stressed syllables (place.ts, stress.ts).
  assert.deepEqual(lines.map(l=>l.kind==='pair' && l.chords.trim()), ['| Am |','|    G         D |','| Am |','| G            D |']);
  assert.doesNotMatch(song,/x2/);
});

test('early lyrics stay inside the song and expansion is bounded', () => {
  const parsed = parseSong(readImport('Rood - licht\n[Refrein]\nG C\nWielen draaien').body);
  assert.equal(parsed.artist,'');
  assert.equal(parsed.title,'Nieuw liedje');
  assert.equal(parsed.sections[0].lines[0].kind,'lyric');
  assert.throws(()=>readImport('[0:04]'.repeat(20)+'a'.repeat(12000)),/te groot/);
});

test('transfer line times only on matching lyrics in play order, keeping manual spacing and stamps',()=>{
  const text='Title: Pad\nOrder: Hook, B, Hook, Slot\nVocal parts: Hook, B, Slot\n[Hook @0:02 @0:22]\nG      B\nRood   licht!\n[B]\nDe maanfiets rijdt\n[Slot]\nVleugels van papier\n';
  const d=readImport(lrc);
  const draft=timingDraft(text,d)!;
  assert.deepEqual(savedVocals(draft).cues[0].words,[{col:0,offset:0},{col:5,offset:.9}]);
  assert.equal(draft.replace(/^Word times: .*\n/m,''),text.replace('[Hook','Line times: 4 12 24 33\n[Hook'));
  assert.equal(timingDraft(draft,d),undefined);
  assert.equal(timingDraft(draft.replace('4 12','2 8'),d),draft);
  for (const other of [text.replace('licht','vuur'),text.replace('Hook, B','B, Hook'),text.replace('licht!','licht!\nExtra regel'),
    'Duration: 4:00\n'+text,text.replace('Rood   licht','Roodlicht')]) assert.equal(timingDraft(other,d),undefined);
  assert.equal(timingDraft(text,readImport('Rood licht')),undefined);
});

test('unused alternatives survive import without being added to play order',()=>{
  const alt='[Alternatief]\n> alleen akoestisch\nDmaj7     Em7\nEen lange nacht\ne|--1-0--|';
  const before=chart.replace('[Refrein]',alt+'\n[Refrein]');
  const song=combine(before,readImport(lrc));
  assert.ok(song.includes(alt));
  assert.equal(arranged(parseSong(song)).length,6);
  assert.throws(()=>combine(before.replace('Intro,','Onbekend,'),readImport(lrc)),/speelvolgorde/);
});

test('short and crowded bars survive import, timing transfer and local reflow across repeated parts',()=>{
  for (const repeats of [1,3,12]) for (const rows of [1,3,10]) for (const bars of [1,4,12]) {
    const symbols=['C','Bbmaj7','C/E','A7sus4','Em','F#','Dm7','G'];
    const seq=Array.from({length:bars},(_,i)=>symbols[i%symbols.length]);
    const header='Title: Test\nC x32010\nOrder: '+Array(repeats).fill('Couplet').join(', ')+', Slot\n';
    const before=header+'[Couplet]\n| '+seq.join(' | ')+' |\n[Slot]\ne|--0-3--|\n[Reserve]\n> Alleen bij toegift\nG6';
    const raw=Array.from({length:repeats*rows},(_,i)=>['Mee','Op de fiets','Zo ver als de wind ons draagt','Weg over het plein'][i%4]+' '+i);
    const timed=readImport(raw.map((s,i)=>'['+Math.floor(i/15)+':'+String(i%15*4).padStart(2,'0')+']'+s).join('\n'));
    const draft=combine(before,readImport(raw.join('\n')));
    const proposed=timingDraft(draft,timed)!;
    assert.equal(proposed.replace(/^Line times: .*\n/m,''),draft);
    const done=planImport(proposed,savedVocals(proposed),{replace:true}).body;
    assert.deepEqual(savedVocals(done).cues.map(c=>c.text),raw);
    assert.ok(done.includes('[Reserve]\n> Alleen bij toegift\nG6'));
    const song=parseSong(done);
    assert.equal(song.grips.length,1);
    const chords=arranged(song).flatMap(s=>s.lines.flatMap(l=>l.kind==='pair'||l.kind==='chords'
      ? tokenize(l.chords).filter(t=>t.chord).map(t=>t.text) : []));
    assert.deepEqual(chords,Array(repeats).fill(seq).flat());
  }
});
