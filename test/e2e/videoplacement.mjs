// The runner accepts alphanumeric job names.
import { finish } from './cdp.mjs';
import { videoPlacement } from './video-placement.mjs';

try { await videoPlacement() } catch (e) { finish(e) }
finish();
