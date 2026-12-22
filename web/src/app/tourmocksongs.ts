// The example songs' source texts, put in the bundle when it is built
// (esbuild's text loader, internal/webbuild). Original test songs and public
// domain only: testdata/songs/README.md. tourmockdata.ts keeps their sections.
import zomerregen from '../../../testdata/songs/zomerregen.txt';
import nachtbus from '../../../testdata/scat/nachtbus.txt';
import fietsen from '../../../testdata/align/fietsen.txt';
import lantaarn from '../../../testdata/align/lantaarn.txt';
import kortjakje from '../../../internal/samples/songs/2-kortjakje.txt';
import susanna from '../../../internal/samples/songs/3-oh-susanna.txt';
import type { SongTexts } from './tourmockdata.ts';

export const SONG_TEXTS: SongTexts = { zomerregen, kortjakje, susanna, nachtbus, fietsen, lantaarn };
