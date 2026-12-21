import { test } from 'node:test';
import assert from 'node:assert/strict';
import {mediaURL,playlist,variants,UnsupportedMedia} from './watchhls.ts';

test('nested media paths carry only the current grant and never change edge',()=>{
  const entry='https://edge.test/root/index.m3u8?fwjwt=short';
  const sub=mediaURL(entry,entry,'low/media.m3u8?track=2');
  assert.equal(sub,'https://edge.test/root/low/media.m3u8?track=2&fwjwt=short');
  assert.equal(mediaURL(entry,sub,'segment.m4s?fwjwt=old'),'https://edge.test/root/low/segment.m4s?fwjwt=short');
  for(const path of ['//other.test/x','http://edge.test/y','https://a@edge.test/z','blob:https://edge.test/1','data:,test'])assert.throws(()=>mediaURL(entry,sub,path));
});
test('CMAF separates the default audio rendition from the video track',()=>{
  const master=`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Left, right",DEFAULT=YES,URI="sound.m3u8"
#EXT-X-STREAM-INF:AUDIO="aud",CODECS="avc1.4D401F,mp4a.40.2",BANDWIDTH=200000
video.m3u8`;
  assert.deepEqual(variants(master),[[{path:'video.m3u8',mime:'video/mp4; codecs="avc1.4D401F"'},{path:'sound.m3u8',mime:'audio/mp4; codecs="mp4a.40.2"'}]]);
});
test('the live window advances by sequence and replays retain segment timing',()=>{
  const list=`#EXTM3U
#EXT-X-MEDIA-SEQUENCE:43
#EXT-X-MAP:URI="init.m4s"
#EXTINF:2.5,
a.m4s
#EXTINF:1,
b.m4s`;
  const live=playlist(list);
  assert.equal(live.end,false);
  assert.deepEqual(live.parts[1],{map:'init.m4s',path:'b.m4s',sequence:44,duration:1,start:2.5});
  const replay=playlist(list+'\n#EXT-X-ENDLIST');
  assert.equal(replay.end,true);
  assert.equal(replay.duration,3.5);
  assert.throws(()=>playlist('#EXTM3U\n#EXTINF:1,\na.ts'),UnsupportedMedia);
});
