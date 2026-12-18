import test from 'node:test';
import assert from 'node:assert/strict';
import {addSources,sameTrack,identify,trackURL,linksFor,safeURL,coverURL} from './discovery.ts';
import {parseSong} from './parse.ts';
const base={title:'Grijze middag',artist:'Juni',album:'De overkant',duration:211,source:'Lokale catalogus'};
const video='https://www.youtube.com/watch?v=a234567890b';
const track='https://open.spotify.com/track/1a2b3c4d5e6f7g8h9i0jkl';
const cover='https://coverartarchive.org/release/12345678-1234-1234-1234-123456789012/front';
test('pair recording data only with a unique, compatible recording',()=>{
  const candidate={...base,duration:210};
  assert.equal(identify(base,[candidate]),candidate);
  assert.equal(identify(base,[candidate,base]),undefined);
  for(const x of [{artist:'Juli'},{title:'Grijze middag (live)'},{duration:217},{duration:0},{album:'Andere kant'}])
    assert.equal(sameTrack(base,{...base,...x}),false);
  assert.equal(sameTrack({...base,isrc:'A'},{...base,isrc:'B'}),false);
});
test('lookup strips paste tracking data and rejects non-media input',()=>{
  assert.equal(trackURL(video+'&list=private&si=token'),video);
  assert.equal(trackURL(track+'?si=token'),track);
  assert.equal(trackURL('https://youtu.be/a234567890b?t=24'),video);
  for(const value of ['javascript:alert(1)','https://example.com/abc\nKey: A','https://foo@open.spotify.com/track/abc'])assert.equal(safeURL(value),'');
  assert.equal(trackURL('https://example.com?v=a234567890b'),'');
  assert.equal(coverURL(cover+'?x=3'),'');
});
test('adding sources preserves existing links and sheet, without duplicate video variants',()=>{
  const original='Title: Grijze middag\nArtist: Juni\nLink: '+video+'&t=42\n\n[Couplet]\nG   D\nOp de dijk\n';
  const augmented=addSources(original,[video,track],cover);
  assert.equal(parseSong(augmented).meta.link,video+'&t=42\n'+track);
  assert.equal(parseSong(augmented).meta.cover,cover);
  assert.deepEqual(parseSong(augmented).sections,parseSong(original).sections);
  assert.equal(addSources(augmented,[track],cover),augmented);
  assert.deepEqual(linksFor({...base,youtube:video,spotify:track},video),[track]);
});
