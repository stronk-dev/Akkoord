// The runner requires an alphanumeric job name.
import { finish } from './cdp.mjs';
import { listenOffline } from './luisteren-offline.mjs';
try {
  await listenOffline(...process.argv.slice(2));
  finish();
} catch (e) { finish(e) }
