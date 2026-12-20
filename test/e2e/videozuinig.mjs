// Runner job names are alphanumeric. Exercise the same clip at both widths.
import { page, finish } from './cdp.mjs';
import { uploadClip, watchVideo } from './video-zuinig.mjs';

const [base, invite] = process.argv.slice(2);
try {
  const p = await page(base);
  await p.join(invite, 'Robin');
  const id = await uploadClip(p);
  for (const width of [390, 1440]) await watchVideo(p, id, width);
} catch (e) { finish(e) }
finish();
