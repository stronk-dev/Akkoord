// Chapter 3 · Het liedblad (I20 design §3): the status, playing along (with the
// sound of Kortjakje among the examples), your own key and layout, who plays
// what, and changing the sheet without losing anything. Steps stand on the
// band's own first song, or on the example Nachtbus in an empty band.
import { nav } from '../core.ts';
import { register } from '../tourbook.ts';
import { t } from '../i18n.ts';
import { EX } from '../tourmockdata.ts';
import { forget, pick, sound, tapped } from './music.ts';

const song = () => '/liedjes/' + pick.song;
let sounded = false;

register({
  id: 'liedblad',
  name: 'tour.chLiedblad',
  roles: ['lid', 'invaller', 'coach'],
  mock: ['songs', 'sheet'],
  steps: [
    { anchor: 'sheet-status', route: song, kind: 'kijk', title: 'tour.liedblad1Title', lead: 'tour.liedblad1Lead', text: 'tour.liedblad1Text', vars: () => statusVars() },
    { anchor: 'along', route: () => '/liedjes/' + pick.along, kind: 'probeer', title: 'tour.liedblad2Title', lead: 'tour.liedblad2Lead', text: 'tour.liedblad2Text',
      try: { anchor: 'along', say: 'tour.liedblad2Try', done: 'tour.liedblad2Done', until: () => {
        if (!tapped('#sLinks [data-play]')) return false;
        // The example Kortjakje sounds (public domain, this server's own file), after this tap only.
        if (!sounded && pick.along === EX.kortjakje) { sounded = true; sound('kortjakje') }
        return true;
      } },
      // What the try opened closes with the step: the player at the foot, and any sound.
      after: () => { if (tapped('#sLinks [data-play]')) void import('../follow.ts').then(m => m.closeDock()); sounded = false; forget() } },
    { anchor: 'sheet-transpose', then: 'sheet-layout', route: song, kind: 'probeer', title: 'tour.liedblad3Title', lead: 'tour.liedblad3Lead', text: 'tour.liedblad3Text',
      // Your own key: the chip "jouw toonsoort" shows; on an example nothing is kept, on a real song nothing is saved.
      try: { anchor: 'sheet-up', say: 'tour.liedblad3Try', done: 'tour.liedblad3Done', until: () => tapped('#sUp, #sDn') && !!document.querySelector('#vSongs.active #sMine:not([hidden])') },
      after: forget },
    { anchor: 'sheet-roles', route: song, kind: 'kijk', title: 'tour.liedblad4Title', lead: 'tour.liedblad4Lead', text: 'tour.liedblad4Text' },
    { anchor: 'sheet-edit', then: 'sheet-more', route: song, kind: 'kijk', title: 'tour.liedblad5Title', lead: 'tour.liedblad5Lead', text: 'tour.liedblad5Text' },
  ],
  end: { label: 'tour.liedbladReal', skipIf: () => !pick.songs, run: () => nav('/liedjes') },
});
// The status names as the app shows them (a rename follows here).
export const statusVars = () => ({ suggestie: t('songs.stSuggestie'), uitzoeken: t('songs.stUitzoeken'), oefenen: t('songs.stOefenen'), klaar: t('songs.stKlaar') });
