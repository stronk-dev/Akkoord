import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanReleaseTitle, matchReleaseSong} from './releasetitle.ts';

test('a release title comes from the music, without track, version or mastering suffixes',()=>{
  for(const [file,title] of [
    ['01 - Lichtjaar (master) 24bit.wav','Lichtjaar'],
    ['zondagmiddag_demo_v3_FINAL.wav','Zondagmiddag'],
    ['02. café_du_Nord [mix 2].FLAC','Café du Nord'],
    ['01 - 99 Luftballons.wav','99 Luftballons'],
    ['7 dagen.mp3','7 dagen'],
    ['Master of ceremonies.wav','Master of ceremonies'],
    ['demo.wav','Demo'],
    ['Zee (live in Rotterdam).ogg','Zee (live in Rotterdam)'],
    ['iK hoor JE.m4a','IK hoor JE'],
  ]) assert.equal(cleanReleaseTitle(file),title,file);
});
test('propose one exact song after folding accents and spacing, never choose between versions',()=>{
  const songs=[{id:7,title:'Café   du Nord'},{id:4,title:'Lichtjaar'}];
  assert.equal(matchReleaseSong(' cafe du nord ',songs),7);
  assert.equal(matchReleaseSong('Licht',songs),undefined);
  assert.equal(matchReleaseSong('Lichtjaar',[...songs,{id:5,title:'lichtjaar'}]),undefined);
  assert.equal(matchReleaseSong('',[{id:1,title:''}]),undefined);
});
