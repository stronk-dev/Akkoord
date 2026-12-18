import test from 'node:test';
import assert from 'node:assert/strict';
import {addSources,sameTrack,identify,trackURL,linksFor,safeURL,coverURL,deezerID,deezerURL,isrcOf,mbidOf,songIDs,noLookup} from './discovery.ts';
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
test('Deezer links are stored canonical and never with tracking data',()=>{
  const deezer='https://www.deezer.com/track/3135556';
  for(const raw of [deezer,'https://www.deezer.com/nl/track/3135556?utm_source=x','https://deezer.com/en/track/3135556/'])assert.equal(trackURL(raw),deezer);
  for(const raw of ['https://www.deezer.com/album/3135556','http://www.deezer.com/track/3135556','https://deezer.page.link/abc','https://evil.example/deezer.com/track/1'])assert.equal(deezerID(raw),0);
  assert.equal(deezerURL(0),'');
  assert.deepEqual(linksFor({...base,deezer:3135556},deezer+' · studio'),[]);
  assert.deepEqual(linksFor({...base,deezer:3135556,spotify:track},''),[track,deezer]);
  const added=addSources('Grijze middag\n\n[A]\nG\n',[deezer],'');
  assert.match(added,/^Link: https:\/\/www\.deezer\.com\/track\/3135556$/m);
});
test('a song carries its provider ids in its text',()=>{
  assert.equal(isrcOf('nl-xyz-26-00001'),'NLXYZ2600001');
  assert.equal(isrcOf('NLXYZ26000'),'');
  assert.equal(mbidOf('AAAAAAAA-bbbb-cccc-dddd-eeeeeeeeeeee'),'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  const song=parseSong(['Grijze middag','ISRC: NL-XYZ-26-00001','MusicBrainz: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    'Link: '+video+' · live','Link: https://www.youtube.com/watch?v=zzzzzzzzzzz','Link: '+track,'Link: https://www.deezer.com/track/77','','[A]','G'].join('\n'));
  assert.deepEqual(songIDs(song),{isrc:'NLXYZ2600001',mbid:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',youtube:'a234567890b',spotify:'1a2b3c4d5e6f7g8h9i0jkl',deezer:77});
  assert.equal(noLookup(song),false);
  assert.equal(noLookup(parseSong('Eigen nummer\nBronnen: geen\n\n[A]\nG')),true);
  assert.deepEqual(songIDs(parseSong('Eigen nummer\nISRC: onbekend\n\n[A]\nG')),{});
});
