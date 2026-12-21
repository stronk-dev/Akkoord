// The runner accepts alphanumeric job names.
import { finish } from './cdp.mjs';
import { standalone } from './video-standalone.mjs';

try { await standalone() } catch (e) { finish(e) }
finish();
