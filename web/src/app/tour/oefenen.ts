// Chapter 4 · Thuis oefenen (I20 design §3): your own worklist, from the sheet (or a
// take) onto it, the Trainer and Grepen, the tuner. Oefenen sits behind Meer on a phone:
// the wayfinder shows the way first.
import { register } from '../tourbook.ts';
import { forget, pick, settle, tapped } from './music.ts';

register({
  id: 'oefenen',
  name: 'tour.chOefenen',
  roles: ['lid', 'invaller', 'coach'],
  mock: ['worklist', 'songs'],
  steps: [
    { anchor: 'worklist', wayfinder: 'oefenen', route: '/oefenen', kind: 'kijk', title: 'tour.oefenen1Title', lead: 'tour.oefenen1Lead', text: 'tour.oefenen1Text' },
    // Werklijst is in the song's study row under the head (W30; a take in Opnames has the same button).
    { anchor: 'sheet-work', route: () => '/liedjes/' + pick.song, kind: 'probeer', title: 'tour.oefenen2Title', lead: 'tour.oefenen2Lead', text: 'tour.oefenen2Text',
      try: { anchor: 'sheet-work', say: 'tour.oefenen2Try', done: 'tour.oefenen2Done', until: () => tapped('#sPractice') },
      after: forget },
    { anchor: 'trainer', route: '/oefenen', kind: 'probeer', title: 'tour.oefenen3Title', lead: 'tour.oefenen3Lead', text: 'tour.oefenen3Text',
      try: { anchor: 'trainer', say: 'tour.oefenen3Try', done: 'tour.oefenen3Done', until: () => !!document.querySelector('#vPrac.active #prWissel:not([hidden])') },
      // Back to the worklist, as the person found Oefenen.
      after: () => { forget(); document.querySelector<HTMLElement>('#vPrac [data-tab=lijst]')?.click() } },
    { anchor: 'tune', route: '/oefenen', kind: 'kijk', title: 'tour.oefenen4Title', lead: 'tour.oefenen4Lead', text: 'tour.oefenen4Text' },
  ],
  // Nu echt: the worklist's own search field, to put a song on it.
  // Without songs there is nothing to put on the list yet: no Nu echt.
  end: { label: 'tour.oefenenReal', skipIf: () => !pick.songs, run: () => settle('/oefenen', 'prAddQ') },
});
