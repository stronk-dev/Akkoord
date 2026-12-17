// Manual README refresh only. Validate filters before SSH and every requested
// image before installing anything. The output path never leaves this machine.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';

function fail(message) {
  console.error(message);
  process.exit(1);
}

function select(key, allowed) {
  const values = process.env[key]?.split(',') ?? allowed;
  if (values.some(v => !allowed.includes(v)) || new Set(values).size !== values.length ||
      (process.env[key] && key !== 'SHOT_VIEWS' && values.length !== 1))
    fail(`Invalid ${key}. Choose from ${allowed.join(', ')}.`);
  return values;
}

// Track the same views that the repository publishes. A partial selection
// still requires every requested device and theme for each selected view.
const paths = execFileSync('git', ['ls-files', 'docs/img/*.png'], {encoding:'utf8'}).split('\n');
const known = new Set(paths.map(p => /^docs\/img\/([a-z]+)-(desktop|phone)-(light|dark)\.png$/.exec(p)?.[1]).filter(Boolean));
if (!known.size) fail('No tracked README images.');
const views = select('SHOT_VIEWS', [...known]);
const devices = select('SHOT_DEVICE', ['desktop', 'phone']);
const themes = select('SHOT_THEME', ['light', 'dark']);

if (process.argv[2] === 'selection') {
  console.log([process.env.SHOT_VIEWS || 'all', process.env.SHOT_DEVICE || 'both', process.env.SHOT_THEME || 'both'].join(':'));
  process.exit(0);
}
if (process.argv[2] !== 'install') fail('Expected selection or install.');
const dir = process.argv[3], out = process.env.SHOTS_OUT || 'docs/img';
const expected = [];
for (const view of views) for (const device of devices) for (const theme of themes)
  expected.push(`${view}-${device}-${theme}.png`);
const files = fs.readdirSync(dir);
if (files.length !== expected.length || !expected.every(name => files.includes(name)))
  fail('Incomplete or unexpected gallery. Nothing installed.');
const compress = !spawnSync('magick', ['-version'], {stdio:'ignore'}).error;
if (!compress) console.warn('ImageMagick unavailable. Returning original PNGs.');
for (const name of expected) {
  const path = join(dir, name);
  if (!fs.lstatSync(path).isFile()) fail('Invalid image file: ' + name);
  const bytes = fs.readFileSync(path);
  const [width,height] = name.includes('-phone-') ? [780,1688] : [1280,800];
  if (bytes.length < 45 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
      bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height ||
      bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082')
    fail('Invalid or incomplete PNG: ' + name);
  if (compress) {
    execFileSync('magick', ['-limit','thread','1',path,'-strip','+dither','-colors','256','PNG8:'+path+'.small']);
    fs.renameSync(path+'.small', path);
  }
  const dest = join(out, name);
  if (fs.lstatSync(dest, {throwIfNoEntry:false})?.isFile() === false) fail('Unsafe destination: ' + dest);
}
fs.mkdirSync(out, {recursive:true});
for (const name of expected) fs.copyFileSync(join(dir, name), join(out, name));
console.log(`Wrote ${expected.length} README images to ${out}. Review before committing.`);
