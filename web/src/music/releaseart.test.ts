import test from 'node:test';
import assert from 'node:assert/strict';
import { embeddedArt } from './releaseart.ts';

const raster = [0xff,0xd8,0xff,0xe0,0xff,0xd9];
const text = (value:string) => Array.from(new TextEncoder().encode(value));
const u32 = (n:number) => [n>>>24,n>>>16&255,n>>>8&255,n&255];
const atom = (key:string, body:number[]) => [...u32(body.length+8), ...text(key), ...body];
const blob = (bytes:number[]) => new Blob([new Uint8Array(bytes)]);

test('the release artwork is just the picture, with no tags or track metadata', async () => {
  const picture = [0,...text('image/jpeg'),0,3,...text('Artwork'),0,...raster];
  const frame = [...text('APIC'),...u32(picture.length),0,0,...picture];
  const id3 = [...text('ID3'),4,0,0,...u32(frame.length),...frame];
  const flacArt = [...u32(3),...u32(10),...text('image/jpeg'),...u32(0),...new Array(16).fill(0),...u32(raster.length),...raster];
  const flac = [...text('fLaC'),0x86,0,0,flacArt.length,...flacArt];
  const covr = atom('covr',atom('data',[...u32(13),...u32(0),...raster]));
  const meta = atom('meta',[...u32(0),...atom('ilst',covr)]);
  const m4a = [...atom('ftyp',text('M4A ')),...atom('mdat',[1,2,3]),...atom('moov',atom('udta',meta))];
  for (const data of [id3,flac,m4a]) {
    const image=await embeddedArt(blob(data));
    assert.equal(image?.type,'image/jpeg');
    assert.deepEqual([...new Uint8Array(await image!.arrayBuffer())],raster);
    assert.equal(await embeddedArt(blob(data.slice(0,-2))),undefined);
  }
});

test('missing, corrupt and non-raster covers leave the fallback intact', async () => {
  for (const data of [[],text('RIFF'),[...text('fLaC'),0x86,0xff,0xff,0xff],
    [...atom('ftyp',text('M4A ')),...u32(0),...text('moov')],
    [...text('ID3'),4,0,0,...u32(20),...text('APIC'),...u32(10),0,0,0,0,3,0,...text('<svg/>')]]) {
    assert.equal(await embeddedArt(blob(data)),undefined);
  }
});
