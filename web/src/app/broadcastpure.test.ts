import {test} from 'node:test';
import assert from 'node:assert/strict';
import {liveBand,liveScope,clock,retryDelay,clipDefaults,partAt,mediaPositionURL,encoderFields,networkHealth} from './broadcastpure.ts';

test('marks are wall times, clips never select future marks or another clip',()=>{
  assert.equal(clock(7201),'2:00:01');
  assert.deepEqual(clipDefaults(100,3000,[]),{from:100,to:3000});
  assert.deepEqual(clipDefaults(0,122000,[]),{from:2000,to:122000});
  assert.deepEqual(clipDefaults(0,8000,[{from:100,to:100},{from:500,to:600},{from:7900,to:7900},{from:8200,to:8200}]),{from:100,to:8000});
});
test('seek to the right part on both sides of a reconnect and back to live',()=>{
  const parts=[{id:2,at:1},{id:4,at:60}];
  assert.equal(partAt(parts,0,80)?.id,2);
  assert.equal(partAt(parts,59.9,80)?.id,2);
  assert.equal(partAt(parts,60,80)?.id,4);
  assert.equal(partAt(parts,80,80),undefined);
  assert.equal(mediaPositionURL('https://edge.test/video?fwjwt=short',20,false,true),'https://edge.test/video?fwjwt=short&startunix=-20&video=none');
  assert.equal(mediaPositionURL('https://edge.test/video',15,true,false),'https://edge.test/video?start=15');
});
test('encoder setup preserves destination and never splits an SRT stream ID',()=>{
  assert.deepEqual(encoderFields('rtmps://edge.test/live/key?route=4','RTMP'),{server:'rtmps://edge.test/live',key:'key?route=4'});
  const server='srt://edge.test:5432?streamid=abc';
  assert.deepEqual(encoderFields(server,'SRT'),{server,key:''});
});
test('backoff caps at fifteen seconds and the audio-only sender has no bitrate floor',()=>{
  assert.deepEqual([0,1,2,3,4,50].map(retryDelay),[2,4,8,15,15,15]);
  assert.equal(networkHealth(95,5,1500,false),false);
  assert.equal(networkHealth(99,1,1200,false),true);
  assert.equal(networkHealth(94,6,1800,false),true);
  assert.equal(networkHealth(99,1,128,true),false);
});

test('personal live has an independent audience and never takes a band recorder',()=>{
  const choices={band:'',hub:'',followers:'',public:'probation'};
  assert.deepEqual(liveScope(0,choices,'club'),{home:true,bandEvent:false,local:false,audiences:['hub','followers','band','public']});
  assert.equal(liveBand([2,4],'5'),0);
  assert.equal(liveBand([2,4],'4'),4);
  assert.equal(liveBand([2,4],''),0);
  assert.equal(liveScope(1,{hub:'',public:''},'club').bandEvent,false);
  assert.equal(liveScope(1,choices,'club','other').local,false);
  assert.equal(liveScope(1,choices,'club','').local,false);
  assert.equal(liveScope(1,choices,'club','club').local,true);
});
