// README refresh (by hand or from make release). Validate filters before SSH
// and every requested image before installing anything, then install only the
// images that really changed. The output path never leaves this machine.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { diff } from './pngdiff.mjs';

// A pixel counts as changed when a channel moves by more than SHOT_TOLERANCE
// (0-255: palette reduction and anti-aliasing stay below it); an image counts
// as changed when more than SHOT_THRESHOLD percent of its pixels did.
// SHOT_FORCE=1 installs every image.
const tolerance = Number(process.env.SHOT_TOLERANCE ?? 24);
const threshold = Number(process.env.SHOT_THRESHOLD ?? 0.01) / 100;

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
// A view the screenshot script gained since the last release is new, not
// unexpected: on a full install, take it in as long as its whole set came back.
if (process.argv[2] === 'install' && !process.env.SHOT_VIEWS && process.argv[3])
  for (const f of fs.readdirSync(process.argv[3]))
    { const v = /^([a-z]+)-(desktop|phone)-(light|dark)\.png$/.exec(f)?.[1]; if (v) known.add(v); }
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
const written = [];
for (const name of expected) {
  const dest = join(out, name), label = name.replace(/\.png$/, '');
  let share = 1, note = 'new', where = '';
  try {
    const d = diff(fs.readFileSync(join(dir, name)), fs.readFileSync(dest), tolerance);
    share = d.share; note = '';
    if (d.box) where = ` (around ${d.box.w}x${d.box.h} at ${d.box.x},${d.box.y})`;
  } catch (e) {
    if (e.code !== 'ENOENT') note = `cannot compare (${e.message})`;
  }
  if (share > threshold || process.env.SHOT_FORCE === '1') {
    fs.copyFileSync(join(dir, name), dest);
    written.push(label);
    console.log(`${label}: ${note || (share * 100).toFixed(share < 0.001 ? 3 : 1) + '% changed' + where}`);
  } else if (share > 0) console.log(`${label}: ${(share * 100).toFixed(3)}% within the threshold, kept${where}`);
}
console.log(written.length
  ? `Wrote ${written.length} of ${expected.length} README images to ${out}. Review before committing.`
  : `No README image changed (${expected.length} compared). ${out} left as it was.`);
